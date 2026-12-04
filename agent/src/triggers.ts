// Event-driven pace: the committee (and its cost) runs only when something changed. Reads are free; models are not.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { STATE_DIR } from "./config.js";
import type { Policy } from "./profile.js";
import type { Snapshot } from "./snapshot.js";
import type { Pace } from "./team.js";

export interface LastCycle {
  at: number;
  marketUsdPerAsset: number;
  action: string | null;
}

/** Per pace: price move that wakes the committee, how long a standing band breach waits, and the heartbeat. */
export const PACES: Record<Pace, { movePct: number; bandCooldownH: number; heartbeatH: number; label: string }> = {
  calm: { movePct: 3, bandCooldownH: 24, heartbeatH: 48, label: "wakes on 3% moves, otherwise every 2 days" },
  normal: { movePct: 1.5, bandCooldownH: 6, heartbeatH: 24, label: "wakes on 1.5% moves, otherwise daily" },
  active: { movePct: 0.75, bandCooldownH: 2, heartbeatH: 6, label: "wakes on 0.75% moves, otherwise every 6 hours" },
};

const file = () => path.join(STATE_DIR, "last-cycle.json");
export function readLastCycle(): LastCycle | null {
  return existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : null;
}
export function writeLastCycle(l: LastCycle) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(file(), JSON.stringify(l));
}

export function shouldRun(policy: Policy, s: Snapshot, pace: Pace): { run: boolean; reasons: string[] } {
  const cfg = PACES[pace];
  const last = readLastCycle();
  if (!last) return { run: true, reasons: ["first cycle"] };
  const hours = (Date.now() - last.at) / 3_600_000;
  const reasons: string[] = [];
  const move = ((s.price.marketUsdPerAsset - last.marketUsdPerAsset) / last.marketUsdPerAsset) * 100;
  if (Math.abs(move) >= cfg.movePct) reasons.push(`price moved ${move.toFixed(2)}% since the last cycle`);
  const share = s.portfolio.shares.asset;
  const outOfBand = share < policy.assetBand[0] || share > policy.assetBand[1];
  if (outOfBand && hours >= cfg.bandCooldownH) reasons.push(`asset at ${(share * 100).toFixed(1)}%, outside its band for ${hours.toFixed(1)}h`);
  const lp = s.portfolio.shares.lp;
  if (lp > policy.lpBand[1] && hours >= cfg.bandCooldownH) reasons.push(`liquidity at ${(lp * 100).toFixed(1)}%, above its band`);
  // Profit is marked to market, so small amounts are price noise: wake only for 0.5% of the portfolio, at the band's pace.
  const profitBar = Math.max(1, s.portfolio.totalUsd * 0.005);
  if (s.pnl.sweepableUsd >= profitBar && hours >= cfg.bandCooldownH) reasons.push(`${s.pnl.sweepableUsd.toFixed(2)} USD of profit to move`);
  if (hours >= cfg.heartbeatH) reasons.push(`heartbeat: ${hours.toFixed(1)}h since the last cycle`);
  return { run: reasons.length > 0, reasons };
}
