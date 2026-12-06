// Advice only: the agent's hired advisors and its Director answer a question on a fresh snapshot. Every seat runs
// here on Claude (no x402), Risk is not asked, nothing is executed and nothing touches the agent key. The server runs
// this per agent (same env as a tick: MONETA_NETWORK, MONETA_VAULT, ...) for the ask_committee MCP tool.
// Usage: MONETA_QUESTION="..." MONETA_RESULT_FILE=/tmp/x.json npx tsx src/ask.ts
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { STATE_DIR, ASSET, NETWORK } from "./config.js";
import type { Policy } from "./profile.js";
import { readTeam } from "./team.js";
import { receipt } from "./pricing.js";
import { takeSnapshot } from "./snapshot.js";
import { runCommittee, recentDecisions } from "./committee.js";

const question = process.env.MONETA_QUESTION?.trim();
if (!question) throw new Error("Set MONETA_QUESTION");
const profileFile = path.join(STATE_DIR, "profile.json");
if (!existsSync(profileFile)) throw new Error("This agent has no profile yet");
const { policy } = JSON.parse(readFileSync(profileFile, "utf8")) as { policy: Policy };
const hired = readTeam(policy.profile);
process.env.MONETA_TIER = hired.tier;

const snap = await takeSnapshot(policy);
const c = await runCommittee(policy, snap, hired.advisors, { text: question, recent: recentDecisions(STATE_DIR), direct: true, skipRisk: true });
const bill = receipt(c.usage);
const result = {
  at: snap.at,
  network: NETWORK,
  question,
  adviceOnly: true,
  portfolio: {
    totalUsd: Math.round(snap.portfolio.totalUsd * 100) / 100,
    assetSharePct: Math.round(snap.portfolio.shares.asset * 1000) / 10,
    assetBandPct: policy.assetBand.map((x) => Math.round(x * 1000) / 10),
    asset: ASSET.symbol,
    assetUsd: snap.price.marketUsdPerAsset,
  },
  team: hired,
  opinions: c.opinions,
  directorWouldDo: c.decision,
  modelCostUsd: Math.round(bill.modelCostUsd * 1e4) / 1e4,
};
if (process.env.MONETA_RESULT_FILE) writeFileSync(process.env.MONETA_RESULT_FILE, JSON.stringify(result));
else console.log(JSON.stringify(result, null, 2));
