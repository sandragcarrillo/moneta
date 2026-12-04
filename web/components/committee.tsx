"use client";
import Link from "next/link";
import { ArrowRight, Seal as SealIcon, SealWarning } from "@phosphor-icons/react";
import type { Agent, Cycle } from "@/lib/api";
import { ADVISOR_NAME, ago, usd } from "@/lib/content";
import { rosette } from "@/lib/guilloche";
import { Engraving } from "./seal";
import { Offline, useAgents } from "./live";

const tone = (action: string) =>
  action === "buy" ? "var(--verdigris)" : action === "sell" ? "var(--rust)" : action === "add_liquidity" || action === "remove_liquidity" ? "var(--bronze)" : "var(--ink-3)";
const verb = (action: string) => action.replace(/_/g, " ");

/** The latest committee across every agent, drawn as the table it sits at. */
export function LatestCommittee() {
  const { data, error } = useAgents();
  if (error) return <Offline />;
  const latest = data?.filter((a) => a.lastCycle).sort((a, b) => +new Date(b.lastCycle!.at) - +new Date(a.lastCycle!.at))[0];
  return (
    <div className="plate">
      <div className="plate-core relative overflow-hidden">{data ? latest ? <Table a={latest} c={latest.lastCycle!} /> : <p className="p-8 text-ink-2">No committee has met yet.</p> : <TableSkeleton />}</div>
    </div>
  );
}

function Table({ a, c }: { a: Agent; c: Cycle }) {
  const seed = a.name ?? a.vault;
  const die = rosette(seed, 100, 3, 70);
  const n = c.opinions.length;
  const R = 168;
  const seats = c.opinions.map((o, i) => {
    const ang = -Math.PI / 2 + (i / n) * Math.PI * 2;
    return { o, i, x: 260 + R * Math.cos(ang), y: 260 + R * Math.sin(ang), ang, followed: c.followed.includes(o.role) };
  });
  return (
    <>
      <header className="flex items-center justify-between gap-3 border-b rule px-5 py-3.5 text-[13px] md:px-6">
        <span className="flex min-w-0 items-center gap-2 text-ink-2">
          <span className="pulse size-2 shrink-0 rounded-full bg-verdigris" aria-hidden />
          <span className="truncate">
            Latest committee of{" "}
            <Link href={`/agents/${a.name ?? a.vault}`} className="font-medium text-ink hover:text-verdigris">
              {a.name ?? a.label}
            </Link>
          </span>
        </span>
        <span className="label shrink-0">
          {a.networkLabel} · {ago(c.at)}
        </span>
      </header>

      <div className="relative">
        <Engraving seed={seed} className="absolute left-1/2 top-1/2 w-[118%] -translate-x-1/2 -translate-y-1/2 opacity-35" />
        <svg viewBox="0 0 520 520" className="relative mx-auto block w-full max-w-[520px]" role="img" aria-label={`${n} advisors gave opinions; the Director chose ${verb(c.action)}`}>
          <circle cx="260" cy="260" r={R} fill="none" stroke="var(--rule-strong)" strokeDasharray="2 5" />
          {seats.map((s) => (
            <line
              key={`w${s.o.role}`}
              className="wire"
              style={{ ["--i" as string]: s.i }}
              x1={s.x}
              y1={s.y}
              x2={260 + 70 * Math.cos(s.ang)}
              y2={260 + 70 * Math.sin(s.ang)}
              stroke={s.followed ? "var(--verdigris)" : "var(--rule-strong)"}
              strokeWidth={s.followed ? 1.6 : 1}
              strokeDasharray={s.followed ? undefined : "3 4"}
            />
          ))}

          {/* The Director at the center: the agent's own die. */}
          <g>
            <circle cx="260" cy="260" r="70" fill="var(--seal-bg)" />
            <circle cx="260" cy="260" r="66" fill="none" stroke="var(--seal-rim)" strokeWidth="1.2" strokeDasharray="1.2 2" />
            <g transform="translate(205 205) scale(1.1)">
              {die.paths.map((d, i) => (
                <path key={i} d={d} fill="none" stroke="var(--seal-line)" strokeWidth="0.32" strokeOpacity={0.75} />
              ))}
            </g>
          </g>

          {seats.map((s) => {
            const right = Math.cos(s.ang) > 0.25;
            const left = Math.cos(s.ang) < -0.25;
            const below = Math.sin(s.ang) > 0.5;
            const lx = s.x + (right ? 40 : left ? -40 : 0);
            const ly = s.y + (below ? 54 : right || left ? -2 : -62);
            const anchor = right ? "start" : left ? "end" : "middle";
            const circ = 2 * Math.PI * 33;
            return (
              <g key={s.o.role} className="seat" style={{ ["--i" as string]: s.i }}>
                <circle cx={s.x} cy={s.y} r="27" fill="var(--paper)" stroke="var(--rule-strong)" />
                <circle
                  cx={s.x}
                  cy={s.y}
                  r="33"
                  fill="none"
                  stroke={tone(s.o.action)}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={`${circ * s.o.confidence} ${circ}`}
                  transform={`rotate(-90 ${s.x} ${s.y})`}
                />
                <text x={s.x} y={s.y + 5} textAnchor="middle" fontSize="15" fontWeight="600" fill={tone(s.o.action)} className="font-mono">
                  {Math.round(s.o.confidence * 100)}
                </text>
                <text x={lx} y={ly} textAnchor={anchor} fontSize="18" fontWeight="600" fill="var(--ink)">
                  {ADVISOR_NAME[s.o.role] ?? s.o.role}
                </text>
                <text x={lx} y={ly + 20} textAnchor={anchor} fontSize="15" fill={tone(s.o.action)}>
                  {verb(s.o.action)}
                  {s.o.amountUsd > 0 ? ` ${usd(s.o.amountUsd, 0)}` : ""}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <footer className="border-t rule px-5 py-5 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <p className="label">The Director decided</p>
            <p className="display mt-1 text-[34px] leading-none" style={{ color: tone(c.action) }}>
              {verb(c.action)}
              {c.amountUsd > 0 && <span className="num text-[26px] tracking-tight"> {usd(c.amountUsd, 0)} USD</span>}
            </p>
          </div>
          {c.risk && (
            <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
              {c.risk.approve ? <SealIcon size={17} weight="fill" className="text-verdigris" aria-hidden /> : <SealWarning size={17} weight="fill" className="text-rust" aria-hidden />}
              Risk {c.risk.approve ? "approved" : "vetoed"}
            </p>
          )}
        </div>
        {c.reasoning && <p className="mt-3 line-clamp-2 text-[14px] leading-relaxed text-ink-2">{c.reasoning}</p>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
          <span className="text-ink-3">
            Ring length is each advisor&apos;s confidence. Solid lines are the advice the Director followed.
          </span>
          <Link href={`/agents/${a.name ?? a.vault}`} className="inline-flex items-center gap-1 font-medium text-verdigris hover:underline">
            Full record <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
      </footer>
    </>
  );
}

function TableSkeleton() {
  return (
    <div aria-busy className="p-6">
      <div className="skeleton h-4 w-56" />
      <div className="mx-auto my-10 aspect-square w-[70%] rounded-full border border-dashed border-[var(--rule-strong)]" />
      <div className="skeleton h-8 w-40" />
      <div className="skeleton mt-3 h-3.5 w-full" />
    </div>
  );
}
