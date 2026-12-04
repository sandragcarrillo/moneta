// One investment cycle: read state, the committee decides, code guards, the vault executes, HCS records.
// Usage: npx tsx src/cycle.ts
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { STATE_DIR, ASSET, NETWORK, deployment as d } from "./config.js";
import type { Policy } from "./profile.js";
import { takeSnapshot, readLedger, writeLedger } from "./snapshot.js";
import { runCommittee } from "./committee.js";
import { guard } from "./guard.js";
import { execute, type Execution } from "./execute.js";
import { logToHcs, closeHcs } from "./hcs.js";

const profileFile = path.join(STATE_DIR, "profile.json");
if (!existsSync(profileFile)) throw new Error("Apply a profile first: npm run profile -- profiles/moderate.json");
const { policy } = JSON.parse(readFileSync(profileFile, "utf8")) as { policy: Policy };

const snap = await takeSnapshot(policy);
const p = snap.portfolio;
console.log(`Profile ${policy.profile} · portfolio ${p.totalUsd.toFixed(2)} USD (USD ${(p.shares.usd * 100).toFixed(1)}%, ${ASSET.symbol} ${(p.shares.asset * 100).toFixed(1)}%, LP ${(p.shares.lp * 100).toFixed(1)}%)`);
console.log(`${ASSET.symbol} ${snap.price.marketUsdPerAsset.toFixed(5)} USD · profit ${snap.pnl.profitUsd.toFixed(2)} USD · agent fee ${snap.fees.agentBps} bps vs ${snap.fees.anonymousBps} anonymous\n`);

const c = await runCommittee(policy, snap);
for (const o of c.opinions) {
  console.log(o.opinion ? `[${o.role}] ${o.opinion.action} ${o.opinion.amountUsd} USD (confidence ${o.opinion.confidence}): ${o.opinion.reasoning}` : `[${o.role}] no opinion (model refusal)`);
}
const dec = c.decision;
console.log(dec ? `\n[director] ${dec.action} ${dec.amountUsd} USD, follows ${dec.followed.join(", ") || "no one"}: ${dec.reasoning}` : "\n[director] no decision, holding");
if (c.review) console.log(`[risk] ${c.review.approve ? "approves" : "vetoes"}: ${c.review.reasoning}`);

let outcome: { status: string; detail: string; tx?: string; pendingId?: number; guardNotes?: string[] };
if (!dec || dec.action === "hold") {
  outcome = { status: "hold", detail: dec?.reasoning ?? "no decision from the committee" };
} else if (c.review && !c.review.approve) {
  outcome = { status: "vetoed", detail: c.review.reasoning };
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

const short = (s: string) => (s.length > 220 ? s.slice(0, 217) + "..." : s);
const entry = {
  v: 1,
  vault: d.vault,
  agentId: d.agentId,
  at: snap.at,
  profile: policy.profile,
  portfolioUsd: Math.round(p.totalUsd * 100) / 100,
  network: NETWORK,
  asset: ASSET.symbol,
  assetUsd: Math.round(snap.price.marketUsdPerAsset * 1e5) / 1e5,
  advisors: c.opinions.map((o) => ({ role: o.role, action: o.opinion?.action ?? null, usd: o.opinion?.amountUsd ?? 0 })),
  decision: dec ? { action: dec.action, usd: dec.amountUsd, why: short(dec.reasoning) } : null,
  risk: c.review ? { approve: c.review.approve, why: short(c.review.reasoning) } : null,
  outcome: { status: outcome.status, tx: outcome.tx?.split("/").pop(), detail: short(outcome.detail) },
};
const hcs = await logToHcs(entry).catch((e) => (console.log(`HCS failed: ${String(e).slice(0, 200)}`), null));
if (hcs) console.log(`Decision log: message #${hcs.sequence} on ${hcs.url}`);
closeHcs();

mkdirSync(path.join(STATE_DIR, "cycles"), { recursive: true });
writeFileSync(
  path.join(STATE_DIR, "cycles", `${snap.at.replace(/[:.]/g, "-")}.json`),
  JSON.stringify({ snapshot: { ...snap, raw: undefined }, committee: c, outcome, hcs }, null, 2),
);
