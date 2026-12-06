"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "@phosphor-icons/react";
import { api, isLive, type Agent } from "@/lib/api";
import { usd, ago, pct } from "@/lib/content";
import { Acta, ActaSkeleton } from "./acta";
import { Seal } from "./seal";

export function useAgents(owner?: string) {
  return useQuery({ queryKey: ["agents", owner ?? "all"], queryFn: () => api.agents(owner), refetchInterval: 30_000 });
}

/** The most recent committee cycle across every agent Moneta runs, as a full record. */
export function LatestActa() {
  const { data, error } = useAgents();
  if (error) return <Offline />;
  if (!data) return <ActaSkeleton />;
  const latest = data.filter((a) => a.lastCycle).sort((a, b) => +new Date(b.lastCycle!.at) - +new Date(a.lastCycle!.at))[0];
  if (!latest) return <p className="panel p-6 text-ink-2">No cycles yet.</p>;
  return <Acta cycle={latest.lastCycle!} network={latest.networkLabel} compact />;
}

export function Offline() {
  return (
    <div className="panel p-6 text-[14px] text-ink-2">
      The Moneta server is not answering right now. Agents keep running on chain; this page shows them again when it is back.
    </div>
  );
}

export function NetworkChip({ label }: { label: string }) {
  return <span className="text-[13px] text-ink-3">{label}</span>;
}

/** Share of the vault in the asset, against the profile's band. */
export function Allocation({ a, className = "" }: { a: Agent; className?: string }) {
  if (!isLive(a.live) || !a.policy) return null;
  const share = a.live.totalUsd > 0 ? a.live.assetUsd / a.live.totalUsd : 0;
  const [lo, hi] = a.policy.assetBand;
  const inside = share >= lo - 0.005 && share <= hi + 0.005;
  return (
    <span className={`relative block h-1.5 rounded-full bg-wash ${className}`} title={`${pct(share)} in ${a.asset}, target ${pct(lo)} to ${pct(hi)}`}>
      <span className="absolute inset-y-0 rounded-full bg-[color-mix(in_oklab,var(--verdigris)_22%,transparent)]" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
      <span
        className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--paper)] ${inside ? "bg-verdigris" : "bg-amber"}`}
        style={{ left: `${Math.min(100, share * 100)}%` }}
      />
    </span>
  );
}

/** The last decision in plain words: "Bought 130 USD of ETH", "Held". */
function lastDecision(a: Agent) {
  const c = a.lastCycle!;
  const amt = c.amountUsd > 0 ? ` ${usd(c.amountUsd, 0)} USD` : "";
  if (c.action === "buy") return { text: `Bought${amt} of ${a.asset}`, tone: "text-verdigris" };
  if (c.action === "sell") return { text: `Sold${amt} of ${a.asset}`, tone: "text-rust" };
  if (c.action === "add_liquidity") return { text: `Moved${amt} to the pool`, tone: "text-ink" };
  if (c.action === "remove_liquidity") return { text: `Pulled${amt} from the pool`, tone: "text-ink" };
  if (c.action === "start_dca") return { text: `Started buying in installments${amt ? ` of${amt}` : ""}`, tone: "text-verdigris" };
  if (c.action === "stop_dca") return { text: "Stopped its DCA plan", tone: "text-ink" };
  if (c.action === "set_stop") return { text: c.stop?.kind === "take_profit" ? "Set a take profit" : "Set a stop loss", tone: "text-ink" };
  if (c.action === "clear_stop") return { text: "Cleared a stop order", tone: "text-ink" };
  return { text: "Held", tone: "text-ink-2" };
}

/** Newest decision first; agents that never met their committee go last. */
const byLastCycle = (x: Agent, y: Agent) => (y.lastCycle ? +new Date(y.lastCycle.at) : 0) - (x.lastCycle ? +new Date(x.lastCycle.at) : 0);

export function AgentTable({ agents, empty }: { agents: Agent[] | undefined; empty?: React.ReactNode }) {
  if (!agents)
    return (
      <div className="panel divide-y divide-[var(--rule)]">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-5 p-5">
            <div className="skeleton size-10 rounded-full" />
            <div className="skeleton h-4 w-40" />
            <div className="skeleton ml-auto h-4 w-20" />
          </div>
        ))}
      </div>
    );
  if (!agents.length) return <>{empty}</>;
  return (
    <div className="panel overflow-hidden">
      <div className="hidden grid-cols-[1.6fr_1fr_1.1fr_1.2fr_0.7fr_20px] gap-5 border-b rule px-5 py-3 text-[12.5px] text-ink-3 lg:grid">
        <span>Agent</span>
        <span>Profile</span>
        <span>Portfolio and band</span>
        <span>Last decision</span>
        <span className="text-right">Budget left</span>
        <span />
      </div>
      <ul>
        {[...agents].sort(byLastCycle).map((a, i) => (
          <li key={`${a.network}:${a.vault}`} className="rise border-t rule first:border-t-0" style={{ ["--i" as string]: i }}>
            <Link
              href={`/agents/${a.name ?? a.vault}`}
              className="group grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 px-5 py-4 transition-colors hover:bg-wash lg:grid-cols-[1.6fr_1fr_1.1fr_1.2fr_0.7fr_20px] lg:items-center lg:gap-5"
            >
              <span className="flex min-w-0 items-center gap-3">
                <Seal seed={a.name ?? a.vault} size={40} className="transition-transform duration-300 group-hover:rotate-12" />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{a.name ?? a.label}</span>
                  <NetworkChip label={a.networkLabel} />
                </span>
              </span>
              <span className="text-right capitalize text-ink-2 lg:text-left">
                {a.profile ?? "unknown"}
                {a.team && (
                  <span className="label block normal-case">
                    {a.team.advisors.length} advisors · {a.team.tier === "pro" ? "Pro" : "Standard"}
                  </span>
                )}
              </span>
              <span className="col-span-2 lg:col-span-1">
                <span className="num flex justify-between text-[14px]">
                  {isLive(a.live) ? `${usd(a.live.totalUsd, 0)} USD` : "unavailable"}
                  {isLive(a.live) && a.live.totalUsd > 0 && <span className="text-ink-3">{pct(a.live.assetUsd / a.live.totalUsd)} {a.asset}</span>}
                </span>
                <Allocation a={a} className="mt-2" />
              </span>
              <span className="text-[14px]">
                {a.lastCycle ? (
                  <>
                    <span className={`font-medium ${lastDecision(a).tone}`}>{lastDecision(a).text}</span>
                    <span className="label block">{ago(a.lastCycle.at)}</span>
                  </>
                ) : (
                  <span className="text-ink-3">not yet</span>
                )}
              </span>
              <span className="num text-right text-ink-2">
                {isLive(a.live) ? usd(a.live.budget.usd) : "–"}
                {isLive(a.live) && <span className="label block lg:hidden">budget left</span>}
              </span>
              <ArrowRight size={16} className="hidden text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-ink lg:block" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AllAgents() {
  const { data, error } = useAgents();
  if (error) return <Offline />;
  return <AgentTable agents={data} />;
}

/** Real totals across every agent, for the strip under the hero. */
export function Figures() {
  const { data } = useAgents();
  const live = data?.filter((a) => isLive(a.live)) ?? [];
  const managed = live.reduce((s, a) => s + (isLive(a.live) ? a.live.totalUsd : 0), 0);
  const paid = live.reduce((s, a) => s + (isLive(a.live) ? a.live.budget.totalChargedUsd : 0), 0);
  const nets = new Set(data?.map((a) => a.network)).size;
  const items: [string, string | null][] = [
    ["Agents running", data ? String(data.length) : null],
    ["Test dollars under management", data ? usd(managed, 0) : null],
    ["Paid to advisors, per use", data ? `${usd(paid, 2)} USD` : null],
    ["Networks", data ? String(nets) : null],
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[18px] bg-[var(--rule)] shadow-[0_0_0_1px_var(--rule)] md:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="bg-paper px-5 py-5 md:px-6">
          <dt className="label">{k}</dt>
          <dd className="num mt-2 text-[clamp(1.5rem,2.4vw,2rem)] leading-none tracking-[-0.03em]">{v ?? <span className="skeleton inline-block h-7 w-20" />}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Each running agent's allocation band, straight from its vault. */
export function Bands() {
  const { data } = useAgents();
  const rows = (data?.filter((a) => a.policy) ?? []).sort(byLastCycle);
  if (!data)
    return (
      <div className="space-y-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton h-8 w-full" />
        ))}
      </div>
    );
  return (
    <ul className="space-y-4">
      {rows.slice(0, 4).map((a) => (
        <li key={`${a.network}:${a.vault}`} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-4 text-[13px]">
          <span className="min-w-0">
            <span className="block truncate font-medium">{a.name ?? a.label}</span>
            <span className="label">
              <span className="capitalize">{a.profile}</span> · {pct(a.policy!.assetBand[0])} to {pct(a.policy!.assetBand[1])} {a.asset}
            </span>
          </span>
          <Allocation a={a} />
        </li>
      ))}
    </ul>
  );
}

/** What the last committee actually cost. */
export function LastBill() {
  const { data } = useAgents();
  const latest = data?.filter((a) => a.lastCycle).sort((a, b) => +new Date(b.lastCycle!.at) - +new Date(a.lastCycle!.at))[0];
  const c = latest?.lastCycle;
  return (
    <div>
      <p className="num text-[clamp(2.4rem,4vw,3.2rem)] leading-none tracking-[-0.04em]">
        {c ? usd(c.chargeUsd, 4) : <span className="skeleton inline-block h-10 w-36" />}
        <span className="ml-1.5 text-[15px] text-ink-3">USD</span>
      </p>
      <p className="mt-2 text-[13px] text-ink-3">
        {c ? (
          <>
            {latest!.name ?? latest!.label}&apos;s last cycle, {c.opinions.length} advisors plus Director{c.risk ? " and Risk" : ""}
            {c.x402?.length ? `, each opinion bought over x402 in ${c.x402[0].unit}.` : "."}
            {(c.x402?.[0]?.url ?? c.paidTx) && (
              <>
                {" "}
                <a href={c.x402?.[0]?.url ?? c.paidTx!} target="_blank" rel="noreferrer" className="btn-line">
                  {c.x402?.length ? (c.x402[0].unit === "HBAR" ? "A payment on HashScan" : "A payment on Etherscan") : "Payment on chain"}
                </a>
              </>
            )}
          </>
        ) : (
          "Loading the last receipt"
        )}
      </p>
    </div>
  );
}
