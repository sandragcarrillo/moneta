"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useConnect, useConnection, useConnectors, useDisconnect } from "wagmi";
import { short } from "@/lib/content";

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 64 64">
      <rect width="64" height="64" rx="15" fill="#16181C" />
      <line x1="13" y1="15" x2="51" y2="15" stroke="#B6F25A" strokeWidth="4.5" strokeLinecap="round" />
      <polyline points="17,49 17,25 32,38 47,25 47,49" fill="none" stroke="#F2F2EE" strokeWidth="7" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** "Setting up" while creating, "Agent live" on an agent's page. */
export function StatusPill() {
  const path = usePathname();
  const live = path.startsWith("/agents/");
  const text = path.startsWith("/create") ? "Setting up" : live ? "Agent live" : "Agents";
  return (
    <span className={`hidden items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] font-semibold sm:inline-flex ${live ? "border-mx-lime text-mx-lime" : "border-mx-edge text-mx-soft"}`}>
      <span aria-hidden className={`size-2 rounded-full ${live ? "mx-pulse bg-mx-lime" : "bg-[#6B7178]"}`} />
      {text}
    </span>
  );
}

export function AppNav() {
  const path = usePathname();
  const item = (href: string, label: string) => {
    const on = href === "/agents" ? path.startsWith("/agents") : path.startsWith(href);
    return (
      <Link href={href} aria-current={on ? "page" : undefined} className={`rounded-full px-2 py-2 text-[14px] font-medium transition-colors sm:px-3.5 ${on ? "text-mx-text" : "text-mx-muted hover:text-mx-text"}`}>
        {label}
      </Link>
    );
  };
  return (
    <nav className="flex items-center gap-1">
      {item("/agents", "Agents")}
      {item("/create", "Create")}
      <MxConnect className="mx-sm ml-1" />
    </nav>
  );
}

export function MxConnect({ className = "" }: { className?: string }) {
  const { address, isConnected } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  if (isConnected && address)
    return (
      <button onClick={() => disconnect.mutate()} className={`mx-btn mx-ghost mx-mono text-[13px] ${className}`} title="Disconnect">
        <span className="size-2 rounded-full bg-mx-lime" aria-hidden />
        {short(address)}
      </button>
    );
  const wallet = connectors[0];
  return (
    <button onClick={() => wallet && connect.mutate({ connector: wallet })} disabled={!wallet || connect.isPending} className={`mx-btn ${className}`}>
      {connect.isPending ? (
        "Connecting"
      ) : wallet ? (
        <>
          Connect<span className="hidden sm:inline"> wallet</span>
        </>
      ) : (
        "No wallet found"
      )}
    </button>
  );
}
