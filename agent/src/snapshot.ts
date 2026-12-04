// Everything the committee sees in one cycle, read from chain and the network's price source. Plain numbers in USD.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { zeroAddress } from "viem";
import { deployment as d, DECIMALS, ASSET, STATE_DIR } from "./config.js";
import { publicClient, vaultAbi, hookAbi, poolKey, poolId, readSqrtPrice, readPoolLiquidity, maxTradeForImpactUsd, usdPerAsset, usdOfLiquidity, balances } from "./chain.js";
import { priceNow, priceHistory } from "./market.js";
import type { Policy } from "./profile.js";

export interface Ledger {
  /** Portfolio value when the agent started managing it. Profit is measured against this. */
  basisUsd: number;
  /** Profit already moved into the LP. */
  sweptUsd: number;
  startedAt: string;
}

const LEDGER = path.join(STATE_DIR, "ledger.json");
export function readLedger(): Ledger | null {
  return existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, "utf8")) : null;
}
export function writeLedger(l: Ledger) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(LEDGER, JSON.stringify(l, null, 2));
}

export type Snapshot = Awaited<ReturnType<typeof takeSnapshot>>;

export async function takeSnapshot(policy: Policy) {
  const sqrt = await readSqrtPrice();
  const poolPrice = usdPerAsset(sqrt);
  const poolLiquidity = await readPoolLiquidity();
  const depth = maxTradeForImpactUsd(poolLiquidity, sqrt, policy.maxImpactBps);
  const [market, history, bal, stats, feeAgent, feeAnon, limUsd, limAsset, spentUsdRaw, spentAssetRaw, pending] = await Promise.all([
    priceNow(),
    priceHistory(),
    balances(d.vault),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "stats", args: [poolId, d.vault] }),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "quoteFee", args: [poolKey, d.vault] }),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "quoteFee", args: [poolKey, zeroAddress] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "limits", args: [d.mUSD] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "limits", args: [ASSET.address] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "spentToday", args: [d.mUSD] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "spentToday", args: [ASSET.address] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "pendingCount" }),
  ]);
  const [budgetRaw, budgetCapRaw, maxChargeRaw, chargedRaw] = await Promise.all(
    (["budget", "budgetCap", "maxChargePerCycle", "totalCharged"] as const).map((fn) =>
      publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: fn }) as Promise<bigint>,
    ),
  );
  const toUsd = (raw: bigint) => Number(raw) / 10 ** DECIMALS.mUSD;
  // The operating budget sits in the same USD balance but is not capital: it pays for cycles.
  const capitalUsd = bal.usd - toUsd(budgetRaw);
  const [, lpLiquidity] = stats;
  const lpUsd = usdOfLiquidity(lpLiquidity, sqrt);
  // Value the asset at the market price, not the pool's: a pool off the market would fake profit.
  const assetUsd = bal.asset * market.usdPerAsset;
  const totalUsd = capitalUsd + assetUsd + lpUsd;

  let ledger = readLedger();
  if (!ledger) {
    ledger = { basisUsd: totalUsd, sweptUsd: 0, startedAt: new Date().toISOString() };
    writeLedger(ledger);
  }
  const profitUsd = totalUsd - ledger.basisUsd;

  const usdLim = (raw: bigint) => Number(raw) / 10 ** DECIMALS.mUSD;
  const assetLim = (raw: bigint) => (Number(raw) / 10 ** DECIMALS.asset) * poolPrice;

  return {
    at: new Date().toISOString(),
    profile: policy.profile,
    bands: { asset: policy.assetBand, lp: policy.lpBand },
    price: {
      poolUsdPerAsset: poolPrice,
      marketUsdPerAsset: market.usdPerAsset,
      deviationPct: ((poolPrice - market.usdPerAsset) / market.usdPerAsset) * 100,
      history: history.map((h) => ({ hoursAgo: h.hoursAgo, usdPerAsset: h.usdPerAsset })),
      source: market.source,
    },
    portfolio: {
      usd: capitalUsd,
      asset: bal.asset,
      assetUsd,
      lpUsd,
      totalUsd,
      shares: { usd: capitalUsd / totalUsd, asset: assetUsd / totalUsd, lp: lpUsd / totalUsd },
    },
    raw: { usd: bal.usdRaw, asset: bal.assetRaw, lpLiquidity, sqrtPriceX96: sqrt },
    pnl: { basisUsd: ledger.basisUsd, profitUsd, sweptUsd: ledger.sweptUsd, sweepableUsd: Math.max(0, profitUsd - ledger.sweptUsd) },
    pool: { depthUsdPerSide: depth.sideUsd, maxTradeForImpactUsd: depth.maxUsd, maxImpactBps: policy.maxImpactBps },
    fees: { agentBps: feeAgent / 100, anonymousBps: feeAnon / 100 },
    limits: {
      maxTradeUsd: usdLim(limUsd[0]),
      dailyCapUsd: usdLim(limUsd[1]),
      approvalAboveUsd: usdLim(limUsd[2]),
      spentTodayUsd: usdLim(spentUsdRaw) + assetLim(spentAssetRaw),
      assetMaxTradeUsd: assetLim(limAsset[0]),
    },
    pendingApprovals: Number(pending),
    budget: { usd: toUsd(budgetRaw), capUsd: toUsd(budgetCapRaw), maxChargePerCycleUsd: toUsd(maxChargeRaw), totalChargedUsd: toUsd(chargedRaw) },
  };
}

/** What the LLMs get: the snapshot without bigint fields, rounded. */
export function forModel(s: Snapshot) {
  const { raw, ...rest } = s;
  return JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)));
}
