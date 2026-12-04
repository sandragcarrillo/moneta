"use client";
import { getConnection, switchChain, writeContract, waitForTransactionReceipt, readContract } from "wagmi/actions";
import type { Abi, TransactionReceipt } from "viem";
import { wagmiConfig } from "./chain";

/** Switches the wallet to the chain if needed, sends the call and waits for it. Throws with a short message. */
export async function send(chainId: number, req: { address: `0x${string}`; abi: Abi; functionName: string; args?: readonly unknown[] }): Promise<TransactionReceipt> {
  if (getConnection(wagmiConfig).chainId !== chainId) await switchChain(wagmiConfig, { chainId: chainId as never });
  const hash = await writeContract(wagmiConfig, { ...(req as object), chainId } as never);
  const receipt = await waitForTransactionReceipt(wagmiConfig, { hash, chainId: chainId as never });
  if (receipt.status !== "success") throw new Error("The transaction reverted.");
  return receipt;
}

export function read<T>(chainId: number, req: { address: `0x${string}`; abi: Abi; functionName: string; args?: readonly unknown[] }): Promise<T> {
  return readContract(wagmiConfig, { ...(req as object), chainId } as never) as Promise<T>;
}

/** Wallet errors are long; keep the line a person can act on. */
export function reason(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; name?: string };
  if (err?.name === "UserRejectedRequestError" || /rejected|denied/i.test(err?.message ?? "")) return "You declined the request in your wallet.";
  return (err?.shortMessage ?? err?.message ?? String(e)).split("\n")[0].slice(0, 200);
}
