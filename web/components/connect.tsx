"use client";
import { useConnection, useConnect, useConnectors, useDisconnect } from "wagmi";
import { Wallet } from "@phosphor-icons/react";
import { short } from "@/lib/content";

export function ConnectButton({ className = "" }: { className?: string }) {
  const { address, isConnected } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  if (isConnected && address)
    return (
      <button onClick={() => disconnect.mutate()} className={`btn-ghost font-mono text-[13px] ${className}`} title="Disconnect">
        <span className="size-1.5 rounded-full bg-[var(--verdigris)]" aria-hidden />
        {short(address)}
      </button>
    );
  const wallet = connectors[0];
  return (
    <button onClick={() => wallet && connect.mutate({ connector: wallet })} disabled={!wallet || connect.isPending} className={`btn-ink ${className}`}>
      <Wallet size={16} weight="regular" aria-hidden />
      {connect.isPending ? "Connecting" : wallet ? "Connect wallet" : "No wallet found"}
    </button>
  );
}
