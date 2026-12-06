// Deterministic last word. Whatever the LLMs decided, the order that reaches the vault obeys the bands.
// The vault then enforces its own on-chain limits (per trade, daily cap, approval queue) on top.
import type { Policy } from "./profile.js";
import { ASSET } from "./config.js";
import type { Snapshot } from "./snapshot.js";
import { isStrategy, type Action, type TradeAction } from "./actions.js";

export interface Order {
  action: TradeAction;
  amountUsd: number;
}
export type GuardResult = { ok: true; order: Order; notes: string[] } | { ok: false; reason: string };

const MIN_ORDER_USD = 1;
const MAX_PRICE_DEVIATION_PCT = 3;

export function guard(policy: Policy, s: Snapshot, action: Action, amountUsd: number): GuardResult {
  if (action === "hold") return { ok: false, reason: "The committee chose to hold" };
  // Strategies are checked by applyStrategy (strategy-state.ts); each trade they later make comes back through here.
  if (isStrategy(action)) return { ok: false, reason: `${action} is a strategy, not a trade` };
  const notes: string[] = [];
  const p = s.portfolio;
  let amount = Math.min(amountUsd, policy.maxTradeUsd);
  if (amount < amountUsd) notes.push(`amount cut to the per-trade max (${policy.maxTradeUsd} USD)`);

  const room = policy.dailyCapUsd - s.limits.spentTodayUsd;
  // Moving liquidity in or out of the pool spends nothing, so the daily cap does not apply to it.
  const liquidityMove = action === "add_liquidity" || action === "remove_liquidity";
  if (!liquidityMove && room < MIN_ORDER_USD) return { ok: false, reason: `Today's ${policy.dailyCapUsd} USD trading cap is used up; it resets at 00:00 UTC` };
  if (!liquidityMove && amount > room) {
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

  if (action === "remove_liquidity") {
    if (p.lpUsd < MIN_ORDER_USD) return { ok: false, reason: "There is no liquidity in the pool to remove" };
    // A pool off the market would hand back a skewed mix of USD and asset: wait for it to realign.
    if (Math.abs(s.price.deviationPct) > MAX_PRICE_DEVIATION_PCT)
      return { ok: false, reason: `Pool price is ${s.price.deviationPct.toFixed(1)}% away from the market; no liquidity moves until it realigns` };
    const share = p.assetUsd / p.totalUsd;
    const assetOutOfBand = share < policy.assetBand[0] || share > policy.assetBand[1];
    // Down to the band floor, or further when the asset band needs what the pool holds.
    const cap = assetOutOfBand ? p.lpUsd : p.lpUsd - policy.lpBand[0] * p.totalUsd;
    if (cap <= 0) return { ok: false, reason: `Liquidity is at the bottom of its band (${policy.lpBand[0] * 100}%) and the asset is inside its band` };
    if (amount > cap) {
      amount = cap;
      notes.push(assetOutOfBand ? `amount cut to all the liquidity in the pool (${cap.toFixed(2)} USD)` : `amount cut to keep liquidity at its band floor (${(policy.lpBand[0] * 100).toFixed(0)}%)`);
    }
  }

  if (amount < MIN_ORDER_USD) return { ok: false, reason: `Final amount ${amount.toFixed(2)} USD is under the ${MIN_ORDER_USD} USD minimum` };
  return { ok: true, order: { action, amountUsd: Math.floor(amount * 100) / 100 }, notes };
}
