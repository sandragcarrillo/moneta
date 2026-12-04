// What a month of this agent would cost the owner, shown before the deposit.
// Cycles per month come from replaying the pace's triggers over the last 7 days of real prices.
// Cost per seat comes from measured receipts in agent/state (or measured defaults from 2026-12-04).
// Usage: npm run estimate -- --team steady,trend,yield,news --tier standard --pace normal
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { parseAbi } from "viem";
import { AGENT_DIR, NETWORK, ASSET } from "./config.js";
import { publicClient } from "./chain.js";
import { ALL_ADVISORS, type AdvisorRole } from "./profile.js";
import { seatModel, MARGIN, type Seat, type Tier } from "./pricing.js";
import { PACES } from "./triggers.js";
import type { Pace } from "./team.js";

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const teamArg = arg("team", "steady,trend,yield,news");
const team: AdvisorRole[] = teamArg === "all" ? ALL_ADVISORS : (teamArg.split(",") as AdvisorRole[]);
const tier = arg("tier", "standard") as Tier;
const pace = arg("pace", "normal") as Pace;

// ---- cost per seat, from receipts
const MEASURED: Record<string, number> = {
  "claude-haiku-5-5": 0.0004, // desk advisor
  "claude-sonnet-5-5": 0.0052, // desk advisor on pro
  news: 0.06, // Sonnet + one web search, fresh
  director: 0.017,
  risk: 0.011,
};
const samples: Record<string, number[]> = {};
const stateRoot = path.join(AGENT_DIR, "state");
for (const net of existsSync(stateRoot) ? readdirSync(stateRoot) : []) {
  const dir = path.join(stateRoot, net, "cycles");
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir)) {
    const j = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
    for (const l of j.bill?.lines ?? []) {
      if (l.model === "cached") continue;
      const key = ["news", "director", "risk"].includes(l.seat) ? l.seat : l.model;
      (samples[key] ??= []).push(l.costUsd);
    }
  }
}
const seatCost = (seat: Seat) => {
  const key = ["news", "director", "risk"].includes(seat) ? seat : seatModel(seat, tier);
  const xs = samples[key];
  return xs?.length ? xs.reduce((a, b) => a + b, 0) / xs.length : MEASURED[key];
};

// ---- cycles per month, replaying the triggers on last week's prices
async function weekOfPrices(): Promise<{ t: number; p: number }[]> {
  const now = Math.floor(Date.now() / 1000);
  if (NETWORK === "sepolia") {
    const feed = "0x694AA1769357215DE4FAC081bf1f309aDC325306";
    const abi = parseAbi([
      "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
      "function getRoundData(uint80) view returns (uint80, int256, uint256, uint256, uint80)",
    ]);
    const head = (await publicClient.readContract({ address: feed, abi, functionName: "latestRoundData" })) as readonly bigint[];
    const ids = Array.from({ length: 260 }, (_, i) => head[0] - BigInt(i));
    const rounds = await publicClient.multicall({
      contracts: ids.map((id) => ({ address: feed, abi, functionName: "getRoundData", args: [id] }) as const),
      allowFailure: true,
    });
    return rounds
      .filter((r) => r.status === "success")
      .map((r) => {
        const v = r.result as readonly bigint[];
        return { t: Number(v[3]), p: Number(v[1]) / 1e8 };
      })
      .filter((x) => x.t >= now - 7 * 86_400)
      .sort((a, b) => a.t - b.t);
  }
  const points: { t: number; p: number }[] = [];
  for (let h = 168; h >= 0; h -= 12) {
    const batch = await Promise.all(
      Array.from({ length: 12 }, (_, k) => h - k).filter((x) => x >= 0).map(async (hh) => {
        const t = now - hh * 3600;
        const r = ((await (await fetch(`https://testnet.mirrornode.hedera.com/api/v1/network/exchangerate?timestamp=lte:${t}`)).json()) as any).current_rate;
        return { t, p: r.cent_equivalent / r.hbar_equivalent / 100 };
      }),
    );
    points.push(...batch);
  }
  return points.sort((a, b) => a.t - b.t);
}

const prices = await weekOfPrices();
const cfg = PACES[pace];
let cycles = 0;
let last = prices[0];
for (const x of prices) {
  const moved = Math.abs((x.p - last.p) / last.p) * 100 >= cfg.movePct;
  const heartbeat = (x.t - last.t) / 3600 >= cfg.heartbeatH;
  if (moved || heartbeat) {
    cycles++;
    last = x;
  }
}
const days = (prices[prices.length - 1].t - prices[0].t) / 86_400;
const perMonth = (cycles / days) * 30;
const newsRuns = team.includes("news") ? Math.min(perMonth, 60) : 0; // News is cached 12h
const desk = team.filter((r) => r !== "news").reduce((s, r) => s + seatCost(r), 0);
const perCycle = desk + seatCost("director") + 0.5 * seatCost("risk"); // Risk only reviews when there is a move
const modelCost = perMonth * perCycle + newsRuns * seatCost("news");
const charge = modelCost * (1 + MARGIN);

console.log(`Team (${tier}): ${team.join(", ")}`);
console.log(`Pace: ${pace} (${cfg.label})`);
console.log(`Last 7 days of ${ASSET.symbol}: ${cycles} committee runs in ${days.toFixed(1)} days -> about ${perMonth.toFixed(0)} cycles a month`);
console.log(`Per cycle: ${(perCycle * (1 + MARGIN) * 100).toFixed(2)} US cents${team.includes("news") ? `, plus News (${(seatCost("news") * (1 + MARGIN) * 100).toFixed(1)} cents, at most twice a day)` : ""}`);
console.log(`Estimated month: ${charge.toFixed(2)} USD from the operating budget (model cost ${modelCost.toFixed(2)} USD + ${MARGIN * 100}% Moneta)`);
