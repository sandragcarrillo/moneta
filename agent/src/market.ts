// Live price of the network's volatile asset, plus a 7-day history. No API keys.
//   Hedera: HBAR/USD from the network's own exchange rate (mirror node, updates hourly).
//   Sepolia: ETH/USD from Chainlink's on-chain feed.
import { parseAbi } from "viem";
import { NETWORK } from "./config.js";
import { publicClient } from "./chain.js";

const HOURS_BACK = [1, 6, 24, 72, 168];
const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1/network/exchangerate";
const CHAINLINK_ETH_USD_SEPOLIA = "0x694AA1769357215DE4FAC081bf1f309aDC325306";
const feedAbi = parseAbi([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function getRoundData(uint80 roundId) view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);

export interface Quote {
  usdPerAsset: number;
  source: string;
}

async function mirrorRate(timestamp?: number): Promise<number> {
  const res = await fetch(timestamp ? `${MIRROR}?timestamp=lte:${timestamp}` : MIRROR);
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  const r = ((await res.json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } }).current_rate;
  return r.cent_equivalent / r.hbar_equivalent / 100;
}

type Round = readonly [bigint, bigint, bigint, bigint, bigint];
const round = (id: bigint) =>
  publicClient.readContract({ address: CHAINLINK_ETH_USD_SEPOLIA, abi: feedAbi, functionName: "getRoundData", args: [id] }) as Promise<Round>;
const latest = () =>
  publicClient.readContract({ address: CHAINLINK_ETH_USD_SEPOLIA, abi: feedAbi, functionName: "latestRoundData" }) as Promise<Round>;

/** Price at the last Chainlink round at or before `ts`, by binary search inside the current phase. */
async function chainlinkAt(ts: number, head: Round): Promise<number> {
  const phase = head[0] >> 64n;
  const headAgg = head[0] & ((1n << 64n) - 1n);
  let lo = headAgg > 1000n ? headAgg - 1000n : 1n;
  let hi = headAgg;
  if (Number((await round((phase << 64n) | lo))[3]) > ts) return Number((await round((phase << 64n) | lo))[1]) / 1e8;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    const r = await round((phase << 64n) | mid);
    if (Number(r[3]) <= ts) lo = mid;
    else hi = mid - 1n;
  }
  return Number((await round((phase << 64n) | lo))[1]) / 1e8;
}

export async function priceNow(): Promise<Quote> {
  if (NETWORK === "sepolia") {
    const head = await latest();
    return { usdPerAsset: Number(head[1]) / 1e8, source: "Chainlink ETH/USD on Sepolia" };
  }
  return { usdPerAsset: await mirrorRate(), source: "Hedera mirror node /network/exchangerate" };
}

export async function priceHistory(): Promise<{ hoursAgo: number; usdPerAsset: number }[]> {
  const now = Math.floor(Date.now() / 1000);
  if (NETWORK === "sepolia") {
    const head = await latest();
    const out = [];
    for (const h of HOURS_BACK) out.push({ hoursAgo: h, usdPerAsset: await chainlinkAt(now - h * 3600, head) });
    return out;
  }
  return Promise.all(HOURS_BACK.map(async (h) => ({ hoursAgo: h, usdPerAsset: await mirrorRate(now - h * 3600) })));
}

/** Market price at a past moment (unix seconds): the last Chainlink round or mirror-node rate at or before it. */
export async function priceAt(ts: number): Promise<number> {
  if (NETWORK === "sepolia") return chainlinkAt(ts, await latest());
  return mirrorRate(ts);
}
