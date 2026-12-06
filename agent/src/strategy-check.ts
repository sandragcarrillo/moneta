// Exercises the strategy decisions and runner against fixture snapshots, with the vault call faked: no chain writes.
// Usage: npx tsx src/strategy-check.ts            (logic only, free)
//        npx tsx src/strategy-check.ts --models   (also asks two seats on Claude, in process, with a fixture state)
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { POLICIES, type Policy } from "./profile.js";
import type { Snapshot } from "./snapshot.js";
import { guard } from "./guard.js";
import type { Execution } from "./execute.js";
import { runDue } from "./strategies.js";
import { applyStrategy, describeStrategies, emptyStrategies, readStrategies, writeStrategies, type Strategies } from "./strategy-state.js";
import { scoreMove, breakdown, type Mark } from "./reputation.js";
import { cyclesOf } from "./api.js";
import type { AgentRecord } from "./agents.js";

const policy: Policy = { profile: "conservative", score: 2, ...POLICIES.conservative };
const T0 = Date.parse("2026-12-05T12:00:00Z");

function fixture(o: { usd?: number; assetUsd?: number; lpUsd?: number; price?: number; deviationPct?: number; spentTodayUsd?: number; at?: number } = {}): Snapshot {
  const usd = o.usd ?? 800;
  const assetUsd = o.assetUsd ?? 100;
  const lpUsd = o.lpUsd ?? 300;
  const totalUsd = usd + assetUsd + lpUsd;
  const price = o.price ?? 2000;
  return {
    at: new Date(o.at ?? T0).toISOString(),
    profile: policy.profile,
    bands: { asset: policy.assetBand, lp: policy.lpBand },
    price: { poolUsdPerAsset: price, marketUsdPerAsset: price, deviationPct: o.deviationPct ?? 0, history: [], source: "fixture" },
    portfolio: { usd, asset: assetUsd / price, assetUsd, lpUsd, totalUsd, shares: { usd: usd / totalUsd, asset: assetUsd / totalUsd, lp: lpUsd / totalUsd } },
    raw: { usd: 0n, asset: 0n, lpLiquidity: 0n, sqrtPriceX96: 0n },
    pnl: { basisUsd: totalUsd, profitUsd: 0, sweptUsd: 0, sweepableUsd: 0 },
    pool: { depthUsdPerSide: 5000, maxTradeForImpactUsd: 400, maxImpactBps: policy.maxImpactBps },
    fees: { agentBps: 5, anonymousBps: 30 },
    limits: { maxTradeUsd: policy.maxTradeUsd, dailyCapUsd: policy.dailyCapUsd, approvalAboveUsd: policy.approvalAboveUsd, spentTodayUsd: o.spentTodayUsd ?? 0, assetMaxTradeUsd: 100 },
    pendingApprovals: 0,
    budget: { usd: 5, capUsd: 10, maxChargePerCycleUsd: 1, totalChargedUsd: 0 },
  } as unknown as Snapshot;
}

/** A vault that fills every order it is sent and remembers them. */
function fakeVault(status: Execution["status"] = "executed") {
  const sent: { action: string; usd: number }[] = [];
  return {
    sent,
    deps: (snapAfter: () => Snapshot, now: number) => ({
      guard,
      execute: async (o: { action: string; amountUsd: number }) => {
        sent.push({ action: o.action, usd: o.amountUsd });
        return { status, tx: `0xfake${sent.length}`, detail: `${o.action === "buy" ? "bought" : "sold"} ${o.amountUsd} USD` } as Execution;
      },
      refresh: async () => snapAfter(),
      now: () => now,
    }),
  };
}

let passed = 0;
const ok = (name: string) => (passed++, console.log(`ok  ${name}`));

// ---------------------------------------------------------------- applyStrategy

{
  const r = applyStrategy(policy, fixture(), { action: "start_dca", amountUsd: 200, plan: { everyHours: 0.25, installments: 50 } }, emptyStrategies());
  assert(r.ok);
  const p = r.state.dca!;
  assert.equal(p.amountUsd, 50, "installment capped at the approval threshold (50) under max trade (100)");
  assert.equal(p.everyHours, 1, "cadence raised to the 1h minimum");
  assert.equal(p.installments, 15, "installments cut to what 800 USD pays: floor(784 / 50)");
  assert.equal(p.nextAt, new Date(T0).toISOString(), "first installment due at once");
  assert.equal(r.notes.length, 3);
  ok("start_dca clamps installment, cadence and count to the owner's limits");
}
{
  const r = applyStrategy(policy, fixture({ assetUsd: 400, usd: 500 }), { action: "start_dca", amountUsd: 20, plan: { everyHours: 24, installments: 4 } }, emptyStrategies());
  assert(!r.ok && /top of the profile band/.test(r.reason));
  ok("start_dca refused when the asset is already at the top of its band");
}
{
  const below = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "stop_loss", triggerPrice: 2010, sellPct: 100 } }, emptyStrategies());
  assert(!below.ok && /under the market/.test(below.reason));
  const far = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "take_profit", triggerPrice: 4000, sellPct: 50 } }, emptyStrategies());
  assert(!far.ok && /limit is 60%/.test(far.reason));
  const a = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "stop_loss", triggerPrice: 1860, sellPct: 150 } }, emptyStrategies());
  assert(a.ok && a.state.stops[0].sellPct === 100);
  const b = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "stop_loss", triggerPrice: 1800, sellPct: 60 } }, a.state);
  assert(b.ok);
  assert.deepEqual(b.state.stops.map((s) => s.status), ["cleared", "active"], "a new stop loss replaces the old one");
  ok("set_stop checks the side and distance, caps sellPct, replaces the same kind");
}
{
  const none = applyStrategy(policy, fixture(), { action: "clear_stop", amountUsd: 0, stop: null }, emptyStrategies());
  assert(!none.ok);
  const noPlan = applyStrategy(policy, fixture(), { action: "stop_dca", amountUsd: 0 }, emptyStrategies());
  assert(!noPlan.ok);
  ok("clear_stop and stop_dca refused when nothing is running");
}

// ---------------------------------------------------------------- runDue

{
  const start = applyStrategy(policy, fixture(), { action: "start_dca", amountUsd: 40, plan: { everyHours: 6, installments: 3 } }, emptyStrategies());
  assert(start.ok);
  let st: Strategies = start.state;
  const v = fakeVault();
  // t0: first installment
  let r = await runDue(st, policy, fixture(), v.deps(() => fixture({ usd: 760, assetUsd: 140 }), T0));
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].status, "executed");
  assert.equal(r.state.dca!.done, 1);
  assert.equal(r.state.dca!.nextAt, new Date(T0 + 6 * 3_600_000).toISOString());
  assert.deepEqual(v.sent, [{ action: "buy", usd: 40 }]);
  st = r.state;
  // t0 + 1h: not due, no call
  r = await runDue(st, policy, fixture(), v.deps(fixture, T0 + 3_600_000));
  assert.equal(r.events.length, 0);
  assert.equal(v.sent.length, 1);
  // t0 + 6h with the daily cap used up: skipped, still counts
  r = await runDue(st, policy, fixture({ spentTodayUsd: policy.dailyCapUsd }), v.deps(fixture, T0 + 6 * 3_600_000));
  assert.equal(r.events[0].status, "skipped");
  assert.match(r.events[0].detail, /trading cap is used up/);
  assert.equal(r.state.dca!.skipped, 1);
  assert.equal(v.sent.length, 1, "a blocked installment never reaches the vault");
  st = r.state;
  // t0 + 12h: last slot, plan ends
  r = await runDue(st, policy, fixture(), v.deps(fixture, T0 + 12 * 3_600_000));
  assert.equal(r.state.dca!.status, "done");
  assert.equal(r.state.dca!.done, 2);
  assert.equal(r.state.dca!.spentUsd, 80);
  st = r.state;
  r = await runDue(st, policy, fixture(), v.deps(fixture, T0 + 99 * 3_600_000));
  assert.equal(r.events.length, 0, "a finished plan buys nothing");
  ok("DCA: due installment goes through guard and vault, cap-blocked one is skipped, plan ends on its last slot");
}
{
  // Guard cuts: 50 USD installment with 30 USD left of the daily cap.
  const start = applyStrategy(policy, fixture(), { action: "start_dca", amountUsd: 50, plan: { everyHours: 24, installments: 4 } }, emptyStrategies());
  assert(start.ok);
  const v = fakeVault();
  const r = await runDue(start.state, policy, fixture({ spentTodayUsd: policy.dailyCapUsd - 30 }), v.deps(fixture, T0));
  assert.deepEqual(v.sent, [{ action: "buy", usd: 30 }]);
  assert.match(r.events[0].detail, /daily cap/);
  assert.equal(r.state.dca!.spentUsd, 30);
  ok("DCA: the guard cuts an installment to what is left of the daily cap");
}
{
  // Stop loss at 1900 selling 100%, with a running plan. Market falls to 1850.
  let st = applyStrategy(policy, fixture(), { action: "start_dca", amountUsd: 30, plan: { everyHours: 24, installments: 5 } }, emptyStrategies());
  assert(st.ok);
  st = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "stop_loss", triggerPrice: 1900, sellPct: 100 } }, st.state);
  assert(st.ok);
  st = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "take_profit", triggerPrice: 2300, sellPct: 50 } }, st.state);
  assert(st.ok);
  const plan = st.state.dca!;
  st.state.dca = { ...plan, nextAt: new Date(T0 + 3_600_000).toISOString() }; // not due this tick
  const v = fakeVault();
  // Pool 4% off the market: the guard holds the sale and the order waits.
  let r = await runDue(st.state, policy, fixture({ price: 1850, deviationPct: 4 }), v.deps(fixture, T0));
  assert.equal(r.events[0].status, "blocked");
  assert.equal(v.sent.length, 0);
  assert.equal(r.state.stops.find((s) => s.kind === "stop_loss")!.status, "active");
  const again = await runDue(r.state, policy, fixture({ price: 1850, deviationPct: 4 }), v.deps(fixture, T0));
  assert.equal(again.events.length, 0, "the same block is logged once");
  // Realigned: sells what the band allows (asset 100 of 1200, floor 10% = 120, so nothing) ...
  r = await runDue(again.state, policy, fixture({ price: 1850 }), v.deps(fixture, T0));
  assert.equal(r.events[0].status, "blocked");
  assert.match(r.events[0].detail, /bottom of the profile band/);
  // ... and with more asset it sells down to the band floor.
  r = await runDue(r.state, policy, fixture({ price: 1850, assetUsd: 300, usd: 600 }), v.deps(() => fixture({ price: 1850, assetUsd: 120, usd: 780 }), T0));
  const sl = r.state.stops.find((s) => s.kind === "stop_loss")!;
  assert.equal(sl.status, "triggered");
  assert.deepEqual(v.sent, [{ action: "sell", usd: 100 }], "180 allowed by the band, cut to the per-trade max (100)");
  assert.equal(r.state.dca!.status, "stopped", "a fired stop loss stops the buying plan");
  assert.equal(r.state.stops.find((s) => s.kind === "take_profit")!.status, "active", "the take profit stays");
  ok("Stop loss: held while the pool is off the market, cut by the band and per-trade max, then sells and stops the plan");
}
{
  let st = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "take_profit", triggerPrice: 2200, sellPct: 50 } }, emptyStrategies());
  assert(st.ok);
  const v = fakeVault();
  let r = await runDue(st.state, policy, fixture({ price: 2150, assetUsd: 300, usd: 600 }), v.deps(fixture, T0));
  assert.equal(r.events.length, 0);
  r = await runDue(st.state, policy, fixture({ price: 2210, assetUsd: 300, usd: 600 }), v.deps(fixture, T0));
  assert.deepEqual(v.sent, [{ action: "sell", usd: 100 }]);
  assert.equal(r.state.stops[0].status, "triggered");
  ok("Take profit: waits under the trigger, sells its share over it");
}
{
  // A failed vault call keeps the stop active and retries.
  const st = applyStrategy(policy, fixture(), { action: "set_stop", amountUsd: 0, stop: { kind: "stop_loss", triggerPrice: 1900, sellPct: 50 } }, emptyStrategies());
  assert(st.ok);
  const v = fakeVault("failed");
  const r = await runDue(st.state, policy, fixture({ price: 1800, assetUsd: 300, usd: 600 }), v.deps(fixture, T0));
  assert.equal(r.state.stops[0].status, "active");
  ok("A failed sale leaves the stop active for the next tick");
}

// ---------------------------------------------------------------- file round trip and what the models see

{
  const dir = mkdtempSync(path.join(os.tmpdir(), "moneta-strat-"));
  assert.deepEqual(readStrategies(dir), emptyStrategies());
  const st = applyStrategy(policy, fixture(), { action: "start_dca", amountUsd: 25, plan: { everyHours: 12, installments: 4 } }, emptyStrategies());
  assert(st.ok);
  writeStrategies(dir, st.state);
  const back = readStrategies(dir);
  assert.equal(back.dca!.amountUsd, 25);
  const seen = describeStrategies(back, T0 + 3_600_000);
  assert.equal(seen.dcaPlan!.installmentsLeft, 4);
  assert.equal(seen.dcaPlan!.nextInHours, 0);
  ok("strategies.json round trip and the summary in the models' state");
}

// ---------------------------------------------------------------- reputation

{
  assert.equal(scoreMove("start_dca", 2), scoreMove("buy", 2));
  assert.equal(scoreMove("set_stop", 2), scoreMove("sell", 2));
  assert.equal(scoreMove("stop_dca", 5), 50);
  assert.equal(scoreMove("clear_stop", -5), 50);
  const m = (action: string, score: number) => ({ action, score }) as Mark;
  const b = breakdown([m("start_dca", 70), m("stop_dca", 50), m("clear_stop", 50), m("set_stop", 40)]);
  assert.equal(b.trades, 2);
  assert.equal(b.stayedOut, 2);
  ok("reputation: start_dca scores like a buy, set_stop like a sell, cancels are neutral");
}

// ---------------------------------------------------------------- old cycles still read

{
  const old = cyclesOf({ network: "hedera-testnet", first: true } as AgentRecord, 3);
  assert(old.length > 0, "local hedera cycles exist");
  for (const c of old) assert(c.plan === null && c.stop === null && Array.isArray(c.opinions));
  ok(`old cycle files summarize with plan and stop null (${old.length} read)`);
}

console.log(`\n${passed} checks passed`);

if (process.argv.includes("--models")) {
  // Two seats in process, against a fixture where a conservative owner holds little ETH and no stop: does the team
  // reach for DCA and a stop loss? Costs a few cents; nothing is bought or paid over x402, nothing touches the chain.
  const { answerSeat } = await import("./committee.js");
  const { forModel } = await import("./snapshot.js");
  const snap = fixture({ usd: 900, assetUsd: 60, lpUsd: 240 });
  const state = JSON.stringify({ ...forModel(snap), strategies: describeStrategies(emptyStrategies()) }, null, 2);
  const { STRATEGY_MIX } = await import("./profile.js");
  const limits = `How this owner's profile (conservative) mixes the moves: ${STRATEGY_MIX.conservative.lean}\n\nHard limits: max ${policy.maxTradeUsd} USD per trade, ${policy.dailyCapUsd} USD per day, trades over ${policy.approvalAboveUsd} USD wait for the owner's approval, so a DCA installment is kept at or under it.`;
  const req = { network: "sepolia" as const, today: "2026-12-05", state, limits };
  const steady = await answerSeat("steady", "standard", req);
  console.log("\n[steady]", JSON.stringify(steady.data, null, 2), steady.usage.model);
  const director = await answerSeat("director", "standard", { ...req, opinions: [{ role: "steady", opinion: steady.data }] });
  console.log("\n[director]", JSON.stringify(director.data, null, 2), director.usage.model);
  const d = director.data as { action: string; plan: unknown; stop: unknown } | null;
  if (d && (d.action === "start_dca" || d.action === "set_stop")) {
    const r = applyStrategy(policy, snap, d as never, emptyStrategies());
    console.log("\n[code check]", r.ok ? `${r.detail}${r.notes.length ? ` (${r.notes.join("; ")})` : ""}` : `blocked: ${r.reason}`);
  }
}
