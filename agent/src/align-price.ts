// Keeper: moves the demo pool to the live HBAR/USD rate from Hedera's mirror node, like an arbitrageur would.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT, NETWORK, saveEnv } from "./config.js";
import { hbarUsdFromMirror } from "./market.js";
import { readSqrtPrice, usdPerHbar, usdIsToken0 } from "./chain.js";
import { DECIMALS } from "./config.js";

const live = await hbarUsdFromMirror();
// raw price = token1 raw per token0 raw
const raw = usdIsToken0
  ? (1 / live.usdPerHbar) * 10 ** (DECIMALS.mHBAR - DECIMALS.mUSD)
  : live.usdPerHbar * 10 ** (DECIMALS.mUSD - DECIMALS.mHBAR);
const target = BigInt(Math.floor(Math.sqrt(raw) * 2 ** 48)) * 2n ** 48n;

const before = usdPerHbar(await readSqrtPrice());
console.log(`pool ${before.toFixed(5)} USD/HBAR -> live ${live.usdPerHbar.toFixed(5)} (${live.source})`);

const rpcFlag = NETWORK === "sepolia" ? "sepolia" : "hedera_testnet";
const out = execFileSync(
  "forge",
  ["script", "script/AlignPrice.s.sol", "--rpc-url", rpcFlag, "--broadcast", "--slow", "--skip-simulation", "--gas-estimate-multiplier", "130"],
  {
    cwd: path.join(ROOT, "contracts"),
    env: { ...process.env, TARGET_SQRT_PRICE: target.toString(), MONETA_NETWORK: NETWORK },
    encoding: "utf8",
  },
);
const router = out.match(/swapRouter (0x[0-9a-fA-F]{40})/)?.[1];
if (router && !process.env.SWAP_ROUTER) saveEnv("SWAP_ROUTER", router);
console.log(`pool now ${usdPerHbar(await readSqrtPrice()).toFixed(5)} USD/HBAR`);
