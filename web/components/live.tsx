"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "@phosphor-icons/react";
import { api, isLive, type Agent } from "@/lib/api";
import { usd, ago } from "@/lib/content";
import { Acta, ActaSkeleton, ActionTag } from "./acta";

export function useAgents(owner?: string) {
  return useQuery({ queryKey: ["agents", owner ?? "all"], queryFn: () => api.agents(owner), refetchInterval: 30_000 });
}

/** The most recent committee cycle across every agent Moneta runs. */
export function LatestActa() {
  const { data, error } = useAgents();
  if (error) return <Offline />;
  if (!data) return <ActaSkeleton />;
  const latest = data.filter((a) => a.lastCycle).sort((a, b) => +new Date(b.lastCycle!.at) - +new Date(a.lastCycle!.at))[0];
  if (!latest) return <p className="panel p-6 text-ink-2">No cycles yet.</p>;
  return (
    <div>
      <p className="label mb-2 flex items-center justify-between">
        <span>
          Latest decision by{" "}
          <Link className="text-ink hover:text-verdigris" href={`/agents/${latest.name ?? latest.vault}`}>
            {latest.name ?? latest.label}
          </Link>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-[var(--verdigris)]" aria-hidden /> live
        </span>
      </p>
      <Acta cycle={latest.lastCycle!} network={latest.networkLabel} compact />
    </div>
  );
}

export function Offline() {
  return (
    <div className="panel p-6 text-[14px] text-ink-2">
      The Moneta server is not answering right now. Agents keep running on chain; this page shows them again when it is back.
    </div>
  );
}

export function AgentTable({ agents, empty }: { agents: Agent[] | undefined; empty?: React.ReactNode }) {
  if (!agents)
    return (
      <div className="panel divide-y divide-[var(--rule)]">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-6 p-5">
            <div className="skeleton h-4 w-40" />
            <div className="skeleton h-4 w-24" />
            <div className="skeleton ml-auto h-4 w-20" />
          </div>
        ))}
      </div>
    );
  if (!agents.length) return <>{empty}</>;
  return (
    <div className="panel overflow-hidden">
      <div className="hidden grid-cols-[1.4fr_1fr_0.9fr_1.3fr_0.8fr_24px] gap-4 border-b rule px-5 py-3 text-[12.5px] text-ink-3 md:grid">
        <span>Agent</span>
        <span>Profile</span>
        <span className="text-right">Portfolio</span>
        <span>Last decision</span>
        <span className="text-right">Budget left</span>
        <span />
      </div>
      <ul>
        {agents.map((a, i) => (
          <li key={`${a.network}:${a.vault}`} className="rise border-t rule first:border-t-0" style={{ ["--i" as string]: i }}>
            <Link
              href={`/agents/${a.name ?? a.vault}`}
              className="group grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-4 transition-colors hover:bg-[rgb(60_48_24/0.03)] md:grid-cols-[1.4fr_1fr_0.9fr_1.3fr_0.8fr_24px] md:items-center"
            >
              <span>
                <span className="block font-medium">{a.name ?? a.label}</span>
                <span className="label">{a.networkLabel}</span>
              </span>
              <span className="text-right capitalize text-ink-2 md:text-left">
                {a.profile ?? "unknown"}
                {a.team && <span className="label block normal-case">{a.team.advisors.length} advisors · {a.team.tier}</span>}
              </span>
              <span className="num md:text-right">{isLive(a.live) ? `${usd(a.live.totalUsd, 0)} USD` : "unavailable"}</span>
              <span className="text-right text-[14px] md:text-left">
                {a.lastCycle ? (
                  <>
                    <ActionTag action={a.lastCycle.action} amountUsd={a.lastCycle.amountUsd} />
                    <span className="label block">{ago(a.lastCycle.at)}</span>
                  </>
                ) : (
                  <span className="text-ink-3">not yet</span>
                )}
              </span>
              <span className="num hidden text-right text-ink-2 md:block">{isLive(a.live) ? `${usd(a.live.budget.usd)}` : "–"}</span>
              <ArrowRight size={16} className="hidden text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-ink md:block" aria-hidden />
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
