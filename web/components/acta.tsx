"use client";
import { useState } from "react";
import { ArrowUpRight, CaretDown, Seal, SealWarning } from "@phosphor-icons/react";
import type { Cycle, Opinion } from "@/lib/api";
import { ADVISOR_NAME, ago, usd } from "@/lib/content";

const NAMES: Record<string, string> = {
  add_liquidity: "move to pool",
  remove_liquidity: "pull from pool",
  start_dca: "start DCA",
  stop_dca: "stop DCA",
  set_stop: "set stop",
  clear_stop: "clear stop",
};
const verb = (action: string) => NAMES[action] ?? action.replace(/_/g, " ");

export function ActionTag({ action, amountUsd, size = "sm" }: { action: string; amountUsd: number; size?: "sm" | "lg" }) {
  const tone = action === "buy" ? "text-verdigris" : action === "sell" ? "text-rust" : action === "hold" || action === "none" ? "text-ink-3" : "text-ink";
  const big = size === "lg";
  return (
    <span className={`${tone} whitespace-nowrap ${big ? "display text-[34px] md:text-[40px]" : "font-medium"}`}>
      {verb(action)}
      {amountUsd > 0 && <span className={big ? "" : "num"}> {usd(amountUsd, 0)} USD</span>}
    </span>
  );
}

function Confidence({ value }: { value: number }) {
  return (
    <span className="flex items-center gap-2" title={`Confidence ${Math.round(value * 100)}%`}>
      <span className="relative h-[3px] w-14 overflow-hidden rounded-full bg-[var(--rule)]">
        <span className="absolute inset-y-0 left-0 rounded-full bg-ink-2" style={{ width: `${Math.round(value * 100)}%` }} />
      </span>
      <span className="num text-[12px] text-ink-3">{value.toFixed(2)}</span>
    </span>
  );
}

function OpinionRow({ o, followed, i }: { o: Opinion; followed: boolean; i: number }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rise border-t rule py-3 first:border-t-0" style={{ ["--i" as string]: i }}>
      <button onClick={() => setOpen((x) => !x)} className="grid w-full grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-1 text-left" aria-expanded={open}>
        <span className="flex items-baseline gap-2">
          <span className="text-[14px] font-medium">{ADVISOR_NAME[o.role] ?? o.role}</span>
          {followed && <span className="rounded-full bg-verdigris-soft px-2 py-[1px] text-[11.5px] text-verdigris">followed</span>}
        </span>
        <span className="flex items-center gap-4 text-[14px]">
          <ActionTag action={o.action} amountUsd={o.amountUsd} />
          <Confidence value={o.confidence} />
        </span>
        <span className={`col-span-2 text-[13.5px] leading-relaxed text-ink-2 ${open ? "" : "line-clamp-2"}`}>{o.reasoning}</span>
      </button>
    </li>
  );
}

/** One committee cycle as a signed record: opinions, decision, risk review, cost and proofs. */
export function Acta({ cycle, network, compact = false }: { cycle: Cycle; network?: string; compact?: boolean }) {
  const [all, setAll] = useState(!compact);
  const executed = cycle.outcome === "executed";
  const opinions = all ? cycle.opinions : cycle.opinions.slice(0, 3);
  return (
    <article className="panel overflow-hidden">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b rule px-5 pb-4 pt-5 md:px-6">
        <div>
          <p className="label">
            {new Date(cycle.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} · {ago(cycle.at)}
            {network ? ` · ${network}` : ""}
          </p>
          <p className="mt-1">
            <ActionTag action={cycle.action} amountUsd={cycle.amountUsd} size="lg" />
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[12.5px] ${executed ? "bg-verdigris-soft text-verdigris" : cycle.outcome === "queued" ? "bg-amber-soft text-amber" : "bg-wash text-ink-2"}`}
        >
          {cycle.outcome === "queued" ? "waiting for your approval" : cycle.outcome}
        </span>
      </header>

      <div className="px-5 md:px-6">
        <ul>
          {opinions.map((o, i) => (
            <OpinionRow key={o.role} o={o} followed={cycle.followed.includes(o.role)} i={i} />
          ))}
        </ul>
        {compact && cycle.opinions.length > 3 && (
          <button onClick={() => setAll((x) => !x)} className="mb-3 flex items-center gap-1 text-[13px] text-ink-3 hover:text-ink">
            <CaretDown size={13} className={all ? "rotate-180" : ""} aria-hidden />
            {all ? "Fewer advisors" : `${cycle.opinions.length - 3} more advisors`}
          </button>
        )}
      </div>

      {cycle.reasoning && (
        <div className="mx-5 mb-4 border-l-2 border-[var(--verdigris)] pl-4 md:mx-6">
          <p className="label">Director</p>
          <p className="mt-1 text-[14.5px] leading-relaxed">{cycle.reasoning}</p>
        </div>
      )}

      {cycle.risk && (
        <div className="mx-5 mb-5 flex gap-3 md:mx-6">
          {cycle.risk.approve ? <Seal size={20} className="mt-0.5 shrink-0 text-verdigris" aria-hidden /> : <SealWarning size={20} className="mt-0.5 shrink-0 text-rust" aria-hidden />}
          <p className="text-[13.5px] leading-relaxed text-ink-2">
            <span className="font-medium text-ink">Risk {cycle.risk.approve ? "approves" : "vetoes"}.</span> {cycle.risk.reasoning}
          </p>
        </div>
      )}

      {cycle.x402?.length > 0 && (
        <div className="mx-5 mb-5 md:mx-6">
          <p className="label">Bought per opinion over x402, in {cycle.x402[0].unit === "HBAR" ? "HBAR on Hedera" : "mUSD on Sepolia"}</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {cycle.x402.map((p) => (
              <li key={p.seat}>
                <a href={p.url} target="_blank" rel="noreferrer" className="chip gap-1.5 hover:text-verdigris" title={`${usd(p.usd, 4)} USD`}>
                  <span className="capitalize">{p.seat}</span>
                  <span className="num text-ink-3">{p.amount < 0.001 ? p.amount.toFixed(6) : p.amount < 0.1 ? p.amount.toFixed(4) : p.amount.toFixed(2)} {p.unit}</span>
                  <ArrowUpRight size={11} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t rule bg-paper-2 px-5 py-3 text-[12.5px] text-ink-3 md:px-6">
        <span>
          Cost <span className="num text-ink-2">{usd(cycle.chargeUsd, 4)} USD</span>
        </span>
        {cycle.detail && <span className="text-ink-2">{cycle.detail}</span>}
        <span className="ml-auto flex flex-wrap gap-x-4 gap-y-1">
          {cycle.tx && <Proof href={cycle.tx}>Trade</Proof>}
          {cycle.paidTx && <Proof href={cycle.paidTx}>{cycle.x402?.length ? "Budget reimbursement" : "Payment"}</Proof>}
          {cycle.hcs && <Proof href={cycle.hcs}>Hedera log</Proof>}
          {cycle.ens && <Proof href={cycle.ens}>ENS record</Proof>}
        </span>
      </footer>
    </article>
  );
}

function Proof({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-ink-2 hover:text-verdigris">
      {children}
      <ArrowUpRight size={12} aria-hidden />
    </a>
  );
}

export function ActaSkeleton() {
  return (
    <div className="panel space-y-4 p-6" aria-busy>
      <div className="skeleton h-3 w-40" />
      <div className="skeleton h-9 w-56" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2 border-t rule pt-3">
          <div className="skeleton h-3.5 w-full" />
          <div className="skeleton h-3 w-4/5" />
        </div>
      ))}
    </div>
  );
}
