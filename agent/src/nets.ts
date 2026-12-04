// Both networks at once, for the server, the web API and the MCP tools. The cycle runtime (config.ts, chain.ts)
// stays single-network and single-vault; this module never depends on MONETA_NETWORK.
import { readFileSync } from "node:fs";
import path from "node:path";
import { createPublicClient, http, parseAbi, keccak256, encodeAbiParameters, pad, toHex, type Address, type Hex, type PublicClient } from "viem";
import { hederaTestnet, sepolia } from "viem/chains";
import { ROOT, env, type Network } from "./config.js";

export const NETWORKS: Network[] = ["sepolia", "hedera-testnet"];

export interface NetDeployment {
  chainId: number;
  poolManager: Address;
  identityRegistry: Address;
  hook: Address;
  vault: Address;
  agentId: number;
  agent: Address;
  treasury?: Address;
  mUSD: Address;
  asset?: Address;
  mHBAR?: Address;
  assetSymbol?: string;
  assetDecimals?: number;
  token0: Address;
  token1: Address;
  factory?: Address;
  factoryBlock?: number;
}

export const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function mint(address, uint256)",
]);
export const vaultRead = parseAbi([
  "function owner() view returns (address)",
  "function agent() view returns (address)",
  "function agentId() view returns (uint256)",
  "function budget() view returns (uint256)",
  "function budgetCap() view returns (uint256)",
  "function maxChargePerCycle() view returns (uint256)",
  "function totalCharged() view returns (uint256)",
  "function pendingCount() view returns (uint256)",
  "function pendingTrade(uint256 id) view returns (((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, bool zeroForOne, uint128 amountIn, uint128 minAmountOut, uint64 createdAt, uint8 status))",
  "function limits(address token) view returns (uint128 maxPerTrade, uint128 dailyCap, uint128 approvalAbove)",
  "function spentToday(address token) view returns (uint256)",
]);
export const factoryAbi = parseAbi([
  "struct Limits { uint128 maxPerTrade; uint128 dailyCap; uint128 approvalAbove; }",
  "struct Terms { Limits usdLimits; Limits assetLimits; uint16 maxImpactBps; uint256 budgetCap; uint256 maxChargePerCycle; }",
  "function createVault(Terms terms, uint256 capital, uint256 budget, string label, string agentURI, string config) returns (address vault, uint256 agentId)",
  "function creationFee() view returns (uint256)",
  "function vaultsOf(address owner) view returns (address[])",
  "event VaultCreated(address indexed owner, address indexed vault, uint256 indexed agentId, string label, uint256 capital, uint256 budget, string config)",
]);
const managerAbi = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const hookRead = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function quoteFee(PoolKey key, address trader) view returns (uint24)",
  "function isAgent(address) view returns (bool)",
  "function liquidityCounts(PoolKey key, address trader) view returns (bool)",
  "function poolConfig(bytes32 poolId) view returns (uint24 baseFee, uint24 identityDiscount, uint24 volumeDiscount, uint24 liquidityDiscount, uint24 minFee, uint16 defaultMaxImpactBps, uint32 minLiquidityAge, uint128 volumeThreshold, uint128 liquidityThreshold)",
  "function stats(bytes32 poolId, address agent) view returns (uint128 volume0, uint128 liquidity, uint64 liquiditySince, uint64 cooldownUntil)",
]);
const Q96 = 2n ** 96n;
const PENDING = 1; // MonetaVault.Status.Pending

export class Net {
  readonly d: NetDeployment;
  readonly client: PublicClient;
  readonly rpc: string;
  readonly asset: { address: Address; symbol: string; decimals: number };
  readonly usdIsToken0: boolean;
  readonly poolId: Hex;

  constructor(readonly name: Network) {
    this.d = JSON.parse(readFileSync(path.join(ROOT, "contracts/deployments", `${name}.json`), "utf8"));
    this.rpc = name === "sepolia" ? env("SEPOLIA_RPC") : env("HEDERA_TESTNET_RPC");
    this.client = createPublicClient({ chain: name === "sepolia" ? sepolia : hederaTestnet, transport: http(this.rpc) }) as PublicClient;
    this.asset = { address: (this.d.asset ?? this.d.mHBAR)!, symbol: this.d.assetSymbol ?? "HBAR", decimals: this.d.assetDecimals ?? 8 };
    this.usdIsToken0 = this.d.token0.toLowerCase() === this.d.mUSD.toLowerCase();
    this.poolId = keccak256(
      encodeAbiParameters(
        [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
        [this.d.token0, this.d.token1, 0x800000, 60, this.d.hook],
      ),
    );
  }

  get label() {
    return this.name === "sepolia" ? "Ethereum Sepolia" : "Hedera testnet";
  }
  tx(hash: string) {
    return this.name === "sepolia" ? `https://sepolia.etherscan.io/tx/${hash}` : `https://hashscan.io/testnet/transaction/${hash}`;
  }
  address(a: string) {
    return this.name === "sepolia" ? `https://sepolia.etherscan.io/address/${a}` : `https://hashscan.io/testnet/contract/${a}`;
  }

  async sqrtPrice(): Promise<bigint> {
    const base = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [this.poolId, pad(toHex(6), { size: 32 })])));
    const word = await this.client.readContract({ address: this.d.poolManager, abi: managerAbi, functionName: "extsload", args: [pad(toHex(base), { size: 32 })] });
    return BigInt(word) & ((1n << 160n) - 1n);
  }

  /** USD per unit of the asset at the pool price. */
  async poolPrice(): Promise<number> {
    const ratio = Number(await this.sqrtPrice()) / Number(Q96);
    const raw = ratio * ratio;
    return this.usdIsToken0 ? 1 / (raw * 10 ** (6 - this.asset.decimals)) : raw * 10 ** (this.asset.decimals - 6);
  }

  /** Live state of any vault, in USD at the pool price. Light enough for a dashboard request. */
  async vault(vault: Address) {
    const c = this.client;
    const read = <T>(functionName: string, args: unknown[] = []) => c.readContract({ address: vault, abi: vaultRead, functionName: functionName as never, args: args as never }) as Promise<T>;
    const [usdRaw, assetRaw, budget, budgetCap, maxCharge, charged, pending, owner, agentId, price] = await Promise.all([
      c.readContract({ address: this.d.mUSD, abi: erc20, functionName: "balanceOf", args: [vault] }),
      c.readContract({ address: this.asset.address, abi: erc20, functionName: "balanceOf", args: [vault] }),
      read<bigint>("budget"),
      read<bigint>("budgetCap"),
      read<bigint>("maxChargePerCycle"),
      read<bigint>("totalCharged"),
      read<bigint>("pendingCount"),
      read<Address>("owner"),
      read<bigint>("agentId"),
      this.poolPrice(),
    ]);
    const usd = (x: bigint) => Number(x) / 1e6;
    const asset = Number(assetRaw) / 10 ** this.asset.decimals;
    // Trades above the owner's approval threshold wait in the vault; the dashboard lists the open ones.
    const n = Number(pending);
    const all = n
      ? await c.multicall({ contracts: Array.from({ length: n }, (_, i) => ({ address: vault, abi: vaultRead, functionName: "pendingTrade", args: [BigInt(i)] }) as const), allowFailure: false })
      : [];
    const open = all
      .map((t, id) => ({ id, ...(t as { zeroForOne: boolean; amountIn: bigint; minAmountOut: bigint; createdAt: bigint; status: number }) }))
      .filter((t) => t.status === PENDING)
      .map((t) => {
        const usdIn = (t.zeroForOne === this.usdIsToken0);
        const amount = Number(t.amountIn) / (usdIn ? 1e6 : 10 ** this.asset.decimals);
        return { id: t.id, side: usdIn ? "buy" : "sell", amountIn: amount, amountUsd: usdIn ? amount : amount * price, createdAt: new Date(Number(t.createdAt) * 1000).toISOString() };
      });
    const capitalUsd = usd(usdRaw) - usd(budget);
    // Spent today against the vault's daily caps (one per token), and the LP fee the hook charges this vault.
    const key = { currency0: this.d.token0, currency1: this.d.token1, fee: 0x800000, tickSpacing: 60, hooks: this.d.hook };
    const [spentUsd, spentAsset, limUsd, limAsset, cfg, feeNow, isAgent, counts, stats] = await Promise.all([
      read<bigint>("spentToday", [this.d.mUSD]),
      read<bigint>("spentToday", [this.asset.address]),
      read<readonly [bigint, bigint, bigint]>("limits", [this.d.mUSD]),
      read<readonly [bigint, bigint, bigint]>("limits", [this.asset.address]),
      c.readContract({ address: this.d.hook, abi: hookRead, functionName: "poolConfig", args: [this.poolId] }),
      c.readContract({ address: this.d.hook, abi: hookRead, functionName: "quoteFee", args: [key, vault] }),
      c.readContract({ address: this.d.hook, abi: hookRead, functionName: "isAgent", args: [vault] }),
      c.readContract({ address: this.d.hook, abi: hookRead, functionName: "liquidityCounts", args: [key, vault] }),
      c.readContract({ address: this.d.hook, abi: hookRead, functionName: "stats", args: [this.poolId, vault] }),
    ]);
    const [baseFee, identityDiscount, volumeDiscount, liquidityDiscount, minFee, , , volumeThreshold] = cfg;
    const pct = (f: number) => f / 10_000; // hundredths of a bip to percent
    const assetUnits = (x: bigint) => Number(x) / 10 ** this.asset.decimals;
    return {
      network: this.name,
      vault,
      owner,
      agentId: Number(agentId),
      price,
      cashUsd: capitalUsd,
      asset,
      assetUsd: asset * price,
      totalUsd: capitalUsd + asset * price,
      budget: { usd: usd(budget), capUsd: usd(budgetCap), maxChargePerCycleUsd: usd(maxCharge), totalChargedUsd: usd(charged) },
      pendingTrades: open,
      today: {
        buysUsd: usd(spentUsd),
        buyCapUsd: usd(limUsd[1]),
        sellsUsd: assetUnits(spentAsset) * price,
        sellCapUsd: assetUnits(limAsset[1]) * price,
      },
      fee: {
        basePct: pct(baseFee),
        nowPct: pct(feeNow),
        minPct: pct(minFee),
        identity: { pct: pct(identityDiscount), applies: isAgent },
        volume: { pct: pct(volumeDiscount), applies: stats[0] >= volumeThreshold },
        liquidity: { pct: pct(liquidityDiscount), applies: counts },
      },
    };
  }
}

let nets: Record<Network, Net> | null = null;
export function net(name: Network): Net {
  nets ??= Object.fromEntries(NETWORKS.map((n) => [n, new Net(n)])) as Record<Network, Net>;
  return nets[name];
}
