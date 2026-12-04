// Everything the committee sees in one cycle, read from chain and the mirror node. Plain numbers in USD.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { zeroAddress } from "viem";
import { deployment as d, DECIMALS, STATE_DIR } from "./config.js";
import { publicClient, vaultAbi, hookAbi, poolKey, poolId, readSqrtPrice, readPoolLiquidity, maxTradeForImpactUsd, usdPerHbar, usdOfLiquidity, balances } from "./chain.js";
import { hbarUsdFromMirror, hbarHistory } from "./market.js";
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
  const poolPrice = usdPerHbar(sqrt);
  const poolLiquidity = await readPoolLiquidity();
  const depth = maxTradeForImpactUsd(poolLiquidity, sqrt, policy.maxImpactBps);
  const [mirror, history, bal, stats, feeAgent, feeAnon, limUsd, limHbar, spentUsdRaw, spentHbarRaw, pending] = await Promise.all([
    hbarUsdFromMirror(),
    hbarHistory(),
    balances(d.vault),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "stats", args: [poolId, d.vault] }),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "quoteFee", args: [poolKey, d.vault] }),
    publicClient.readContract({ address: d.hook, abi: hookAbi, functionName: "quoteFee", args: [poolKey, zeroAddress] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "limits", args: [d.mUSD] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "limits", args: [d.mHBAR] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "spentToday", args: [d.mUSD] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "spentToday", args: [d.mHBAR] }),
    publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "pendingCount" }),
  ]);
  const [, lpLiquidity] = stats;
  const lpUsd = usdOfLiquidity(lpLiquidity, sqrt);
  const hbarUsd = bal.hbar * poolPrice;
  const totalUsd = bal.usd + hbarUsd + lpUsd;

  let ledger = readLedger();
  if (!ledger) {
    ledger = { basisUsd: totalUsd, sweptUsd: 0, startedAt: new Date().toISOString() };
    writeLedger(ledger);
  }
  const profitUsd = totalUsd - ledger.basisUsd;

  const usdLim = (raw: bigint) => Number(raw) / 10 ** DECIMALS.mUSD;
  const hbarLim = (raw: bigint) => (Number(raw) / 10 ** DECIMALS.mHBAR) * poolPrice;

  return {
    at: new Date().toISOString(),
    profile: policy.profile,
    bands: { hbar: policy.hbarBand, lp: policy.lpBand },
    price: {
      poolUsdPerHbar: poolPrice,
      marketUsdPerHbar: mirror.usdPerHbar,
      deviationPct: ((poolPrice - mirror.usdPerHbar) / mirror.usdPerHbar) * 100,
      history: history.map((h) => ({ hoursAgo: h.hoursAgo, usdPerHbar: h.usdPerHbar })),
      source: mirror.source,
    },
    portfolio: {
      usd: bal.usd,
      hbar: bal.hbar,
      hbarUsd,
      lpUsd,
      totalUsd,
      shares: { usd: bal.usd / totalUsd, hbar: hbarUsd / totalUsd, lp: lpUsd / totalUsd },
    },
    raw: { usd: bal.usdRaw, hbar: bal.hbarRaw, lpLiquidity, sqrtPriceX96: sqrt },
    pnl: { basisUsd: ledger.basisUsd, profitUsd, sweptUsd: ledger.sweptUsd, sweepableUsd: Math.max(0, profitUsd - ledger.sweptUsd) },
    pool: { depthUsdPerSide: depth.sideUsd, maxTradeForImpactUsd: depth.maxUsd, maxImpactBps: policy.maxImpactBps },
    fees: { agentBps: feeAgent / 100, anonymousBps: feeAnon / 100 },
    limits: {
      maxTradeUsd: usdLim(limUsd[0]),
      dailyCapUsd: usdLim(limUsd[1]),
      approvalAboveUsd: usdLim(limUsd[2]),
      spentTodayUsd: usdLim(spentUsdRaw) + hbarLim(spentHbarRaw),
      hbarMaxTradeUsd: hbarLim(limHbar[0]),
    },
    pendingApprovals: Number(pending),
  };
}

/** What the LLMs get: the snapshot without bigint fields, rounded. */
export function forModel(s: Snapshot) {
  const { raw, ...rest } = s;
  return JSON.parse(JSON.stringify(rest, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v)));
}
