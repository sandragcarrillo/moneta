import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  encodeAbiParameters,
  keccak256,
  pad,
  toHex,
  type Hex,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet, sepolia } from "viem/chains";
import { deployment as d, NETWORK, DECIMALS, POOL, ASSET, env } from "./config.js";

const chain = NETWORK === "sepolia" ? sepolia : hederaTestnet;
const rpc = NETWORK === "sepolia" ? env("SEPOLIA_RPC") : env("HEDERA_TESTNET_RPC");

export const publicClient = createPublicClient({ chain, transport: http(rpc) });

export function walletFor(privateKey: Hex) {
  return createWalletClient({ chain, transport: http(rpc), account: privateKeyToAccount(privateKey) });
}

export const vaultAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct Limits { uint128 maxPerTrade; uint128 dailyCap; uint128 approvalAbove; }",
  "struct PendingTrade { PoolKey key; bool zeroForOne; uint128 amountIn; uint128 minAmountOut; uint64 createdAt; uint8 status; }",
  "function owner() view returns (address)",
  "function agent() view returns (address)",
  "function agentId() view returns (uint256)",
  "function limits(address) view returns (uint128 maxPerTrade, uint128 dailyCap, uint128 approvalAbove)",
  "function spentToday(address) view returns (uint256)",
  "function pendingCount() view returns (uint256)",
  "function pendingTrade(uint256) view returns (PendingTrade)",
  "function swap(PoolKey key, bool zeroForOne, uint128 amountIn, uint128 minAmountOut) returns (uint256 amountOut, uint256 pendingId)",
  "function modifyLiquidity(PoolKey key, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt) returns (int128, int128)",
  "function setAgent(address)",
  "function setLimits(address token, Limits l)",
  "function setMaxImpactBps(uint16)",
  "function budget() view returns (uint256)",
  "function budgetCap() view returns (uint256)",
  "function maxChargePerCycle() view returns (uint256)",
  "function totalCharged() view returns (uint256)",
  "function treasury() view returns (address)",
  "function payCycle(uint256 amount, bytes32 receiptHash)",
  "function refillBudget(uint256 amount)",
  "function allocateBudget(uint256 amount)",
  "function releaseBudget(uint256 amount)",
  "function setBudgetTerms(uint256 budgetCap, uint256 maxChargePerCycle)",
  "event CyclePaid(uint256 amount, bytes32 indexed receiptHash, uint256 budget)",
  "event BudgetRefilled(uint256 amount, uint256 budget)",
  "function approveTrade(uint256) returns (uint256)",
  "function rejectTrade(uint256)",
  "event TradeExecuted(bytes32 indexed poolId, bool zeroForOne, uint256 amountIn, uint256 amountOut)",
  "event TradeQueued(uint256 indexed pendingId, bytes32 indexed poolId, bool zeroForOne, uint256 amountIn)",
]);

export const hookAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function quoteFee(PoolKey key, address trader) view returns (uint24)",
  "function isAgent(address) view returns (bool)",
  "function liquidityCounts(PoolKey key, address trader) view returns (bool)",
  "function poolConfig(bytes32 poolId) view returns (uint24 baseFee, uint24 identityDiscount, uint24 volumeDiscount, uint24 liquidityDiscount, uint24 minFee, uint16 defaultMaxImpactBps, uint32 minLiquidityAge, uint128 volumeThreshold, uint128 liquidityThreshold)",
  "function stats(bytes32 poolId, address agent) view returns (uint128 volume0, uint128 liquidity, uint64 liquiditySince, uint64 cooldownUntil)",
]);

const erc20Abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const managerAbi = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

export const poolKey = {
  currency0: d.token0,
  currency1: d.token1,
  fee: POOL.fee,
  tickSpacing: POOL.tickSpacing,
  hooks: d.hook,
} as const;

export const poolId: Hex = keccak256(
  encodeAbiParameters(
    [
      { type: "address" },
      { type: "address" },
      { type: "uint24" },
      { type: "int24" },
      { type: "address" },
    ],
    [poolKey.currency0, poolKey.currency1, poolKey.fee, poolKey.tickSpacing, poolKey.hooks],
  ),
);

export const usdIsToken0 = d.token0.toLowerCase() === d.mUSD.toLowerCase();
const Q96 = 2n ** 96n;

/** sqrtPriceX96 of the Moneta pool, read straight from PoolManager storage (pools[poolId].slot0). */
const POOL_STATE_SLOT = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [poolId, pad(toHex(6), { size: 32 })])));
async function poolWord(offset: bigint) {
  const slot = pad(toHex(POOL_STATE_SLOT + offset), { size: 32 });
  return BigInt(await publicClient.readContract({ address: d.poolManager, abi: managerAbi, functionName: "extsload", args: [slot] }));
}

export async function readSqrtPrice(): Promise<bigint> {
  return (await poolWord(0n)) & ((1n << 160n) - 1n);
}

/** Global fee growth per unit of liquidity (Pool.State offsets 1 and 2), Q128. */
export async function readFeeGrowth(): Promise<[bigint, bigint]> {
  return Promise.all([poolWord(1n), poolWord(2n)]);
}

/** Active liquidity of the pool (Pool.State.liquidity, offset 3). */
export async function readPoolLiquidity(): Promise<bigint> {
  return (await poolWord(3n)) & ((1n << 128n) - 1n);
}

/** Largest trade (USD) whose price impact stays under maxImpactBps, with 10% margin. Impact is measured on price. */
export function maxTradeForImpactUsd(poolLiquidity: bigint, sqrtPriceX96: bigint, maxImpactBps: number) {
  const sideUsd = usdOfLiquidity(poolLiquidity, sqrtPriceX96) / 2;
  const k = Math.sqrt(1 + maxImpactBps / 1e4) - 1;
  return { sideUsd, maxUsd: k * sideUsd * 0.9 };
}

/** USD per unit of the network's volatile asset (HBAR or ETH) implied by the pool price. */
export function usdPerAsset(sqrtPriceX96: bigint): number {
  const ratio = Number(sqrtPriceX96) / Number(Q96);
  const raw = ratio * ratio; // token1 raw per token0 raw
  return usdIsToken0
    ? 1 / (raw * 10 ** (DECIMALS.mUSD - DECIMALS.asset))
    : raw * 10 ** (DECIMALS.asset - DECIMALS.mUSD);
}

/** Full-range liquidity for `usd` dollars of value split 50/50 at the current price. */
export function liquidityForUsd(usd: number, sqrtPriceX96: bigint): bigint {
  const halfUsdRaw = BigInt(Math.floor((usd / 2) * 10 ** DECIMALS.mUSD));
  // token0 side: L = x * sqrtP ; token1 side: L = y / sqrtP. Both give the same L at a 50/50 split.
  const l = usdIsToken0 ? (halfUsdRaw * sqrtPriceX96) / Q96 : (halfUsdRaw * Q96) / sqrtPriceX96;
  return (l * 97n) / 100n; // headroom for rounding
}

/** USD value of `liquidity` held full-range at the current price (2 * the token0-side value). */
export function usdOfLiquidity(liquidity: bigint, sqrtPriceX96: bigint): number {
  const usdRaw = usdIsToken0 ? (2n * liquidity * Q96) / sqrtPriceX96 : (2n * liquidity * sqrtPriceX96) / Q96;
  return Number(usdRaw) / 10 ** DECIMALS.mUSD;
}

export async function balances(holder: Address) {
  const [usd, asset] = await Promise.all([
    publicClient.readContract({ address: d.mUSD, abi: erc20Abi, functionName: "balanceOf", args: [holder] }),
    publicClient.readContract({ address: ASSET.address, abi: erc20Abi, functionName: "balanceOf", args: [holder] }),
  ]);
  return {
    usdRaw: usd,
    assetRaw: asset,
    usd: Number(usd) / 10 ** DECIMALS.mUSD,
    asset: Number(asset) / 10 ** DECIMALS.asset,
  };
}

export const MIN_TICK = -887220; // TickMath.minUsableTick(60)
export const MAX_TICK = 887220;

export function hashscanTx(hash: string) {
  return NETWORK === "sepolia"
    ? `https://sepolia.etherscan.io/tx/${hash}`
    : `https://hashscan.io/testnet/transaction/${hash}`;
}
