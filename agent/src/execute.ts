// Turns a guarded order into a vault call signed by the agent's key.
import { parseEventLogs, type Hex } from "viem";
import { DECIMALS, ASSET, deployment as d, env } from "./config.js";
import { publicClient, walletFor, vaultAbi, poolKey, usdIsToken0, liquidityForUsd, MIN_TICK, MAX_TICK, hashscanTx } from "./chain.js";
import type { Order } from "./guard.js";
import type { Policy } from "./profile.js";
import type { Snapshot } from "./snapshot.js";

export interface Execution {
  status: "executed" | "queued" | "failed";
  tx?: string;
  pendingId?: number;
  detail: string;
}

export function agentWallet() {
  return walletFor((process.env.AGENT_PRIVATE_KEY ?? env("PRIVATE_KEY")) as Hex);
}

export async function execute(order: Order, policy: Policy, s: Snapshot): Promise<Execution> {
  const agent = agentWallet();
  const price = s.price.poolUsdPerAsset;
  try {
    if (order.action === "add_liquidity") {
      const liquidity = liquidityForUsd(order.amountUsd, s.raw.sqrtPriceX96);
      const { request } = await publicClient.simulateContract({
        account: agent.account,
        address: d.vault,
        abi: vaultAbi,
        functionName: "modifyLiquidity",
        args: [poolKey, MIN_TICK, MAX_TICK, liquidity, `0x${"0".repeat(64)}`],
      });
      const hash = await agent.writeContract(request);
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== "success") return { status: "failed", tx: hashscanTx(hash), detail: "the transaction reverted" };
      return { status: "executed", tx: hashscanTx(hash), detail: `added ${order.amountUsd} USD to the pool as full-range liquidity` };
    }

    if (order.action === "remove_liquidity") {
      // Everything when the order covers (almost) the whole position, so no dust is left behind.
      const all = order.amountUsd >= s.portfolio.lpUsd * 0.99;
      const wanted = liquidityForUsd(order.amountUsd, s.raw.sqrtPriceX96);
      const liquidity = all || wanted > s.raw.lpLiquidity ? s.raw.lpLiquidity : wanted;
      const { request, result } = await publicClient.simulateContract({
        account: agent.account,
        address: d.vault,
        abi: vaultAbi,
        functionName: "modifyLiquidity",
        args: [poolKey, MIN_TICK, MAX_TICK, -liquidity, `0x${"0".repeat(64)}`],
      });
      const hash = await agent.writeContract(request);
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== "success") return { status: "failed", tx: hashscanTx(hash), detail: "the transaction reverted" };
      const [a0, a1] = result as readonly [bigint, bigint];
      const [usdRaw, assetRaw] = usdIsToken0 ? [a0, a1] : [a1, a0];
      const usdBack = Number(usdRaw) / 10 ** DECIMALS.mUSD;
      const assetBack = Number(assetRaw) / 10 ** DECIMALS.asset;
      return {
        status: "executed",
        tx: hashscanTx(hash),
        detail: `took ${all ? "all the" : `${order.amountUsd} USD of`} liquidity out of the pool: ${usdBack.toFixed(2)} USD and ${assetBack.toFixed(4)} ${ASSET.symbol} back in the vault`,
      };
    }

    const buying = order.action === "buy";
    const amountIn = buying
      ? BigInt(Math.floor(order.amountUsd * 10 ** DECIMALS.mUSD))
      : BigInt(Math.floor((order.amountUsd / price) * 10 ** DECIMALS.asset));
    const expectedOut = buying ? (order.amountUsd / price) * 10 ** DECIMALS.asset : order.amountUsd * 10 ** DECIMALS.mUSD;
    const haircut = 1 - s.fees.agentBps / 1e4 - policy.maxImpactBps / 1e4 - 0.002;
    const minAmountOut = BigInt(Math.floor(expectedOut * haircut));
    const zeroForOne = buying ? usdIsToken0 : !usdIsToken0;

    const { request } = await publicClient.simulateContract({
      account: agent.account,
      address: d.vault,
      abi: vaultAbi,
      functionName: "swap",
      args: [poolKey, zeroForOne, amountIn, minAmountOut],
    });
    const hash = await agent.writeContract(request);
    const r = await publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== "success") return { status: "failed", tx: hashscanTx(hash), detail: "the transaction reverted" };
    const logs = parseEventLogs({ abi: vaultAbi, logs: r.logs });
    const queued = logs.find((l) => l.eventName === "TradeQueued");
    if (queued) {
      const pendingId = Number((queued.args as { pendingId: bigint }).pendingId);
      return { status: "queued", tx: hashscanTx(hash), pendingId, detail: `above ${policy.approvalAboveUsd} USD, waiting for the owner's approval (#${pendingId})` };
    }
    const done = logs.find((l) => l.eventName === "TradeExecuted");
    const out = done ? Number((done.args as { amountOut: bigint }).amountOut) : 0;
    const outHuman = buying ? `${(out / 10 ** DECIMALS.asset).toFixed(4)} ${ASSET.symbol}` : `${(out / 10 ** DECIMALS.mUSD).toFixed(2)} USD`;
    return { status: "executed", tx: hashscanTx(hash), detail: `${buying ? "bought" : "sold"} ${order.amountUsd} USD of ${ASSET.symbol}, received ${outHuman}` };
  } catch (e) {
    const all = String((e as { cause?: unknown }).cause ?? "") + String(e);
    // MonetaHook.PriceImpactTooHigh(uint256,uint256), wrapped by PoolManager's WrappedError
    const impact = all.match(/1afa833a([0-9a-f]{64})([0-9a-f]{64})/);
    if (impact) {
      const [got, max] = [parseInt(impact[1], 16), parseInt(impact[2], 16)];
      return { status: "failed", detail: `MonetaHook blocked the trade: price impact ${got / 100}% over the ${max / 100}% max` };
    }
    const msg = (e as { shortMessage?: string }).shortMessage ?? String(e);
    return { status: "failed", detail: msg.slice(0, 300) };
  }
}
