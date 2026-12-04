// The long-running agent. Every MONETA_INTERVAL_MIN minutes (default 15): the demo keeper realigns the pool if it
// drifted from the market (on mainnet, arbitrageurs do this), then the committee wakes only if a trigger fired.
// Usage: npm run agent            (loop)
//        npm run agent -- --once  (one tick)
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { STATE_DIR, AGENT_DIR, NETWORK } from "./config.js";
import type { Policy } from "./profile.js";
import { takeSnapshot } from "./snapshot.js";
import { readTeam } from "./team.js";
import { shouldRun, PACES } from "./triggers.js";

const INTERVAL_MIN = Number(process.env.MONETA_INTERVAL_MIN ?? 15);
const KEEPER_DEVIATION_PCT = 1;
const once = process.argv.includes("--once");

function run(script: string) {
  execFileSync("npx", ["tsx", path.join("src", script)], { cwd: AGENT_DIR, stdio: "inherit", env: process.env });
}

async function tick() {
  const profileFile = path.join(STATE_DIR, "profile.json");
  if (!existsSync(profileFile)) throw new Error("Apply a profile first: npm run profile -- profiles/moderate.json");
  const { policy } = JSON.parse(readFileSync(profileFile, "utf8")) as { policy: Policy };
  const team = readTeam(policy.profile);
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");

  let snap = await takeSnapshot(policy);
  if (Math.abs(snap.price.deviationPct) > KEEPER_DEVIATION_PCT) {
    console.log(`[${stamp}] pool ${snap.price.deviationPct.toFixed(2)}% off the market: keeper realigns it`);
    run("align-price.ts");
    snap = await takeSnapshot(policy);
  }
  const t = shouldRun(policy, snap, team.pace);
  if (!t.run) {
    console.log(`[${stamp}] ${NETWORK}: nothing changed (${PACES[team.pace].label}); no models called`);
    return;
  }
  console.log(`[${stamp}] ${NETWORK}: waking the committee: ${t.reasons.join("; ")}\n`);
  run("cycle.ts");
}

await tick();
if (!once) setInterval(() => tick().catch((e) => console.error(String(e).slice(0, 300))), INTERVAL_MIN * 60_000);
