// Runs the standing strategies on every tick, with no model call: stop orders first (they protect), then a due DCA
// installment. Each one goes through guard.ts and execute.ts exactly like a committee trade, so per-trade max, daily
// cap, asset band, price-impact limit and the vault's own approval threshold all still apply.
import { STATE_DIR } from "./config.js";
import type { Policy } from "./profile.js";
import type { Snapshot } from "./snapshot.js";
import { takeSnapshot } from "./snapshot.js";
import { guard, type GuardResult, type Order } from "./guard.js";
import { execute, type Execution } from "./execute.js";
import {
  readStrategies,
  writeStrategies,
  activePlan,
  activeStops,
  dcaDue,
  advancePlan,
  stopFires,
  stopSellUsd,
  type Strategies,
  type StrategyEvent,
} from "./strategy-state.js";

export interface RunDeps {
  guard: (policy: Policy, s: Snapshot, action: "buy" | "sell", amountUsd: number) => GuardResult;
  execute: (order: Order, policy: Policy, s: Snapshot) => Promise<Execution>;
  /** A fresh snapshot after a trade, so the next check sees the new balances and today's spend. */
  refresh: () => Promise<Snapshot>;
  now: () => number;
}

export interface RunResult {
  state: Strategies;
  events: StrategyEvent[];
  snap: Snapshot;
  traded: boolean;
}

const px = (n: number) => (n >= 100 ? n.toFixed(2) : n.toFixed(5));
const label = (k: "stop_loss" | "take_profit") => (k === "stop_loss" ? "Stop loss" : "Take profit");
const withNotes = (notes: string[]) => (notes.length ? ` (${notes.join("; ")})` : "");

/** The decisions and the calls, with the chain injected: strategy-check.ts runs this against fixtures. */
export async function runDue(current: Strategies, policy: Policy, snap: Snapshot, deps: RunDeps): Promise<RunResult> {
  const state: Strategies = { dca: current.dca ? { ...current.dca } : null, stops: current.stops.map((x) => ({ ...x })), log: [...current.log] };
  const events: StrategyEvent[] = [];
  let traded = false;
  const now = deps.now();
  const at = new Date(now).toISOString();
  const price = snap.price.marketUsdPerAsset;

  for (const stop of activeStops(state)) {
    if (!stopFires(stop, price)) continue;
    const want = stopSellUsd(stop, snap.portfolio.assetUsd);
    const g = deps.guard(policy, snap, "sell", want);
    if (!g.ok) {
      // Stays active and retries next tick; the log only gets a line when the reason changes.
      if (stop.lastBlock !== g.reason)
        events.push({ at, kind: stop.kind, status: "blocked", amountUsd: Math.round(want * 100) / 100, price, detail: `${label(stop.kind)} at ${px(stop.triggerPrice)} fired with the market at ${px(price)}, but the guard held the sale: ${g.reason}` });
      stop.lastBlock = g.reason;
      continue;
    }
    const ex = await deps.execute(g.order, policy, snap);
    events.push({ at, kind: stop.kind, status: ex.status, amountUsd: g.order.amountUsd, price, tx: ex.tx, detail: `${label(stop.kind)} fired at ${px(price)}: ${ex.detail}${withNotes(g.notes)}` });
    if (ex.status === "failed") {
      stop.lastBlock = ex.detail;
      continue;
    }
    stop.status = "triggered";
    stop.endedAt = at;
    delete stop.lastBlock;
    traded = true;
    snap = await deps.refresh();
    // Buying into the fall the stop loss just sold out of would undo it.
    const plan = activePlan(state);
    if (stop.kind === "stop_loss" && plan) state.dca = { ...plan, status: "stopped", endedAt: at, endReason: "the stop loss fired" };
  }

  const plan = activePlan(state);
  if (plan && dcaDue(plan, now)) {
    const n = plan.done + plan.skipped + 1;
    const g = deps.guard(policy, snap, "buy", plan.amountUsd);
    if (!g.ok) {
      events.push({ at, kind: "dca", status: "skipped", amountUsd: plan.amountUsd, price, detail: `DCA installment ${n} of ${plan.installments} skipped: ${g.reason}` });
      state.dca = advancePlan(plan, now, { bought: false, usd: 0 });
    } else {
      const ex = await deps.execute(g.order, policy, snap);
      if (ex.status === "failed") {
        events.push({ at, kind: "dca", status: "skipped", amountUsd: g.order.amountUsd, price, tx: ex.tx, detail: `DCA installment ${n} of ${plan.installments} failed and was skipped: ${ex.detail}` });
        state.dca = advancePlan(plan, now, { bought: false, usd: 0 });
      } else {
        events.push({ at, kind: "dca", status: ex.status, amountUsd: g.order.amountUsd, price, tx: ex.tx, detail: `DCA installment ${n} of ${plan.installments}: ${ex.detail}${withNotes(g.notes)}` });
        state.dca = advancePlan(plan, now, { bought: true, usd: g.order.amountUsd });
        traded = true;
        snap = await deps.refresh();
      }
    }
  }

  state.log.push(...events);
  return { state, events, snap, traded };
}

/** One pass over this vault's strategies, against the chain. Called by the tick and right after a plan starts. */
export async function runStrategies(policy: Policy, snap: Snapshot, log: (s: string) => void = console.log): Promise<RunResult> {
  const current = readStrategies(STATE_DIR);
  if (!activePlan(current) && !activeStops(current).length) return { state: current, events: [], snap, traded: false };
  const r = await runDue(current, policy, snap, { guard, execute, refresh: () => takeSnapshot(policy), now: Date.now });
  writeStrategies(STATE_DIR, r.state);
  for (const e of r.events) log(`[strategy] ${e.status}: ${e.detail}${e.tx ? `\n  ${e.tx}` : ""}`);
  return r;
}
