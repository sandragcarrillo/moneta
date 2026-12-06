"use client";
import Link from "next/link";
import { useId, type CSSProperties } from "react";
import { useQueries } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { ArrowRight } from "@phosphor-icons/react";
import { api, isLive, type AdvisorRole, type Agent, type Cycle } from "@/lib/api";
import { ago } from "@/lib/content";
import { useAgents } from "../live";
import { Seal } from "../seal";
import { ADV, cap, money, teamOf } from "./data";
import { Avatar } from "./setup";
import { cycleSummary } from "./agent-live";

/** Seals in the app's palette: lime lines on a dark die, like the landing. */
const SEAL_VARS = {
  "--seal-bg": "#14170f",
  "--seal-rim": "rgb(182 242 90 / 0.4)",
  "--seal-line": "#b6f25a",
} as CSSProperties;

/** How many past cycles feed each sparkline. Cycle 1 inside the window means the change is since the start. */
const WINDOW = 60;

const keyOf = (a: Agent) => `${a.network}:${a.vault}`;
const hrefOf = (a: Agent) => `/agents/${a.name ?? a.vault}`;
const nameOf = (a: Agent) => a.name ?? a.label;
const dollars = (x: number) => `$${money(x, x >= 1000 ? 0 : 2)}`;

interface Track {
  /** Portfolio value per cycle, oldest first, ending with the vault's value now. */
  points: number[];
  change: number | null;
  fromStart: boolean;
  cycles: number;
  ready: boolean;
}

/** Per-cycle portfolio values for every agent. The list only carries the last cycle, so each name is read once more with its history. */
function useTracks(agents: Agent[] | undefined): Map<string, Track> {
  const names = [...new Set((agents ?? []).map((a) => a.name ?? a.vault))];
  const results = useQueries({
    queries: names.map((n) => ({
      queryKey: ["agent-history", n, WINDOW],
      queryFn: () => api.agent(n, WINDOW),
      refetchInterval: 60_000,
      staleTime: 30_000,
    })),
  });
  const history = new Map<string, Cycle[]>();
  const settled = new Set<string>();
  results.forEach((r, i) => {
    if (r.data) for (const a of r.data) history.set(keyOf(a), a.cycles ?? []);
    if (r.data || r.error) settled.add(names[i]);
  });
  const tracks = new Map<string, Track>();
  for (const a of agents ?? []) {
    const ready = settled.has(a.name ?? a.vault);
    const past = (history.get(keyOf(a)) ?? []).filter((c) => c.portfolioUsd != null).reverse();
    const points = past.map((c) => c.portfolioUsd!);
    if (isLive(a.live)) points.push(a.live.totalUsd);
    const base = points[0];
    const change = points.length >= 2 && base > 0 ? (points[points.length - 1] - base) / base : null;
    tracks.set(keyOf(a), {
      points,
      change,
      fromStart: past[0]?.number === 1,
      cycles: past.length,
      ready,
    });
  }
  return tracks;
}

export function AgentsIndex() {
  const { address } = useConnection();
  const all = useAgents();
  const mine = useAgents(address);
  const tracks = useTracks(all.data);
  const agents = all.data ? [...all.data].sort(byLastCycle) : undefined;
  const ready = !!agents && agents.every((a) => tracks.get(keyOf(a))?.ready);
  const moving = ready ? [...agents!].sort((x, y) => Math.abs(tracks.get(keyOf(y))?.change ?? 0) - Math.abs(tracks.get(keyOf(x))?.change ?? 0)).slice(0, 3) : undefined;

  return (
    <div className="flex flex-col gap-10 sm:gap-12" style={SEAL_VARS}>
      <MarqueeStyles />
      <Banner agents={agents} tracks={tracks} offline={!!all.error} />

      {all.error ? (
        <p className="mx-card text-[15px] text-mx-soft">The Moneta server is not answering right now. Agents keep running on chain; this page shows them again when it is back.</p>
      ) : (
        <>
          {address && (
            <Section title="Yours">
              {mine.data && mine.data.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-[20px] border border-mx-line bg-mx-card px-5 py-4">
                  <p className="text-[15px] text-mx-soft">This wallet owns no agent yet.</p>
                  <Link href="/create" className="mx-btn mx-ghost mx-sm">
                    Create your first
                  </Link>
                </div>
              ) : (
                <Cards agents={mine.data} tracks={tracks} />
              )}
            </Section>
          )}

          <Section title="Moving most" note="Change in portfolio value since each agent started">
            <Cards agents={moving} tracks={tracks} />
          </Section>

          <Section title="All agents" note={agents ? `${agents.length} running` : undefined}>
            <List agents={agents} tracks={tracks} />
          </Section>
        </>
      )}
    </div>
  );
}

/** Newest decision first; agents that never met their committee go last. */
const byLastCycle = (x: Agent, y: Agent) => (y.lastCycle ? +new Date(y.lastCycle.at) : 0) - (x.lastCycle ? +new Date(x.lastCycle.at) : 0);

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[20px] font-bold tracking-[-0.01em]">{title}</h2>
        {note && <p className="text-[13px] text-mx-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- banner with the moving strip

function Banner({ agents, tracks, offline }: { agents: Agent[] | undefined; tracks: Map<string, Track>; offline: boolean }) {
  const n = agents?.length;
  const title = offline ? "Agents" : n == null ? "Agents trading now" : n === 1 ? "1 agent trading now" : `${n} agents trading now`;
  return (
    <div className="relative overflow-hidden rounded-[24px] border border-mx-line bg-mx-card">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-90"
        style={{
          backgroundImage: "radial-gradient(rgb(255 255 255 / 0.075) 1px, transparent 1.3px)",
          backgroundSize: "14px 14px",
          maskImage: "linear-gradient(115deg, black 0%, rgb(0 0 0 / 0.55) 45%, transparent 85%)",
        }}
      />
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-28 size-72 rounded-full bg-[radial-gradient(closest-side,rgb(182_242_90/0.09),transparent)]" />

      <div className="relative flex items-center justify-between gap-4 px-5 pb-4 pt-5 sm:px-7 sm:pt-6">
        <div className="min-w-0">
          <h1 className="text-[24px] font-medium leading-tight tracking-[-0.02em] sm:text-[28px]">{title}</h1>
          <p className="mt-1.5 text-[14px] text-mx-muted sm:text-[15px]">Each one runs a vault with its own committee and limits. Pick one to see every decision.</p>
        </div>
        <Link href="/create" className="group flex shrink-0 items-center gap-3 rounded-full text-[14px] font-medium text-mx-soft transition-colors hover:text-mx-text">
          <span className="hidden sm:inline">Create an agent</span>
          <span className="grid size-11 place-items-center rounded-full bg-mx-lime text-mx-bg transition-transform duration-200 group-hover:translate-x-0.5 group-active:scale-95" aria-hidden>
            <ArrowRight size={18} weight="bold" />
          </span>
          <span className="sr-only sm:hidden">Create an agent</span>
        </Link>
      </div>

      <div className="relative pb-5 sm:pb-6">
        {agents && agents.length > 0 ? (
          <Strip agents={agents} tracks={tracks} />
        ) : agents ? (
          <p className="px-5 text-[14px] text-mx-muted sm:px-7">No agent is running yet.</p>
        ) : offline ? null : (
          <div className="flex gap-2.5 overflow-hidden px-5 sm:px-7">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="mx-skel h-[52px] w-[230px] shrink-0 !rounded-[14px]" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Every agent in a slow loop. The set repeats until it is wide enough, then twice so the loop has no seam. */
function Strip({ agents, tracks }: { agents: Agent[]; tracks: Map<string, Track> }) {
  const set: Agent[] = [];
  while (set.length < Math.max(8, agents.length)) set.push(...agents);
  const seconds = set.length * 6;
  return (
    <div className="mx-marquee-wrap overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_5%,black_95%,transparent)]">
      <div className="mx-marquee flex w-max" style={{ "--mx-marquee-s": `${seconds}s` } as CSSProperties}>
        {[0, 1].map((copy) => (
          <ul key={copy} className={`flex shrink-0 gap-2.5 pr-2.5 ${copy ? "mx-marquee-dup" : "pl-5 sm:pl-7"}`} aria-hidden={copy ? true : undefined}>
            {set.map((a, i) => {
              const hidden = copy > 0 || i >= agents.length;
              return (
                <li key={`${keyOf(a)}:${i}`} aria-hidden={hidden && !copy ? true : undefined}>
                  <StripItem a={a} t={tracks.get(keyOf(a))} focusable={!hidden} />
                </li>
              );
            })}
          </ul>
        ))}
      </div>
    </div>
  );
}

function StripItem({ a, t, focusable }: { a: Agent; t: Track | undefined; focusable: boolean }) {
  return (
    <Link
      href={hrefOf(a)}
      tabIndex={focusable ? undefined : -1}
      className="flex items-center gap-3 whitespace-nowrap rounded-[14px] border border-mx-line bg-mx-bg/70 py-2 pl-2 pr-4 transition-colors hover:border-mx-edge hover:bg-mx-bg"
    >
      <Seal seed={a.name ?? a.vault} size={34} />
      <span className="flex flex-col leading-tight">
        <span className="text-[14px] font-medium text-mx-text">{nameOf(a)}</span>
        <span className="text-[12px] text-mx-muted">{a.networkLabel}</span>
      </span>
      <span className="ml-1 text-[14px]">
        {t?.change != null ? (
          <Change value={t.change} />
        ) : t?.ready || !a.lastCycle ? (
          <span className="text-mx-muted">{a.lastCycle ? "No moves" : "No cycle yet"}</span>
        ) : (
          <span className="mx-skel inline-block h-3.5 w-12 align-middle" />
        )}
      </span>
    </Link>
  );
}

function MarqueeStyles() {
  return (
    <style href="mx-agents-marquee" precedence="default">{`
@keyframes mx-marquee { to { transform: translateX(-50%); } }
@media (prefers-reduced-motion: no-preference) {
  .mx-marquee { animation: mx-marquee var(--mx-marquee-s, 48s) linear infinite; }
  .mx-marquee-wrap:hover .mx-marquee, .mx-marquee-wrap:focus-within .mx-marquee { animation-play-state: paused; }
}
@media (prefers-reduced-motion: reduce) {
  .mx-marquee-wrap { overflow-x: auto; scrollbar-width: none; }
  .mx-marquee-dup { display: none; }
}
`}</style>
  );
}

// ---------------------------------------------------------------- cards

function Cards({ agents, tracks }: { agents: Agent[] | undefined; tracks: Map<string, Track> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {agents ? agents.map((a) => <AgentCard key={keyOf(a)} a={a} t={tracks.get(keyOf(a))} />) : [0, 1, 2].map((i) => <CardSkeleton key={i} />)}
    </div>
  );
}

const TONE = {
  up: {
    text: "text-mx-lime",
    stroke: "#b6f25a",
    glow: "rgb(182 242 90 / 0.11)",
  },
  down: {
    text: "text-mx-bad",
    stroke: "#ff8a7a",
    glow: "rgb(255 138 122 / 0.11)",
  },
  flat: {
    text: "text-mx-muted",
    stroke: "#9aa0a6",
    glow: "rgb(154 160 166 / 0.08)",
  },
} as const;
type ToneKey = keyof typeof TONE;
const toneOf = (change: number | null | undefined): ToneKey => (change == null || Math.abs(change) < 0.00005 ? "flat" : change > 0 ? "up" : "down");

function AgentCard({ a, t }: { a: Agent; t: Track | undefined }) {
  const v = isLive(a.live) ? a.live : null;
  const tone = toneOf(t?.change);
  const last = a.lastCycle;
  const team = a.team ? (teamOf(a.team.advisors)?.name ?? "Custom team") : null;
  return (
    <Link
      href={hrefOf(a)}
      className="group relative isolate flex flex-col gap-5 overflow-hidden rounded-[20px] border border-mx-line bg-mx-card p-5 transition-[border-color,transform] duration-200 hover:border-mx-edge motion-safe:hover:-translate-y-0.5 sm:p-6"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-28"
        style={{
          background: `radial-gradient(70% 100% at 50% 100%, ${TONE[tone].glow}, transparent)`,
        }}
      />

      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Seal seed={a.name ?? a.vault} size={44} className="transition-transform duration-500 motion-safe:group-hover:rotate-12" />
          <div className="min-w-0">
            <p className="mx-head truncate text-[17px] font-bold leading-tight">{nameOf(a)}</p>
            <p className="mt-1 truncate text-[13px] text-mx-muted">
              {a.networkLabel}
              {a.profile && ` · ${cap(a.profile)}`}
            </p>
          </div>
        </div>
        <span className="hidden sm:block">{t?.ready ? <Spark points={t.points} tone={tone} /> : <span className="mx-skel block h-10 w-[104px]" />}</span>
      </div>

      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="mx-num text-[30px] leading-none tracking-[-0.02em]">{v ? dollars(v.totalUsd) : "Not readable"}</span>
            {t?.change != null && (
              <span className="text-[15px]">
                <Change value={t.change} />
                <span className="ml-1.5 text-[13px] text-mx-muted">{t.fromStart ? "since start" : `over ${t.cycles} cycles`}</span>
              </span>
            )}
          </p>
          <p className="mt-2.5 text-[14px] sm:truncate text-mx-soft">
            {last ? (
              <>
                {decision(last, a.asset)} <span className="text-mx-muted">· {ago(last.at)}</span>
              </>
            ) : (
              <span className="text-mx-muted">Waiting for its first cycle</span>
            )}
          </p>
        </div>
        <span className="mb-1 sm:hidden">{t?.ready ? <Spark points={t.points} tone={tone} w={84} h={36} /> : <span className="mx-skel block h-9 w-[84px]" />}</span>
      </div>

      {a.team && (
        <div className="mt-auto flex items-center gap-3 border-t border-mx-line/80 pt-4">
          <span className="flex">
            {a.team.advisors.map((m, i) => (
              <span key={m} title={ADV[m as AdvisorRole]?.name} className={`rounded-full ring-2 ring-mx-card ${i ? "-ml-2" : ""}`}>
                <Avatar role={m} size={28} />
              </span>
            ))}
          </span>
          <span className="truncate text-[13px] text-mx-muted">
            {team}
            <span className="hidden sm:inline"> · {a.team.advisors.length} advisors</span>
          </span>
          <ArrowRight size={16} className="ml-auto shrink-0 text-mx-muted transition-[transform,color] duration-200 group-hover:translate-x-0.5 group-hover:text-mx-text" aria-hidden />
        </div>
      )}
    </Link>
  );
}

function CardSkeleton() {
  return (
    <div className="flex flex-col gap-5 rounded-[20px] border border-mx-line bg-mx-card p-5 sm:p-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="mx-skel size-11 !rounded-full" />
          <div className="flex flex-col gap-2">
            <div className="mx-skel h-4 w-36" />
            <div className="mx-skel h-3 w-24" />
          </div>
        </div>
        <div className="mx-skel h-10 w-[104px]" />
      </div>
      <div className="flex flex-col gap-3">
        <div className="mx-skel h-7 w-40" />
        <div className="mx-skel h-4 w-56" />
      </div>
      <div className="mx-skel h-7 w-32 !rounded-full" />
    </div>
  );
}

/** The last decision in plain words. */
function decision(c: Cycle, asset: string) {
  const s = cycleSummary(c, asset);
  return s.pill === "Hold" ? "Held, nothing worth doing" : s.what;
}

function Change({ value }: { value: number }) {
  const tone = toneOf(value);
  if (tone === "flat") return <span className="font-grotesk font-medium tabular-nums text-mx-muted">0.00%</span>;
  return (
    <span className={`whitespace-nowrap font-grotesk font-medium tabular-nums ${TONE[tone].text}`}>
      <span className="mr-1 text-[0.7em]" aria-hidden>
        {tone === "up" ? "▲" : "▼"}
      </span>
      <span className="sr-only">{tone === "up" ? "up " : "down "}</span>
      {Math.abs(value * 100).toFixed(2)}%
    </span>
  );
}

/** Portfolio value over the agent's cycles. Fewer than two points, or no movement, draws a flat line. */
function Spark({ points, tone, w = 104, h = 40 }: { points: number[]; tone: ToneKey; w?: number; h?: number }) {
  const id = useId();
  const pad = 4;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const flat = points.length < 2 || max - min < max * 0.0002;
  const xy = (flat ? [h / 2, h / 2] : points.map((p) => pad + (1 - (p - min) / (max - min)) * (h - pad * 2))).map((y, i, ys) => [(i / (ys.length - 1)) * (w - 3), y] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const [ex, ey] = xy[xy.length - 1];
  const color = TONE[tone].stroke;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible" role="img" aria-label={flat ? "No change in value" : `Portfolio value over ${points.length - 1} cycles`}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {!flat && <path d={`${line} L${ex.toFixed(1)} ${h} L0 ${h} Z`} fill={`url(#${id})`} />}
      <path d={line} fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" strokeOpacity={flat ? 0.5 : 1} />
      <circle cx={ex} cy={ey} r="2.75" fill={color} />
    </svg>
  );
}

// ---------------------------------------------------------------- the full list

const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 md:grid-cols-[minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,0.7fr)_minmax(0,1.9fr)_104px]";

function List({ agents, tracks }: { agents: Agent[] | undefined; tracks: Map<string, Track> }) {
  return (
    <div className="overflow-hidden rounded-[20px] border border-mx-line bg-mx-card">
      <div className={`${ROW} hidden border-b border-mx-line px-6 py-3 text-[13px] text-mx-muted md:grid`}>
        <span>Agent</span>
        <span className="text-right">Portfolio</span>
        <span className="text-right">Change</span>
        <span>Last decision</span>
        <span className="text-right">Cycles</span>
      </div>
      <ul className="divide-y divide-mx-line">
        {agents
          ? agents.map((a) => (
              <li key={keyOf(a)}>
                <Row a={a} t={tracks.get(keyOf(a))} />
              </li>
            ))
          : [0, 1, 2, 3].map((i) => (
              <li key={i} className="flex items-center gap-3 px-5 py-4 md:px-6">
                <div className="mx-skel size-9 !rounded-full" />
                <div className="mx-skel h-4 w-44" />
                <div className="mx-skel ml-auto h-4 w-20" />
              </li>
            ))}
        {agents?.length === 0 && <li className="px-6 py-5 text-[14px] text-mx-muted">No agent is running yet.</li>}
      </ul>
    </div>
  );
}

function Row({ a, t }: { a: Agent; t: Track | undefined }) {
  const v = isLive(a.live) ? a.live : null;
  const last = a.lastCycle;
  return (
    <Link href={hrefOf(a)} className={`${ROW} group px-5 py-3.5 transition-colors hover:bg-white/[0.025] md:px-6`}>
      <span className="flex min-w-0 items-center gap-3">
        <Seal seed={a.name ?? a.vault} size={36} />
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-medium">{nameOf(a)}</span>
          <span className="block truncate text-[13px] text-mx-muted">
            {a.networkLabel}
            {a.profile && ` · ${cap(a.profile)}`}
          </span>
        </span>
      </span>
      <span className="flex flex-col items-end md:block md:text-right">
        <span className="mx-num text-[16px]">{v ? dollars(v.totalUsd) : "–"}</span>
        <span className="text-[13px] md:hidden">{t?.change != null && <Change value={t.change} />}</span>
      </span>
      <span className="hidden text-right text-[14px] md:block">
        {t?.change != null ? <Change value={t.change} /> : t?.ready ? <span className="text-mx-muted">–</span> : <span className="mx-skel inline-block h-3.5 w-14 align-middle" />}
      </span>
      <span className="hidden truncate text-[14px] text-mx-soft md:block">
        {last ? (
          <>
            {decision(last, a.asset)} <span className="text-mx-muted">· {ago(last.at)}</span>
          </>
        ) : (
          <span className="text-mx-muted">No cycle yet</span>
        )}
      </span>
      <span className="hidden justify-end md:flex">{t?.ready ? <Spark points={t.points} tone={toneOf(t.change)} w={96} h={30} /> : <span className="mx-skel h-[30px] w-24" />}</span>
    </Link>
  );
}
