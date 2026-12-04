// Data that only some advisors get, each from its own source. Advisors with distinct inputs, not one model in six hats.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { NETWORK, STATE_DIR, DECIMALS, deployment as d } from "./config.js";
import { publicClient, hookAbi, poolKey, poolId, readFeeGrowth, usdOfLiquidity, usdIsToken0 } from "./chain.js";
import type { Snapshot } from "./snapshot.js";

const Q128 = 2n ** 128n;

/** Yield: what the pool pays, what the hook discounts, and whether profit should go into liquidity now. */
export async function yieldDesk(s: Snapshot) {
  const [stats, counts, cfg, [fg0, fg1]] = await Promise.all([
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "stats", args: [poolId, d.vault] }),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "liquidityCounts", args: [poolKey, d.vault] }),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "poolConfig", args: [poolId] }),
    readFeeGrowth(),
  ]);
  const [volume0, lpLiquidity, liquiditySince] = stats;
  const [, , volumeDiscount, liquidityDiscount, minFee, , minLiquidityAge, volumeThreshold, liquidityThreshold] = cfg;
  const sqrt = s.raw.sqrtPriceX96;

  // Fees our position earned since the last cycle: Δ feeGrowthGlobal × our liquidity.
  const file = path.join(STATE_DIR, "yield.json");
  const prev = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { at: number; fg0: string; fg1: string }) : null;
  const now = Date.now();
  let earnedUsd: number | null = null;
  let perDayUsd: number | null = null;
  if (prev && lpLiquidity > 0n) {
    const e0 = Number(((fg0 - BigInt(prev.fg0)) * lpLiquidity) / Q128);
    const e1 = Number(((fg1 - BigInt(prev.fg1)) * lpLiquidity) / Q128);
    const [eUsd, eAsset] = usdIsToken0 ? [e0, e1] : [e1, e0];
    earnedUsd = eUsd / 10 ** DECIMALS.mUSD + (eAsset / 10 ** DECIMALS.asset) * s.price.poolUsdPerAsset;
    const days = (now - prev.at) / 86_400_000;
    perDayUsd = days > 0 ? earnedUsd / days : null;
  }
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify({ at: now, fg0: fg0.toString(), fg1: fg1.toString() }));

  const lpAgeMinutes = liquiditySince > 0n ? (now / 1000 - Number(liquiditySince)) / 60 : 0;
  const missingLiquidity = liquidityThreshold > lpLiquidity ? liquidityThreshold - lpLiquidity : 0n;
  const volumeUsd = usdIsToken0 ? Number(volume0) / 10 ** DECIMALS.mUSD : (Number(volume0) / 10 ** DECIMALS.asset) * s.price.poolUsdPerAsset;
  return {
    ourLpUsd: s.portfolio.lpUsd,
    lpAgeMinutes: Math.round(lpAgeMinutes),
    lpCountsForFeeDiscount: counts,
    usdMoreLiquidityForDiscount: usdOfLiquidity(missingLiquidity, sqrt),
    minLiquidityAgeMinutes: Number(minLiquidityAge) / 60,
    feeNowBps: s.fees.agentBps,
    feeIfLiquidityCountsBps: counts ? s.fees.agentBps : Math.max(minFee, s.fees.agentBps * 100 - liquidityDiscount) / 100,
    liquidityDiscountBps: liquidityDiscount / 100,
    volumeDiscountBps: volumeDiscount / 100,
    agentVolumeUsd: volumeUsd,
    usdVolumeForVolumeDiscount: usdIsToken0 ? Number(volumeThreshold) / 10 ** DECIMALS.mUSD : (Number(volumeThreshold) / 10 ** DECIMALS.asset) * s.price.poolUsdPerAsset,
    feesEarnedSinceLastCycleUsd: earnedUsd,
    feesPerDayUsd: perDayUsd,
    poolDepthUsdPerSide: s.pool.depthUsdPerSide,
    sweepableProfitUsd: s.pnl.sweepableUsd,
  };
}

/** Flows: activity on the asset's main network (mainnet, public endpoints, no keys). */
export async function flowsDesk() {
  return NETWORK === "sepolia" ? ethereumFlows() : hederaFlows();
}

const HEDERA_MAINNET = "https://mainnet-public.mirrornode.hedera.com/api/v1";

async function hederaTxPerBlock(beforeTs?: number) {
  const url = `${HEDERA_MAINNET}/blocks?limit=100&order=desc${beforeTs ? `&timestamp=lt:${beforeTs}` : ""}`;
  const j = (await (await fetch(url)).json()) as { blocks: { count: number }[] };
  return j.blocks.reduce((a, b) => a + b.count, 0) / j.blocks.length;
}

async function hederaFlows() {
  const now = Math.floor(Date.now() / 1000);
  const [txNow, tx24h, tx7d, stake] = await Promise.all([
    hederaTxPerBlock(),
    hederaTxPerBlock(now - 86_400),
    hederaTxPerBlock(now - 7 * 86_400),
    fetch(`${HEDERA_MAINNET}/network/stake`).then((r) => r.json() as Promise<{ stake_total: number; max_stake_rewarded: number }>),
  ]);
  return {
    network: "Hedera mainnet",
    txPerBlock: { now: txNow, dayAgo: tx24h, weekAgo: tx7d },
    activityChangePct: { vsDay: ((txNow - tx24h) / tx24h) * 100, vsWeek: ((txNow - tx7d) / tx7d) * 100 },
    hbarStaked: stake.stake_total / 1e8,
    hbarStakeRewardedCap: stake.max_stake_rewarded / 1e8,
    source: "Hedera mainnet mirror node (blocks, network/stake), last 100 blocks per sample",
  };
}

const ETH_MAINNET_RPC = "https://ethereum-rpc.publicnode.com";

async function feeHistory(newest: string) {
  try {
    return await feeHistoryOrThrow(newest);
  } catch {
    return null; // public RPCs refuse archive ranges at times; the advisor gets what is available
  }
}

async function feeHistoryOrThrow(newest: string) {
  const res = await fetch(ETH_MAINNET_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_feeHistory", params: ["0x64", newest, []] }),
  });
  const body = (await res.json()) as { result?: { oldestBlock: string; baseFeePerGas: string[]; gasUsedRatio: number[] }; error?: { message: string } };
  const r = body.result;
  if (!r) throw new Error(body.error?.message ?? "no result");
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    newest: Number(r.oldestBlock) + r.gasUsedRatio.length,
    baseFeeGwei: avg(r.baseFeePerGas.map((x) => Number(BigInt(x)) / 1e9)),
    gasUsedRatio: avg(r.gasUsedRatio),
  };
}

async function ethereumFlows() {
  const now = await feeHistoryOrThrow("latest");
  const blocksPerDay = 7200;
  const [day, week] = await Promise.all([
    feeHistory(`0x${(now.newest - blocksPerDay).toString(16)}`),
    feeHistory(`0x${(now.newest - 7 * blocksPerDay).toString(16)}`),
  ]);
  return {
    network: "Ethereum mainnet",
    baseFeeGwei: { now: now.baseFeeGwei, dayAgo: day?.baseFeeGwei ?? "unavailable", weekAgo: week?.baseFeeGwei ?? "unavailable" },
    blockFullness: { now: now.gasUsedRatio, dayAgo: day?.gasUsedRatio ?? "unavailable", weekAgo: week?.gasUsedRatio ?? "unavailable" },
    source: "Ethereum mainnet eth_feeHistory, 100 blocks per sample",
  };
}
