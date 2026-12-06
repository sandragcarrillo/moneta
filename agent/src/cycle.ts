// One investment cycle: read state, the committee decides, code guards, the vault executes, HCS records.
// MONETA_INSTRUCTION carries the owner's request into the advisors' and the Director's prompts; the cycle is recorded
// with it (ownerAsk). MONETA_RESULT_FILE, when set, receives the path of the cycle file (or why no cycle ran).
// Usage: npx tsx src/cycle.ts
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { STATE_DIR, ASSET, NETWORK, deployment as d } from "./config.js";
import type { Policy } from "./profile.js";
import { readTeam } from "./team.js";
import { writeLastCycle } from "./triggers.js";
import { receipt } from "./pricing.js";
import { refillFromProfit, payForCycle, MIN_BUDGET_USD } from "./billing.js";
import { takeSnapshot, readLedger, writeLedger } from "./snapshot.js";
import { runCommittee, recentDecisions } from "./committee.js";
import { x402Label } from "./x402.js";
import { markDue, seatVersions } from "./reputation.js";
import { guard } from "./guard.js";
import { execute, type Execution } from "./execute.js";
import { logToHcs, closeHcs } from "./hcs.js";
import { isStrategy } from "./actions.js";
import { applyStrategy, readStrategies, writeStrategies } from "./strategy-state.js";
import { runStrategies } from "./strategies.js";
import { agentEnsName, publishCycle } from "./ens/publish.js";
import { advisorName } from "./ens/records.js";

const profileFile = path.join(STATE_DIR, "profile.json");
if (!existsSync(profileFile)) throw new Error("Apply a profile first: npm run profile -- profiles/moderate.json");
const { policy } = JSON.parse(readFileSync(profileFile, "utf8")) as { policy: Policy };
const instruction = process.env.MONETA_INSTRUCTION?.trim() || null;
/** Tells the server that started this cycle where its record is, or why none was written. */
function report(r: { file: string } | { skipped: string }) {
  if (process.env.MONETA_RESULT_FILE) writeFileSync(process.env.MONETA_RESULT_FILE, JSON.stringify(r));
}
if (instruction) console.log(`The owner asks: ${instruction}\n`);

let snap = await takeSnapshot(policy);
// Profit pays the team first: refill the operating budget up to the owner's cap before anything else.
const refill = await refillFromProfit(snap);
if (refill) {
  console.log(`Budget refilled with ${refill.usd} USD of profit: ${refill.tx}`);
  snap = await takeSnapshot(policy);
}
const p = snap.portfolio;
console.log(`Profile ${policy.profile} · portfolio ${p.totalUsd.toFixed(2)} USD (USD ${(p.shares.usd * 100).toFixed(1)}%, ${ASSET.symbol} ${(p.shares.asset * 100).toFixed(1)}%, LP ${(p.shares.lp * 100).toFixed(1)}%)`);
console.log(`${ASSET.symbol} ${snap.price.marketUsdPerAsset.toFixed(5)} USD · profit ${snap.pnl.profitUsd.toFixed(2)} USD · agent fee ${snap.fees.agentBps} bps vs ${snap.fees.anonymousBps} anonymous\n`);

// The owner's team: state/<network>/team.json, else the profile's suggestion. MONETA_TEAM / MONETA_TIER override.
const hired = readTeam(policy.profile);
const team = hired.advisors;
process.env.MONETA_TIER = hired.tier;
console.log(`Team (${hired.tier}): ${team.join(", ")} · operating budget ${snap.budget.usd.toFixed(2)} USD (cap ${snap.budget.capUsd}, max ${snap.budget.maxChargePerCycleUsd} per cycle)\n`);
if (snap.budget.usd < MIN_BUDGET_USD) {
  console.log(`Operating budget below ${MIN_BUDGET_USD} USD: skipping the committee. The owner can allocate more, or profit will refill it.`);
  report({ skipped: `The operating budget is ${snap.budget.usd.toFixed(2)} USD, under the ${MIN_BUDGET_USD} USD a cycle needs. Move some capital into the budget, then ask again.` });
  process.exit(0);
}

// Mark the team's past calls first, so the Director sees today's track record (and a fired seat is replaced before it speaks).
await markDue((s) => console.log(s)).catch((e) => console.log(`Marking failed: ${String(e).slice(0, 200)}`));
const versions = seatVersions();

const c = await runCommittee(policy, snap, team, instruction ? { text: instruction, recent: recentDecisions(STATE_DIR) } : undefined);
const bill = receipt(c.usage);
const payment = await payForCycle(snap, bill, c.purchases);
for (const o of c.opinions) {
  console.log(o.opinion ? `[${o.role}] ${o.opinion.action} ${o.opinion.amountUsd} USD${o.opinion.plan ? ` every ${o.opinion.plan.everyHours}h x${o.opinion.plan.installments}` : ""}${o.opinion.stop ? ` ${o.opinion.stop.kind} at ${o.opinion.stop.triggerPrice}, ${o.opinion.stop.sellPct}%` : ""} (confidence ${o.opinion.confidence}): ${o.opinion.reasoning}` : `[${o.role}] no opinion (model refusal)`);
}
const dec = c.decision;
console.log(dec ? `\n[director] ${dec.action} ${dec.amountUsd} USD, follows ${dec.followed.join(", ") || "no one"}: ${dec.reasoning}` : "\n[director] no decision, holding");
if (c.review) console.log(`[risk] ${c.review.approve ? "approves" : "vetoes"}: ${c.review.reasoning}`);

let outcome: { status: string; detail: string; tx?: string; pendingId?: number; guardNotes?: string[] };
if (!dec || dec.action === "hold") {
  outcome = { status: "hold", detail: dec?.reasoning ?? "no decision from the committee" };
} else if (c.review && !c.review.approve) {
  outcome = { status: "vetoed", detail: c.review.reasoning };
} else if (isStrategy(dec.action)) {
  // A strategy is checked by code like a trade, then saved; its trades run on later ticks through guard.ts.
  const r = applyStrategy(policy, snap, { ...dec, action: dec.action }, readStrategies(STATE_DIR));
  if (!r.ok) {
    outcome = { status: "blocked_by_guard", detail: r.reason };
  } else {
    writeStrategies(STATE_DIR, r.state);
    if (r.notes.length) console.log(`[guard] ${r.notes.join("; ")}`);
    outcome = { status: "set", detail: r.detail, guardNotes: r.notes };
    if (dec.action === "start_dca") {
      // The first installment buys now, so the plan shows up in the vault this cycle.
      const run = await runStrategies(policy, snap);
      const first = run.events.find((e) => e.kind === "dca");
      if (first) outcome = { ...outcome, detail: `${r.detail}. ${first.detail}`, tx: first.tx };
    }
  }
} else {
  const g = guard(policy, snap, dec.action, dec.amountUsd);
  if (!g.ok) {
    outcome = { status: "blocked_by_guard", detail: g.reason };
  } else {
    if (g.notes.length) console.log(`[guard] ${g.notes.join("; ")}`);
    const ex: Execution = await execute(g.order, policy, snap);
    outcome = { ...ex, guardNotes: g.notes };
    if (ex.status === "executed" && g.order.action === "add_liquidity") {
      const l = readLedger()!;
      writeLedger({ ...l, sweptUsd: l.sweptUsd + Math.min(g.order.amountUsd, snap.pnl.sweepableUsd) });
    }
  }
}
console.log(`\nOutcome: ${outcome.status} · ${outcome.detail}${outcome.tx ? `\n  ${outcome.tx}` : ""}`);

console.log("\nCycle receipt:");
for (const l of bill.lines) console.log(`  ${l.seat.padEnd(13)} ${l.model.padEnd(18)} in ${String(l.inputTokens).padStart(6)}  out ${String(l.outputTokens).padStart(5)}${l.searches ? `  searches ${l.searches}` : ""}  ${l.costUsd.toFixed(4)} USD`);
console.log(`  model cost ${bill.modelCostUsd.toFixed(4)} USD · charge ${bill.chargeUsd.toFixed(4)} USD`);
if (c.purchases.length) {
  console.log(`  bought over x402 (${x402Label()}):`);
  for (const b of c.purchases) console.log(`    ${b.seat.padEnd(13)} ${b.amount.toFixed(5)} ${b.unit} to ${b.payTo}  ${b.url}`);
}
console.log(payment.tx ? `  budget reimbursed the agent ${payment.paidUsd} USD of ${payment.owedUsd.toFixed(4)}: ${payment.tx}` : `  not reimbursed: ${payment.error ?? "empty budget"}`);
if (payment.absorbedUsd > 0.0001) console.log(`  absorbed by the agent (above the owner's per-cycle cap or the budget): ${payment.absorbedUsd.toFixed(4)} USD`);

const short = (s: string) => (s.length > 220 ? s.slice(0, 217) + "..." : s);
const ensName = agentEnsName();
const entry = {
  v: 1,
  agent: ensName,
  vault: d.vault,
  agentId: d.agentId,
  at: snap.at,
  profile: policy.profile,
  ...(instruction ? { ownerAsk: short(instruction) } : {}),
  portfolioUsd: Math.round(p.totalUsd * 100) / 100,
  network: NETWORK,
  asset: ASSET.symbol,
  assetUsd: Math.round(snap.price.marketUsdPerAsset * 1e5) / 1e5,
  advisors: c.opinions.map((o) => ({ role: o.role, ens: advisorName(o.role), action: o.opinion?.action ?? null, usd: o.opinion?.amountUsd ?? 0 })),
  decision: dec ? { action: dec.action, usd: dec.amountUsd, ...(dec.plan ? { plan: dec.plan } : {}), ...(dec.stop ? { stop: dec.stop } : {}), why: short(dec.reasoning) } : null,
  risk: c.review ? { approve: c.review.approve, why: short(c.review.reasoning) } : null,
  outcome: { status: outcome.status, tx: outcome.tx?.split("/").pop(), detail: short(outcome.detail) },
  usage: bill.lines.map((l) => ({ seat: l.seat, model: l.model, in: l.inputTokens, out: l.outputTokens, searches: l.searches })),
  costUsd: Math.round(bill.modelCostUsd * 1e4) / 1e4,
  chargeUsd: Math.round(bill.chargeUsd * 1e4) / 1e4,
  x402: c.purchases.map((b) => ({ seat: b.seat, amount: b.amount, unit: b.unit, tx: b.tx })),
  paid: { usd: payment.paidUsd, tx: payment.tx?.split("/").pop(), receiptHash: payment.receiptHash },
  refill: refill ? { usd: refill.usd, tx: refill.tx.split("/").pop() } : null,
};
writeLastCycle({ at: Date.now(), marketUsdPerAsset: snap.price.marketUsdPerAsset, action: dec?.action ?? null });
const hcs = await logToHcs(entry).catch((e) => (console.log(`HCS failed: ${String(e).slice(0, 200)}`), null));
if (hcs) console.log(`Decision log: message #${hcs.sequence} on ${hcs.url}`);
closeHcs();

// The agent's own name carries its latest cycle, written with the agent's key (Enhanced Access Control).
const ens = await publishCycle({
  network: NETWORK,
  at: snap.at,
  action: dec ? `${dec.action} ${dec.amountUsd} USD` : "none",
  outcome: outcome.status,
  tx: outcome.tx ?? null,
  paidUsd: payment.paidUsd,
  receiptHash: payment.receiptHash,
  hcs: hcs?.url ?? null,
}).catch((e) => (console.log(`ENS record failed: ${String(e).slice(0, 200)}`), null));
if (ens) console.log(`${ensName} updated its "last-cycle" record: ${ens}`);

mkdirSync(path.join(STATE_DIR, "cycles"), { recursive: true });
const cycleFile = path.join(STATE_DIR, "cycles", `${snap.at.replace(/[:.]/g, "-")}.json`);
const ownerAsk = instruction ? { text: instruction, at: new Date().toISOString() } : undefined;
writeFileSync(cycleFile, JSON.stringify({ snapshot: { ...snap, raw: undefined }, ownerAsk, team: hired, seatVersions: versions, committee: c, bill, payment, refill, outcome, hcs, ens }, null, 2));
report({ file: cycleFile });
