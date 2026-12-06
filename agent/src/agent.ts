// The long-running agent. Every MONETA_INTERVAL_MIN minutes (default 15): the demo keeper realigns the pool if it
// drifted from the market (on mainnet, arbitrageurs do this), code runs the standing strategies (stop orders, a due
// DCA installment; no models), then the committee wakes only if a trigger fired.
// MONETA_INSTRUCTION (set by the server when the owner instructs the committee) skips the trigger check: the committee
// meets for the owner's request on this tick.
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
import { runStrategies } from "./strategies.js";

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
  const strat = await runStrategies(policy, snap, (l) => console.log(`[${stamp}] ${l}`)).catch((e: Error) => {
    console.log(`[${stamp}] strategies failed: ${String(e.message ?? e).slice(0, 200)}`);
    return null;
  });
  if (strat) snap = strat.snap;
  const t = shouldRun(policy, snap, team.pace);
  // A stop order that sold changed the portfolio on its own: the team should look at it.
  const fired = strat?.events.filter((e) => e.kind !== "dca" && (e.status === "executed" || e.status === "queued")) ?? [];
  if (fired.length) {
    t.run = true;
    t.reasons.push(...fired.map((e) => `${e.kind === "stop_loss" ? "the stop loss" : "the take profit"} fired`));
  }
  if (process.env.MONETA_INSTRUCTION) {
    t.run = true;
    t.reasons.unshift("the owner asked");
  }
  if (!t.run) {
    console.log(`[${stamp}] ${NETWORK}: nothing changed (${PACES[team.pace].label}); no models called`);
    return;
  }
  console.log(`[${stamp}] ${NETWORK}: waking the committee: ${t.reasons.join("; ")}\n`);
  run("cycle.ts");
}

await tick();
if (!once) setInterval(() => tick().catch((e) => console.error(String(e).slice(0, 300))), INTERVAL_MIN * 60_000);
