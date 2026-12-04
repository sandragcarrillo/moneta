// Keeper: moves the demo pool to the live market rate (Hedera mirror node or Chainlink), like an arbitrageur would.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT, NETWORK, saveEnv } from "./config.js";
import { priceNow } from "./market.js";
import { readSqrtPrice, usdPerAsset, usdIsToken0 } from "./chain.js";
import { DECIMALS, ASSET } from "./config.js";

const live = await priceNow();
// raw price = token1 raw per token0 raw
const raw = usdIsToken0
  ? (1 / live.usdPerAsset) * 10 ** (DECIMALS.asset - DECIMALS.mUSD)
  : live.usdPerAsset * 10 ** (DECIMALS.mUSD - DECIMALS.asset);
const target = BigInt(Math.floor(Math.sqrt(raw) * 2 ** 48)) * 2n ** 48n;

const before = usdPerAsset(await readSqrtPrice());
console.log(`pool ${before.toFixed(5)} USD/${ASSET.symbol} -> live ${live.usdPerAsset.toFixed(5)} (${live.source})`);

const rpcFlag = NETWORK === "sepolia" ? "sepolia" : "hedera_testnet";
const routerKey = `SWAP_ROUTER_${NETWORK.replace("-", "_").toUpperCase()}`;
const childEnv: NodeJS.ProcessEnv = { ...process.env, TARGET_SQRT_PRICE: target.toString(), MONETA_NETWORK: NETWORK };
delete childEnv.SWAP_ROUTER;
if (process.env[routerKey]) childEnv.SWAP_ROUTER = process.env[routerKey];
const out = execFileSync(
  "forge",
  ["script", "script/AlignPrice.s.sol", "--rpc-url", rpcFlag, "--broadcast", "--slow", "--skip-simulation", "--gas-estimate-multiplier", "130"],
  {
    cwd: path.join(ROOT, "contracts"),
    env: childEnv,
    encoding: "utf8",
  },
);
const router = out.match(/swapRouter (0x[0-9a-fA-F]{40})/)?.[1];
if (router && !process.env[routerKey]) saveEnv(routerKey, router);
console.log(`pool now ${usdPerAsset(await readSqrtPrice()).toFixed(5)} USD/${ASSET.symbol}`);
