"use client";
import Link from "next/link";
import { useConnection } from "wagmi";
import { ArrowRight } from "@phosphor-icons/react";
import { isLive, type Agent } from "@/lib/api";
import { ago } from "@/lib/content";
import { useAgents } from "../live";
import { ADV, avatarStyle, band, cap, money, pctOf, pillClass, teamOf } from "./data";
import { cycleSummary } from "./agent-live";

export function AgentsIndex() {
  const { address } = useConnection();
  const all = useAgents();
  const mine = useAgents(address);
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[34px] font-medium leading-tight tracking-[-0.02em]">Agents</h1>
          <p className="mt-2 text-[15px] text-mx-muted">Every investor agent Moneta runs, with its vault, its team and its last decision.</p>
        </div>
        <Link href="/create" className="mx-btn">
          Create an agent
        </Link>
      </div>
      {address && (
        <section className="flex flex-col gap-3">
          <h2 className="text-[20px] font-bold">Yours</h2>
          {mine.data && mine.data.length === 0 ? (
            <div className="mx-card flex flex-wrap items-center justify-between gap-4">
              <p className="text-[15px] text-mx-soft">This wallet owns no agent yet.</p>
              <Link href="/create" className="mx-btn mx-ghost">
                Create your first
              </Link>
            </div>
          ) : (
            <Grid agents={mine.data} />
          )}
        </section>
      )}
      <section className="flex flex-col gap-3">
        <h2 className="text-[20px] font-bold">Every agent Moneta runs</h2>
        {all.error ? <p className="mx-card text-[14px] text-mx-soft">The Moneta server is not answering right now. Agents keep running on chain.</p> : <Grid agents={all.data} />}
      </section>
    </div>
  );
}

function Grid({ agents }: { agents: Agent[] | undefined }) {
  return (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
      {agents
        ? agents.map((a) => <AgentCard key={`${a.network}:${a.vault}`} a={a} />)
        : [0, 1, 2].map((i) => (
            <div key={i} className="mx-card flex flex-col gap-3">
              <div className="mx-skel h-5 w-40" />
              <div className="mx-skel h-16 w-full" />
              <div className="mx-skel h-4 w-32" />
            </div>
          ))}
    </div>
  );
}

function AgentCard({ a }: { a: Agent }) {
  const v = isLive(a.live) ? a.live : null;
  const share = v && v.totalUsd > 0 ? v.assetUsd / v.totalUsd : 0;
  const team = a.team ? (teamOf(a.team.advisors)?.name ?? "Custom team") : null;
  const last = a.lastCycle ? cycleSummary(a.lastCycle, a.asset) : null;
  return (
    <Link href={`/agents/${a.name ?? a.vault}`} className="mx-card group flex flex-col gap-3.5 transition-colors hover:border-mx-edge">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="mx-head truncate text-[18px] font-bold">{a.name ?? a.label}</p>
          <p className="mt-0.5 text-[13px] text-mx-muted">
            {a.networkLabel} · {a.profile ? cap(a.profile) : "Unknown profile"}
          </p>
        </div>
        <ArrowRight size={16} className="mt-1 shrink-0 text-mx-muted transition-transform group-hover:translate-x-0.5 group-hover:text-mx-lime" aria-hidden />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <div className="mx-well !p-3">
          <p className="mx-lbl">Capital</p>
          <p className="mx-num mt-1 text-[18px]">{v ? `${money(v.totalUsd)} mUSD` : "—"}</p>
        </div>
        <div className="mx-well !p-3">
          <p className="mx-lbl">In {a.asset}</p>
          <p className="mx-num mt-1 text-[18px]">
            {v ? pctOf(share) : "—"}
            {a.policy && <span className="font-ui text-[12px] font-medium text-mx-muted"> of {band(a.policy.assetBand)}</span>}
          </p>
        </div>
      </div>
      {a.team && (
        <div className="flex items-center gap-3">
          <span className="flex">
            {a.team.advisors.map((m, i) => (
              <span key={m} title={ADV[m]?.name} className={`inline-flex items-center justify-center rounded-full border-2 border-mx-card font-bold ${i ? "-ml-[9px]" : ""}`} style={avatarStyle(m, 28)}>
                {(ADV[m]?.name ?? m).slice(0, 2)}
              </span>
            ))}
          </span>
          <span className="text-[13px] text-mx-soft">{team}</span>
        </div>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-mx-line pt-3">
        {last ? (
          <>
            <span className="min-w-0 truncate text-[13px]">
              {last.what} <span className="text-mx-muted">· {ago(a.lastCycle!.at)}</span>
            </span>
            <span className={pillClass(last.tone)}>{last.pill}</span>
          </>
        ) : (
          <span className="text-[13px] text-mx-muted">No cycle yet</span>
        )}
      </div>
    </Link>
  );
}
