// What a month of an agent would cost the owner, shown before the deposit.
// Cycles per month come from replaying the pace's triggers over the last 7 days of real prices.
// Cost per seat comes from measured receipts in agent/state (or measured defaults from 2026-12-04).
// Usage: npm run estimate -- --net sepolia --team steady,trend,yield,news --tier standard --pace normal
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseAbi } from "viem";
import { STATE_ROOT, NETWORK, type Network } from "./config.js";
import { ALL_ADVISORS, type AdvisorRole } from "./profile.js";
import { seatModel, MARGIN, MEASURED_SEAT_USD, type Seat, type Tier } from "./pricing.js";
import { PACES } from "./triggers.js";
import type { Pace } from "./team.js";
import { net } from "./nets.js";

// ---- cost per seat, averaged over every receipt Moneta has (all networks, all vaults)
function cycleDirs(): string[] {
  const root = STATE_ROOT;
  const dirs: string[] = [];
  for (const n of existsSync(root) ? readdirSync(root) : []) {
    dirs.push(path.join(root, n, "cycles"));
    const vaults = path.join(root, n, "vaults");
    if (existsSync(vaults)) for (const v of readdirSync(vaults)) dirs.push(path.join(vaults, v, "cycles"));
  }
  return dirs.filter((d) => existsSync(d));
}

let samples: { at: number; by: Record<string, number[]> } | null = null;
function seatSamples() {
  if (samples && Date.now() - samples.at < 10 * 60_000) return samples.by;
  const by: Record<string, number[]> = {};
  for (const dir of cycleDirs())
    for (const f of readdirSync(dir)) {
      const j = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
      for (const l of j.bill?.lines ?? []) {
        if (l.model === "cached") continue;
        const key = ["news", "director", "risk"].includes(l.seat) ? l.seat : l.model;
        (by[key] ??= []).push(l.costUsd);
      }
    }
  samples = { at: Date.now(), by };
  return by;
}

export function seatCost(seat: Seat, tier: Tier) {
  const key = ["news", "director", "risk"].includes(seat) ? seat : seatModel(seat, tier);
  const xs = seatSamples()[key];
  return xs?.length ? xs.reduce((a, b) => a + b, 0) / xs.length : MEASURED_SEAT_USD[key];
}

// ---- last week of prices, cached an hour per network
const weeks = new Map<Network, { at: number; points: { t: number; p: number }[] }>();

async function weekOfPrices(network: Network): Promise<{ t: number; p: number }[]> {
  const hit = weeks.get(network);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.points;
  const now = Math.floor(Date.now() / 1000);
  let points: { t: number; p: number }[] = [];
  if (network === "sepolia") {
    const client = net("sepolia").client;
    const feed = "0x694AA1769357215DE4FAC081bf1f309aDC325306";
    const abi = parseAbi([
      "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
      "function getRoundData(uint80) view returns (uint80, int256, uint256, uint256, uint80)",
    ]);
    const head = (await client.readContract({ address: feed, abi, functionName: "latestRoundData" })) as readonly bigint[];
    const ids = Array.from({ length: 260 }, (_, i) => head[0] - BigInt(i));
    const rounds = await client.multicall({
      contracts: ids.map((id) => ({ address: feed, abi, functionName: "getRoundData", args: [id] }) as const),
      allowFailure: true,
    });
    points = rounds
      .filter((r) => r.status === "success")
      .map((r) => {
        const v = r.result as readonly bigint[];
        return { t: Number(v[3]), p: Number(v[1]) / 1e8 };
      })
      .filter((x) => x.t >= now - 7 * 86_400);
  } else {
    for (let h = 168; h >= 0; h -= 12) {
      const batch = await Promise.all(
        Array.from({ length: 12 }, (_, k) => h - k)
          .filter((x) => x >= 0)
          .map(async (hh) => {
            const t = now - hh * 3600;
            const r = ((await (await fetch(`https://testnet.mirrornode.hedera.com/api/v1/network/exchangerate?timestamp=lte:${t}`)).json()) as any).current_rate;
            return { t, p: r.cent_equivalent / r.hbar_equivalent / 100 };
          }),
      );
      points.push(...batch);
    }
  }
  points.sort((a, b) => a.t - b.t);
  weeks.set(network, { at: Date.now(), points });
  return points;
}

export interface Estimate {
  network: Network;
  team: AdvisorRole[];
  tier: Tier;
  pace: Pace;
  paceLabel: string;
  cyclesLastWeek: number;
  days: number;
  cyclesPerMonth: number;
  perCycleUsd: number; // charged, without News
  newsPerRunUsd: number | null; // charged, at most twice a day
  monthModelUsd: number;
  monthUsd: number; // charged to the operating budget
  margin: number;
}

export async function estimateMonth(network: Network, team: AdvisorRole[], tier: Tier, pace: Pace): Promise<Estimate> {
  const prices = await weekOfPrices(network);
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
  const hasNews = team.includes("news");
  const newsRuns = hasNews ? Math.min(perMonth, 60) : 0; // News is cached 12h
  const desk = team.filter((r) => r !== "news").reduce((s, r) => s + seatCost(r, tier), 0);
  const perCycle = desk + seatCost("director", tier) + 0.5 * seatCost("risk", tier); // Risk only reviews when there is a move
  const modelCost = perMonth * perCycle + newsRuns * seatCost("news", tier);
  return {
    network,
    team,
    tier,
    pace,
    paceLabel: cfg.label,
    cyclesLastWeek: cycles,
    days,
    cyclesPerMonth: perMonth,
    perCycleUsd: perCycle * (1 + MARGIN),
    newsPerRunUsd: hasNews ? seatCost("news", tier) * (1 + MARGIN) : null,
    monthModelUsd: modelCost,
    monthUsd: modelCost * (1 + MARGIN),
    margin: MARGIN,
  };
}

async function cli() {
  const arg = (name: string, def: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
  };
  const teamArg = arg("team", "steady,trend,yield,news");
  const team: AdvisorRole[] = teamArg === "all" ? ALL_ADVISORS : (teamArg.split(",") as AdvisorRole[]);
  const e = await estimateMonth(arg("net", NETWORK) as Network, team, arg("tier", "standard") as Tier, arg("pace", "normal") as Pace);
  const sym = net(e.network).asset.symbol;
  console.log(`Team (${e.tier}): ${e.team.join(", ")}`);
  console.log(`Pace: ${e.pace} (${e.paceLabel})`);
  console.log(`Last 7 days of ${sym}: ${e.cyclesLastWeek} committee runs in ${e.days.toFixed(1)} days -> about ${e.cyclesPerMonth.toFixed(0)} cycles a month`);
  console.log(`Per cycle: ${(e.perCycleUsd * 100).toFixed(2)} US cents${e.newsPerRunUsd ? `, plus News (${(e.newsPerRunUsd * 100).toFixed(1)} cents, at most twice a day)` : ""}`);
  console.log(`Estimated month: ${e.monthUsd.toFixed(2)} USD from the operating budget (model cost ${e.monthModelUsd.toFixed(2)} USD + ${e.margin * 100}% Moneta)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await cli();
