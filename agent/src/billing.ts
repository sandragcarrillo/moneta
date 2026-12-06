// Usage billing against the vault's operating budget.
//   Before a cycle: realized profit refills the budget first (up to the owner's cap); an empty budget skips the models.
//   During a cycle: the agent buys each opinion from its investment team over x402, in HBAR (x402.ts).
//   After a cycle: the vault reimburses the agent from the operating budget, committing to the receipt hash, which
//   lists every x402 settlement. When the team runs in process (no x402), the charge is model cost plus margin.
import { keccak256, toHex } from "viem";
import { DECIMALS, deployment as d } from "./config.js";
import { publicClient, vaultAbi, hashscanTx } from "./chain.js";
import { agentWallet } from "./execute.js";
import type { Snapshot } from "./snapshot.js";
import type { receipt } from "./pricing.js";
import type { Purchase } from "./x402.js";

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
  /** What the cycle cost the agent: its x402 purchases, or model cost plus margin when the team ran in process. */
  owedUsd: number;
  paidUsd: number;
  absorbedUsd: number;
  receiptHash: `0x${string}`;
  tx?: string;
  error?: string;
}

export async function payForCycle(s: Snapshot, bill: ReturnType<typeof receipt>, purchases: Purchase[] = []): Promise<Payment> {
  const x402 = purchases.map((p) => ({ seat: p.seat, network: p.network, payTo: p.payTo, amount: p.atomic, unit: p.unit, tx: p.tx }));
  const receiptHash = keccak256(toHex(JSON.stringify({ lines: bill.lines, x402 })));
  const owedUsd = purchases.length ? purchases.reduce((sum, p) => sum + p.usd, 0) : bill.chargeUsd;
  // The owner capped what one cycle may cost; anything above the cap or the budget the agent absorbs.
  const paidUsd = Math.min(owedUsd, s.budget.maxChargePerCycleUsd, s.budget.usd);
  const absorbedUsd = Math.max(0, owedUsd - paidUsd);
  if (paidUsd <= 0) return { owedUsd, paidUsd: 0, absorbedUsd, receiptHash };
  // Vaults from before x402 pay their budget to Moneta's treasury instead of reimbursing the agent: the agent
  // absorbs the cycle there rather than charge the owner twice.
  if (await isLegacyVault()) return { owedUsd, paidUsd: 0, absorbedUsd: owedUsd, receiptHash, error: "vault predates x402 reimbursement" };
  try {
    const agent = agentWallet();
    const amount = BigInt(Math.floor(paidUsd * 10 ** DECIMALS.mUSD));
    if (amount === 0n) return { owedUsd, paidUsd: 0, absorbedUsd: owedUsd, receiptHash };
    const { request } = await publicClient.simulateContract({
      account: agent.account,
      address: d.vault,
      abi: vaultAbi,
      functionName: "payCycle",
      args: [amount, receiptHash],
    });
    const hash = await agent.writeContract(request);
    await publicClient.waitForTransactionReceipt({ hash });
    return { owedUsd, paidUsd: Number(amount) / 10 ** DECIMALS.mUSD, absorbedUsd, receiptHash, tx: hashscanTx(hash) };
  } catch (e) {
    return { owedUsd, paidUsd: 0, absorbedUsd: owedUsd, receiptHash, error: ((e as { shortMessage?: string }).shortMessage ?? String(e)).slice(0, 200) };
  }
}

let legacy: boolean | null = null;
async function isLegacyVault(): Promise<boolean> {
  if (legacy === null) {
    legacy = await publicClient
      .readContract({ address: d.vault, abi: vaultAbi, functionName: "treasury" })
      .then(() => true)
      .catch(() => false);
  }
  return legacy;
}
