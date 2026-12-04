// Usage billing against the vault's operating budget.
//   Before a cycle: realized profit refills the budget first (up to the owner's cap); an empty budget skips the models.
//   After a cycle: the agent pays Moneta's treasury what the models cost plus margin, committing to the receipt hash.
import { keccak256, toHex } from "viem";
import { DECIMALS, deployment as d } from "./config.js";
import { publicClient, vaultAbi, hashscanTx } from "./chain.js";
import { agentWallet } from "./execute.js";
import type { Snapshot } from "./snapshot.js";
import type { receipt } from "./pricing.js";

const toRaw = (usd: number) => BigInt(Math.ceil(usd * 10 ** DECIMALS.mUSD));

/** Smallest budget that still pays for a cycle; below it the agent does not call the models. */
export const MIN_BUDGET_USD = 0.05;

/** Profit tops the budget up only when it runs low, and only back to half the cap: price noise is not income. */
export const REFILL_BELOW_SHARE = 0.2;
export const REFILL_TO_SHARE = 0.5;

export async function refillFromProfit(s: Snapshot): Promise<{ usd: number; tx: string } | null> {
  if (s.budget.usd >= s.budget.capUsd * REFILL_BELOW_SHARE) return null;
  const room = s.budget.capUsd * REFILL_TO_SHARE - s.budget.usd;
  const usd = Math.floor(Math.min(s.pnl.sweepableUsd, room, s.portfolio.usd) * 100) / 100;
  if (usd < 0.01) return null;
  const agent = agentWallet();
  const { request } = await publicClient.simulateContract({
    account: agent.account,
    address: d.vault,
    abi: vaultAbi,
    functionName: "refillBudget",
    args: [toRaw(usd)],
  });
  const hash = await agent.writeContract(request);
  await publicClient.waitForTransactionReceipt({ hash });
  return { usd, tx: hashscanTx(hash) };
}

export interface Payment {
  paidUsd: number;
  absorbedUsd: number;
  receiptHash: `0x${string}`;
  tx?: string;
  error?: string;
}

export async function payForCycle(s: Snapshot, bill: ReturnType<typeof receipt>): Promise<Payment> {
  const receiptHash = keccak256(toHex(JSON.stringify(bill.lines)));
  // The owner capped what one cycle may cost; anything above the cap or the budget is absorbed by Moneta.
  const paidUsd = Math.min(bill.chargeUsd, s.budget.maxChargePerCycleUsd, s.budget.usd);
  const absorbedUsd = Math.max(0, bill.chargeUsd - paidUsd);
  if (paidUsd <= 0) return { paidUsd: 0, absorbedUsd, receiptHash };
  try {
    const agent = agentWallet();
    const amount = BigInt(Math.floor(paidUsd * 10 ** DECIMALS.mUSD));
    const { request } = await publicClient.simulateContract({
      account: agent.account,
      address: d.vault,
      abi: vaultAbi,
      functionName: "payCycle",
      args: [amount, receiptHash],
    });
    const hash = await agent.writeContract(request);
    await publicClient.waitForTransactionReceipt({ hash });
    return { paidUsd: Number(amount) / 10 ** DECIMALS.mUSD, absorbedUsd, receiptHash, tx: hashscanTx(hash) };
  } catch (e) {
    return { paidUsd: 0, absorbedUsd: bill.chargeUsd, receiptHash, error: ((e as { shortMessage?: string }).shortMessage ?? String(e)).slice(0, 200) };
  }
}
