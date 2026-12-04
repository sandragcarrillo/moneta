// Exercises the pool rebalance path without the committee: add liquidity, then pull part of it back through the guard.
// Usage: MONETA_NETWORK=hedera-testnet MONETA_VAULT=0x… MONETA_AGENT_ID=… npx tsx src/lp-check.ts [addUsd] [removeUsd]
import { readFileSync } from "node:fs";
import path from "node:path";
import { STATE_DIR } from "./config.js";
import type { Policy } from "./profile.js";
import { takeSnapshot } from "./snapshot.js";
import { guard } from "./guard.js";
import { execute } from "./execute.js";

const [addUsd, removeUsd] = [Number(process.argv[2] ?? 60), Number(process.argv[3] ?? 30)];
const { policy } = JSON.parse(readFileSync(path.join(STATE_DIR, "profile.json"), "utf8")) as { policy: Policy };
const show = (s: Awaited<ReturnType<typeof takeSnapshot>>) =>
  `usd ${s.portfolio.usd.toFixed(2)} · asset ${s.portfolio.assetUsd.toFixed(2)} · lp ${s.portfolio.lpUsd.toFixed(2)} USD`;

let s = await takeSnapshot(policy);
console.log(`before   ${show(s)}`);
if (addUsd > 0) {
  const g = guard(policy, s, "add_liquidity", addUsd);
  if (!g.ok) throw new Error(`guard: ${g.reason}`);
  const ex = await execute(g.order, policy, s);
  console.log(`add      ${ex.status}: ${ex.detail}\n         ${ex.tx ?? ""}`);
  s = await takeSnapshot(policy);
  console.log(`         ${show(s)}`);
}
const g = guard(policy, s, "remove_liquidity", removeUsd);
if (!g.ok) throw new Error(`guard: ${g.reason}`);
if (g.notes.length) console.log(`guard    ${g.notes.join("; ")}`);
const ex = await execute(g.order, policy, s);
console.log(`remove   ${ex.status}: ${ex.detail}\n         ${ex.tx ?? ""}`);
s = await takeSnapshot(policy);
console.log(`after    ${show(s)}`);
