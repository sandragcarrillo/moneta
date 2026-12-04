// Deterministic last word. Whatever the LLMs decided, the order that reaches the vault obeys the bands.
// The vault then enforces its own on-chain limits (per trade, daily cap, approval queue) on top.
import type { Policy } from "./profile.js";
import { ASSET } from "./config.js";
import type { Snapshot } from "./snapshot.js";
import type { Action } from "./committee.js";

export interface Order {
  action: Exclude<Action, "hold">;
  amountUsd: number;
}
export type GuardResult = { ok: true; order: Order; notes: string[] } | { ok: false; reason: string };

const MIN_ORDER_USD = 1;
const MAX_PRICE_DEVIATION_PCT = 3;

export function guard(policy: Policy, s: Snapshot, action: Action, amountUsd: number): GuardResult {
  if (action === "hold") return { ok: false, reason: "The committee chose to hold" };
  const notes: string[] = [];
  const p = s.portfolio;
  let amount = Math.min(amountUsd, policy.maxTradeUsd);
  if (amount < amountUsd) notes.push(`amount cut to the per-trade max (${policy.maxTradeUsd} USD)`);

  const room = policy.dailyCapUsd - s.limits.spentTodayUsd;
  if (action !== "add_liquidity" && amount > room) {
    amount = room;
    notes.push(`amount cut to what is left of the daily cap (${room.toFixed(2)} USD)`);
  }

  if (action === "buy" || action === "sell") {
    if (Math.abs(s.price.deviationPct) > MAX_PRICE_DEVIATION_PCT)
      return { ok: false, reason: `Pool price is ${s.price.deviationPct.toFixed(1)}% away from the market; no trading until it realigns` };
    if (amount > s.pool.maxTradeForImpactUsd) {
      amount = s.pool.maxTradeForImpactUsd;
      notes.push(`amount cut to ${amount.toFixed(2)} USD so price impact stays under ${policy.maxImpactBps / 100}% (the hook reverts above it)`);
    }
  }

  if (action === "buy") {
    const maxAssetUsd = policy.assetBand[1] * p.totalUsd - p.assetUsd;
    if (maxAssetUsd <= 0) return { ok: false, reason: `${ASSET.symbol} is already at the top of the profile band` };
    if (amount > maxAssetUsd) {
      amount = maxAssetUsd;
      notes.push(`amount cut to stay under ${policy.assetBand[1] * 100}% in ${ASSET.symbol}`);
    }
    amount = Math.min(amount, p.usd * 0.98);
  }

  if (action === "sell") {
    const maxSellUsd = p.assetUsd - policy.assetBand[0] * p.totalUsd;
    if (maxSellUsd <= 0) return { ok: false, reason: `${ASSET.symbol} is already at the bottom of the profile band` };
    if (amount > maxSellUsd) {
      amount = maxSellUsd;
      notes.push(`amount cut to stay above ${policy.assetBand[0] * 100}% in ${ASSET.symbol}`);
    }
    amount = Math.min(amount, p.assetUsd * 0.98);
  }

  if (action === "add_liquidity") {
    // Profit goes to the pool. Below the band floor the LP can also be topped up from the portfolio.
    const belowFloor = Math.max(0, policy.lpBand[0] * p.totalUsd - p.lpUsd);
    const cap = Math.max(s.pnl.sweepableUsd, belowFloor);
    const lpRoom = policy.lpBand[1] * p.totalUsd - p.lpUsd;
    if (cap <= 0) return { ok: false, reason: "No profit to move into the pool and liquidity is inside its band" };
    if (lpRoom <= 0) return { ok: false, reason: "Liquidity is already at the top of its band" };
    if (amount > cap) {
      amount = cap;
      notes.push(`amount cut to available profit plus what the band is missing (${cap.toFixed(2)} USD)`);
    }
    amount = Math.min(amount, lpRoom, 2 * Math.min(p.usd, p.assetUsd) * 0.98);
  }

  if (amount < MIN_ORDER_USD) return { ok: false, reason: `Final amount ${amount.toFixed(2)} USD is under the ${MIN_ORDER_USD} USD minimum` };
  return { ok: true, order: { action, amountUsd: Math.floor(amount * 100) / 100 }, notes };
}
