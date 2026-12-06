// Standing strategies: one DCA plan and up to two stop orders (a stop loss and a take profit) per agent.
// The Director sets them; code runs them on every tick with no model call. This file is pure state and decisions,
// so the API can read it without loading a network; strategies.ts executes through the guard and the vault.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Policy } from "./profile.js";
import type { StrategyAction } from "./actions.js";

export type StopKind = "stop_loss" | "take_profit";

export interface DcaPlan {
  id: string;
  startedAt: string;
  /** USD per installment. */
  amountUsd: number;
  everyHours: number;
  /** Scheduled installments. A blocked one is skipped and still counts, so a plan always ends. */
  installments: number;
  done: number;
  skipped: number;
  spentUsd: number;
  lastAt: string | null;
  nextAt: string;
  status: "active" | "done" | "stopped";
  endedAt?: string;
  /** Why it ended early: cancelled by the Director, or a stop loss fired. */
  endReason?: string;
  why?: string;
}

export interface StopOrder {
  id: string;
  kind: StopKind;
  /** Market USD per asset that fires it: at or under for a stop loss, at or over for a take profit. */
  triggerPrice: number;
  /** Share of the asset position to sell when it fires, 1 to 100. */
  sellPct: number;
  setAt: string;
  priceAtSet: number;
  status: "active" | "triggered" | "cleared";
  endedAt?: string;
  /** Why the last attempt to sell could not go through; the order stays active and retries next tick. */
  lastBlock?: string;
  why?: string;
}

export interface StrategyEvent {
  at: string;
  kind: "dca" | StopKind;
  status: "executed" | "queued" | "failed" | "skipped" | "blocked";
  amountUsd: number;
  detail: string;
  tx?: string;
  price?: number;
}

export interface Strategies {
  dca: DcaPlan | null;
  /** Active stops plus the last few that fired or were cleared. */
  stops: StopOrder[];
  /** Newest last. */
  log: StrategyEvent[];
}

const LOG_KEEP = 60;
const ENDED_STOPS_KEEP = 6;
const H = 3_600_000;

export const emptyStrategies = (): Strategies => ({ dca: null, stops: [], log: [] });
const file = (dir: string) => path.join(dir, "strategies.json");

export function readStrategies(dir: string): Strategies {
  if (!existsSync(file(dir))) return emptyStrategies();
  const s = JSON.parse(readFileSync(file(dir), "utf8")) as Partial<Strategies>;
  return { dca: s.dca ?? null, stops: s.stops ?? [], log: s.log ?? [] };
}

export function writeStrategies(dir: string, s: Strategies) {
  mkdirSync(dir, { recursive: true });
  const ended = s.stops.filter((x) => x.status !== "active").slice(-ENDED_STOPS_KEEP);
  const trimmed: Strategies = { dca: s.dca, stops: [...s.stops.filter((x) => x.status === "active"), ...ended], log: s.log.slice(-LOG_KEEP) };
  writeFileSync(file(dir), JSON.stringify(trimmed, null, 2));
}

export const activeStops = (s: Strategies) => s.stops.filter((x) => x.status === "active");
export const activePlan = (s: Strategies) => (s.dca?.status === "active" ? s.dca : null);

// ---------------------------------------------------------------- decisions (pure)

export function dcaDue(plan: DcaPlan | null, now: number): boolean {
  return !!plan && plan.status === "active" && now >= Date.parse(plan.nextAt);
}

/** After an installment ran or was skipped: count it, schedule the next one, end the plan on the last slot. */
export function advancePlan(plan: DcaPlan, now: number, ran: { bought: boolean; usd: number }): DcaPlan {
  const next = { ...plan, lastAt: new Date(now).toISOString(), nextAt: new Date(now + plan.everyHours * H).toISOString() };
  if (ran.bought) {
    next.done += 1;
    next.spentUsd = Math.round((next.spentUsd + ran.usd) * 100) / 100;
  } else next.skipped += 1;
  if (next.done + next.skipped >= next.installments) {
    next.status = "done";
    next.endedAt = next.lastAt;
  }
  return next;
}

export function stopFires(stop: StopOrder, marketPrice: number): boolean {
  if (stop.status !== "active") return false;
  return stop.kind === "stop_loss" ? marketPrice <= stop.triggerPrice : marketPrice >= stop.triggerPrice;
}

/** USD the stop sells now: its share of the asset position at the market price. The guard cuts it further. */
export const stopSellUsd = (stop: StopOrder, assetUsd: number) => (stop.sellPct / 100) * assetUsd;

// ---------------------------------------------------------------- validating the Director's call

/** The parts of a snapshot the strategy checks read, so tests can pass a fixture. */
export interface StrategyView {
  at: string;
  price: { marketUsdPerAsset: number };
  portfolio: { usd: number; assetUsd: number; totalUsd: number };
}

export interface StrategyCall {
  action: StrategyAction;
  amountUsd: number;
  reasoning?: string;
  plan?: { everyHours: number; installments: number } | null;
  stop?: { kind: StopKind; triggerPrice: number; sellPct: number } | null;
}

export type Applied = { ok: true; state: Strategies; detail: string; notes: string[] } | { ok: false; reason: string };

const MIN_INSTALLMENT_USD = 1;
const MIN_EVERY_H = 1;
const MAX_EVERY_H = 168;
const MAX_INSTALLMENTS = 30;
const MIN_STOP_DISTANCE_PCT = 1;
const MAX_STOP_DISTANCE_PCT = 60;
const usd = (n: number) => `${n.toFixed(2)} USD`;
const px = (n: number) => (n >= 100 ? n.toFixed(2) : n.toFixed(5));
const short = (s?: string) => (s ? (s.length > 220 ? s.slice(0, 217) + "..." : s) : undefined);

/**
 * The code check on a strategy call, like guard.ts for trades: clamps the plan or the stop to the owner's limits and
 * returns the new state. Installments stay at or under the approval threshold, so a plan never fills the owner's queue.
 */
export function applyStrategy(policy: Policy, s: StrategyView, call: StrategyCall, current: Strategies, now = Date.parse(s.at)): Applied {
  const notes: string[] = [];
  const state: Strategies = { dca: current.dca ? { ...current.dca } : null, stops: current.stops.map((x) => ({ ...x })), log: [...current.log] };
  const at = new Date(now).toISOString();
  const price = s.price.marketUsdPerAsset;

  if (call.action === "start_dca") {
    const p = s.portfolio;
    if (p.assetUsd >= policy.assetBand[1] * p.totalUsd) return { ok: false, reason: "The asset is already at the top of the profile band; a buying plan would only be skipped" };
    let amount = call.amountUsd;
    const perInstallment = Math.min(policy.maxTradeUsd, policy.approvalAboveUsd || policy.maxTradeUsd);
    if (amount > perInstallment) {
      amount = perInstallment;
      notes.push(`installment cut to ${usd(perInstallment)} so each one stays under the per-trade max and the approval threshold`);
    }
    if (amount < MIN_INSTALLMENT_USD) return { ok: false, reason: `Installment of ${usd(amount)} is under the ${MIN_INSTALLMENT_USD} USD minimum` };
    let every = call.plan?.everyHours ?? 24;
    if (every < MIN_EVERY_H || every > MAX_EVERY_H) {
      every = Math.min(MAX_EVERY_H, Math.max(MIN_EVERY_H, every));
      notes.push(`cadence set to every ${every} hours (between ${MIN_EVERY_H} and ${MAX_EVERY_H})`);
    }
    const asked = Math.max(1, Math.round(call.plan?.installments ?? 4));
    // The whole plan has to be payable from the USD the vault holds today.
    const affordable = Math.floor((p.usd * 0.98) / amount);
    if (affordable < 1) return { ok: false, reason: `Not enough USD for one installment of ${usd(amount)}` };
    const n = Math.min(asked, MAX_INSTALLMENTS, affordable);
    if (n < asked) notes.push(n === affordable ? `installments cut to ${n}, what ${usd(p.usd)} of USD can pay for` : `installments cut to the ${MAX_INSTALLMENTS} maximum`);
    amount = Math.floor(amount * 100) / 100;
    const replaced = activePlan(state);
    if (replaced) notes.push(`replaces the plan started ${replaced.startedAt.slice(0, 16).replace("T", " ")} UTC (${replaced.done} of ${replaced.installments} bought)`);
    state.dca = {
      id: `dca-${now}`,
      startedAt: at,
      amountUsd: amount,
      everyHours: every,
      installments: n,
      done: 0,
      skipped: 0,
      spentUsd: 0,
      lastAt: null,
      nextAt: at, // the first installment runs right away
      status: "active",
      why: short(call.reasoning),
    };
    return { ok: true, state, detail: `DCA plan: ${n} installments of ${usd(amount)} every ${every} hours`, notes };
  }

  if (call.action === "stop_dca") {
    const plan = activePlan(state);
    if (!plan) return { ok: false, reason: "There is no active DCA plan to stop" };
    state.dca = { ...plan, status: "stopped", endedAt: at, endReason: short(call.reasoning) ?? "stopped by the Director" };
    return { ok: true, state, detail: `DCA plan stopped after ${plan.done} of ${plan.installments} installments (${usd(plan.spentUsd)} bought)`, notes };
  }

  if (call.action === "set_stop") {
    const st = call.stop;
    if (!st) return { ok: false, reason: "set_stop needs a stop: kind, triggerPrice and sellPct" };
    if (s.portfolio.assetUsd < 1) return { ok: false, reason: "There is no asset to protect" };
    const distance = ((st.triggerPrice - price) / price) * 100;
    if (st.kind === "stop_loss" && distance > -MIN_STOP_DISTANCE_PCT)
      return { ok: false, reason: `A stop loss has to sit at least ${MIN_STOP_DISTANCE_PCT}% under the market (${px(price)}); ${px(st.triggerPrice)} would fire at once` };
    if (st.kind === "take_profit" && distance < MIN_STOP_DISTANCE_PCT)
      return { ok: false, reason: `A take profit has to sit at least ${MIN_STOP_DISTANCE_PCT}% over the market (${px(price)}); ${px(st.triggerPrice)} would fire at once` };
    if (Math.abs(distance) > MAX_STOP_DISTANCE_PCT) return { ok: false, reason: `Trigger ${px(st.triggerPrice)} is ${Math.abs(distance).toFixed(0)}% from the market; the limit is ${MAX_STOP_DISTANCE_PCT}%` };
    let pct = Math.round(st.sellPct);
    if (pct < 1 || pct > 100) {
      pct = Math.min(100, Math.max(1, pct));
      notes.push(`sell share set to ${pct}%`);
    }
    const prev = state.stops.find((x) => x.status === "active" && x.kind === st.kind);
    if (prev) {
      prev.status = "cleared";
      prev.endedAt = at;
      notes.push(`replaces the ${st.kind === "stop_loss" ? "stop loss" : "take profit"} at ${px(prev.triggerPrice)}`);
    }
    state.stops.push({ id: `${st.kind}-${now}`, kind: st.kind, triggerPrice: st.triggerPrice, sellPct: pct, setAt: at, priceAtSet: price, status: "active", why: short(call.reasoning) });
    const label = st.kind === "stop_loss" ? "Stop loss" : "Take profit";
    return { ok: true, state, detail: `${label}: sell ${pct}% of the asset if the price ${st.kind === "stop_loss" ? "falls" : "rises"} to ${px(st.triggerPrice)} USD (${distance.toFixed(1)}% from ${px(price)})`, notes };
  }

  // clear_stop: one kind when the call names it, otherwise every active stop.
  const kind = call.stop?.kind;
  const targets = state.stops.filter((x) => x.status === "active" && (!kind || x.kind === kind));
  if (!targets.length) return { ok: false, reason: kind ? `There is no active ${kind === "stop_loss" ? "stop loss" : "take profit"} to clear` : "There are no active stop orders to clear" };
  for (const t of targets) {
    t.status = "cleared";
    t.endedAt = at;
  }
  return { ok: true, state, detail: `Cleared ${targets.map((t) => `the ${t.kind === "stop_loss" ? "stop loss" : "take profit"} at ${px(t.triggerPrice)}`).join(" and ")}`, notes };
}

/** What the advisors and the Director see about standing strategies, inside the state. */
export function describeStrategies(s: Strategies, now = Date.now()) {
  const plan = activePlan(s);
  return {
    dcaPlan: plan
      ? {
          usdPerInstallment: plan.amountUsd,
          everyHours: plan.everyHours,
          installmentsDone: plan.done,
          installmentsSkipped: plan.skipped,
          installmentsLeft: plan.installments - plan.done - plan.skipped,
          boughtUsd: plan.spentUsd,
          nextInHours: Math.max(0, Math.round(((Date.parse(plan.nextAt) - now) / H) * 10) / 10),
        }
      : null,
    stopOrders: activeStops(s).map((x) => ({ kind: x.kind, triggerPrice: x.triggerPrice, sellPct: x.sellPct, setAt: x.setAt, ...(x.lastBlock ? { lastBlocked: x.lastBlock } : {}) })),
    recentStrategyRuns: s.log.slice(-5).map((e) => ({ at: e.at, kind: e.kind, status: e.status, usd: e.amountUsd, detail: e.detail })),
  };
}
