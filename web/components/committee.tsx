"use client";
import { useCallback, useId, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight, Compass, Seal as SealIcon, SealWarning } from "@phosphor-icons/react";
import type { Agent, Cycle } from "@/lib/api";
import { ADVISOR_NAME, ago, usd } from "@/lib/content";
import { rosette } from "@/lib/guilloche";
import { ICON, seatColors, tone, verb } from "./committee-parts";
import { Engraving } from "./seal";
import { Offline, useAgents } from "./live";

/** The 3D committee: browser only, loaded after the page is interactive. The SVG table stands in until it is ready. */
const Committee3D = dynamic(() => import("./committee-3d"), { ssr: false, loading: () => null });

let webgl: boolean | null = null;
/** Whether this browser can draw WebGL. Checked once; false on the server so the SVG is what renders first. */
function hasWebGL() {
  if (webgl === null) {
    try {
      const c = document.createElement("canvas");
      webgl = !!(c.getContext("webgl2") ?? c.getContext("webgl"));
    } catch {
      webgl = false;
    }
  }
  return webgl;
}
const noop = () => () => {};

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
  const decided = tone(c.action);
  return (
    <>
      <header className="flex items-center justify-between gap-3 border-b rule px-5 py-3.5 text-[13px] md:px-6">
        <span className="flex min-w-0 items-center gap-2 text-ink-2">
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

      <Stage seed={seed} c={c} />

      <footer className="border-t rule px-5 py-5 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <p className="label">The Director decided</p>
            <p className="display mt-1 text-[34px] leading-none" style={{ color: decided }}>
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
            Ring length is each advisor&apos;s confidence. Glowing lines are the advice the Director followed.
          </span>
          <Link href={`/agents/${a.name ?? a.vault}`} className="inline-flex items-center gap-1 font-medium text-verdigris hover:underline">
            Full record <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
      </footer>
    </>
  );
}

/** The committee as a flat SVG table: shown while the 3D scene loads, and kept when WebGL is not available. */
function Drawing({ seed, c }: { seed: string; c: Cycle }) {
  const uid = useId().replace(/:/g, "");
  const die = rosette(seed, 100, 3, 70);
  const n = c.opinions.length;
  const R = 168;
  const RING = 36;
  const circ = 2 * Math.PI * RING;
  const seats = c.opinions.map((o, i) => {
    const ang = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const { bg, fg } = seatColors(o.role);
    return { o, i, x: 260 + R * Math.cos(ang), y: 260 + R * Math.sin(ang), ang, followed: c.followed.includes(o.role), bg, fg };
  });
  const decided = tone(c.action);
  return (
    <>
      <Engraving seed={seed} className="absolute left-1/2 top-1/2 w-[118%] -translate-x-1/2 -translate-y-1/2 opacity-25" />
      {/* Wide enough for the longest label on either side ("Opportunities 70% sure"), so nothing clips at the edges. */}
      <svg viewBox="-170 -10 860 540" className="relative mx-auto block h-full w-full" role="img" aria-label={`${n} advisors gave opinions; the Director chose ${verb(c.action)}`}>
          <defs>
            <filter id={`${uid}glow`} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="4" />
            </filter>
            <radialGradient id={`${uid}core`}>
              <stop offset="0%" stopColor={decided} stopOpacity="0.28" />
              <stop offset="100%" stopColor={decided} stopOpacity="0" />
            </radialGradient>
          </defs>

          <circle cx="260" cy="260" r={R} fill="none" stroke="var(--rule-strong)" strokeDasharray="2 5" />

          {/* Spokes: the advice the Director followed glows in the advisor's color and flows toward the center. */}
          {seats.map((s) => {
            const x2 = 260 + 78 * Math.cos(s.ang);
            const y2 = 260 + 78 * Math.sin(s.ang);
            const x1 = s.x - (RING + 4) * Math.cos(s.ang);
            const y1 = s.y - (RING + 4) * Math.sin(s.ang);
            if (!s.followed)
              return <line key={`w${s.o.role}`} className="wire" style={{ ["--i" as string]: s.i }} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--rule-strong)" strokeWidth={1} strokeDasharray="3 4" />;
            return (
              <g key={`w${s.o.role}`}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={s.fg} strokeWidth={7} strokeOpacity={0.35} filter={`url(#${uid}glow)`} className="cm-fade" style={{ ["--i" as string]: s.i }} />
                <line className="wire" style={{ ["--i" as string]: s.i }} x1={x1} y1={y1} x2={x2} y2={y2} stroke={s.fg} strokeWidth={1.8} strokeLinecap="round" />
                <line className="cm-flow" style={{ ["--i" as string]: s.i }} x1={x1} y1={y1} x2={x2} y2={y2} stroke={s.fg} strokeWidth={2.6} strokeLinecap="round" strokeDasharray="0.1 14" />
              </g>
            );
          })}

          {/* The Director at the center: the agent's own die, breathing in the color of what it decided. */}
          <g>
            <circle cx="260" cy="260" r="104" fill={`url(#${uid}core)`} className="cm-breathe" />
            <circle cx="260" cy="260" r="78" fill="none" stroke={decided} strokeOpacity={0.45} strokeWidth="1.2" className="cm-halo" />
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
            const side = right || left;
            const below = !side && Math.sin(s.ang) > 0;
            const lx = s.x + (right ? 48 : left ? -48 : 0);
            const ly = s.y + (side ? -2 : below ? 60 : -66);
            const anchor = right ? "start" : left ? "end" : "middle";
            const Glyph = ICON[s.o.role] ?? Compass;
            const len = circ * Math.max(0.02, Math.min(1, s.o.confidence));
            const stance = tone(s.o.action);
            return (
              <g key={s.o.role} className="seat" style={{ ["--i" as string]: s.i }}>
                {s.followed && <circle cx={s.x} cy={s.y} r={RING + 6} fill={s.fg} fillOpacity={0.16} filter={`url(#${uid}glow)`} />}
                <circle cx={s.x} cy={s.y} r="29" fill={s.bg} />
                <circle cx={s.x} cy={s.y} r="28.5" fill="none" stroke={s.fg} strokeOpacity={0.22} />
                <circle cx={s.x} cy={s.y} r={RING} fill="none" stroke={s.fg} strokeOpacity={0.12} strokeWidth="3" />
                <circle
                  className="cm-arc"
                  style={{ ["--i" as string]: s.i, ["--len" as string]: len }}
                  cx={s.x}
                  cy={s.y}
                  r={RING}
                  fill="none"
                  stroke={s.fg}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray={`${len} ${circ}`}
                  transform={`rotate(-90 ${s.x} ${s.y})`}
                />
                <Glyph x={s.x - 15} y={s.y - 15} size={30} weight="duotone" color={s.fg} aria-hidden />
                <text x={lx} y={ly} textAnchor={anchor} fontSize="18" fontWeight="600" fill="var(--ink)">
                  {ADVISOR_NAME[s.o.role] ?? s.o.role}
                  <tspan dx="7" fontSize="14" fontWeight="500" fill={s.fg} className="font-mono">
                    {Math.round(s.o.confidence * 100)}% sure
                  </tspan>
                </text>
                <text x={lx} y={ly + 21} textAnchor={anchor} fontSize="15" fontWeight="500" fill={stance}>
                  {verb(s.o.action)}
                  {s.o.amountUsd > 0 ? ` ${usd(s.o.amountUsd, 0)}` : ""}
                </text>
              </g>
            );
          })}
        </svg>
    </>
  );
}

/** The drawing area: the 3D scene when the browser can draw it, the SVG table underneath until it is ready. */
function Stage({ seed, c }: { seed: string; c: Cycle }) {
  const gl = useSyncExternalStore(noop, hasWebGL, () => false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const onFail = useCallback(() => setFailed(true), []);
  const three = gl && !failed;
  return (
    <div className="cm-stage relative aspect-[20/21] w-full sm:aspect-[6/5] md:aspect-[4/3] lg:aspect-square xl:aspect-[6/5]">
      {!(three && ready) && (
        <div className="absolute inset-0">
          <Drawing seed={seed} c={c} />
        </div>
      )}
      {three && (
        <div className={`absolute inset-0 ${ready ? "cm-stage-in" : "opacity-0"}`} role="img" aria-label={`${c.opinions.length} advisors gave opinions; the Director chose ${verb(c.action)}`}>
          <Engraving seed={seed} className="absolute left-1/2 top-1/2 w-[112%] -translate-x-1/2 -translate-y-1/2 opacity-[0.14]" />
          <Committee3D seed={seed} cycle={c} onReady={onReady} onFail={onFail} />
        </div>
      )}
    </div>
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
