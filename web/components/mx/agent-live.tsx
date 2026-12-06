"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection, useEnsName } from "wagmi";
import { sepolia } from "wagmi/chains";
import { parseUnits } from "viem";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowsLeftRight,
  Camera,
  CaretLeft,
  CaretRight,
  CheckCircle,
  Circle,
  Clock,
  Coins,
  CurrencyEth,
  Gavel,
  Lock,
  MinusCircle,
  Scroll,
  ShieldCheck,
  Signature,
  UsersThree,
  Wallet,
  XCircle,
  type Icon,
} from "@phosphor-icons/react";
import {
  api,
  isLive,
  type Agent,
  type Cycle,
  type DcaPlan,
  type Judged,
  type LiveVault,
  type PlanParams,
  type ProfileName,
  type SeatRecord,
  type StopKind,
  type StopOrder,
  type StopParams,
  type StrategyEvent,
} from "@/lib/api";
import { CHAIN_ID, erc20Abi, vaultAbi } from "@/lib/chain";
import { read, reason, send } from "@/lib/tx";
import { ago, short } from "@/lib/content";
import { Seal } from "../seal";
import { ADV, advisorEns, band, cap, money, pctOf, pillClass, teamOf, type Tone } from "./data";
import { MxConnect } from "./shell";
import { Avatar } from "./setup";
import { Talk } from "./talk";
import { LOOK, MoveIcon, MovesStrip, type Look } from "./moves";
import { Help, Label } from "./help";

/** Seals in the app's palette, as on /agents. */
const SEAL_VARS = {
  "--seal-bg": "#14170f",
  "--seal-rim": "rgb(182 242 90 / 0.4)",
  "--seal-line": "#b6f25a",
} as CSSProperties;

/** A status word's color inside a sentence. */
const TONE_TEXT: Record<Tone, string> = { ok: "text-mx-lime", warn: "text-mx-warn", bad: "text-mx-bad", mute: "text-mx-muted" };

const WIDE = "(min-width: 1024px)";
/** Desktop puts the owner's controls and the history beside the page; a phone keeps them in the reading order. */
function useWide() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

export function AgentLive({ name }: { name: string }) {
  const { data, error } = useQuery({ queryKey: ["agent", name], queryFn: () => api.agent(name, 30), refetchInterval: 30_000 });
  const [net, setNet] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const wide = useWide();
  if (error) return <Notice title="The Moneta server is not answering">Agents keep running on chain. This page shows them again when the server is back.</Notice>;
  if (!data) return <LiveSkeleton />;
  if (!data.length)
    return (
      <Notice title={`No agent called ${name}`}>
        A new agent shows up a minute after its vault is created, once it has its ENS name.{" "}
        <Link className="mx-link" href="/agents">
          See all agents
        </Link>
      </Notice>
    );
  const i = Math.min(net, data.length - 1);
  const a = data[i];
  const nets: Nets =
    data.length > 1
      ? {
          items: data.map((d) => d.networkLabel),
          value: i,
          set: (n) => {
            setNet(n);
            setSel(null);
          },
        }
      : null;
  return <Page key={`${a.network}:${a.vault}`} a={a} wide={wide} nets={nets} sel={sel} setSel={setSel} />;
}

type Nets = { items: string[]; value: number; set: (i: number) => void } | null;
type Sel = { sel: number | null; setSel: (n: number) => void };

function Page({ a, wide, nets, sel, setSel }: { a: Agent; wide: boolean; nets: Nets } & Sel) {
  const mine = useMine(a);
  const v = isLive(a.live) ? a.live : null;
  /** Pick a cycle and bring its detail into view when it is off screen. */
  const pick = (n: number) => {
    setSel(n);
    const el = document.getElementById("cycle");
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight * 0.55) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    }
  };
  const history = <History a={a} sel={sel} pick={pick} sticky={wide} />;
  return (
    <div className="flex flex-col gap-5" style={SEAL_VARS}>
      {v && v.pendingTrades.length > 0 && <Pending a={a} v={v} mine={mine} />}
      <Hero a={a} v={v} nets={nets} mine={mine} pick={pick} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_350px]">
        <div className="flex min-w-0 flex-col gap-5">
          {mine && v && !wide && <Controls a={a} v={v} />}
          <Talk a={a} />
          {v ? <Today a={a} v={v} /> : <div className="mx-card text-[14px] text-mx-soft">The vault cannot be read right now: {"error" in a.live ? a.live.error : ""}</div>}
          <Moves a={a} mine={mine} />
          <StrategiesCard a={a} mine={mine} />
          <CycleCard a={a} sel={sel} setSel={setSel} mine={mine} />
          {!wide && history}
          <TeamRecord a={a} mine={mine} />
          <About a={a} mine={mine} />
          {!mine && !wide && <CreateOwn />}
        </div>
        {wide && (
          <aside aria-label="Decisions and controls" className="flex min-w-0 flex-col gap-5">
            {mine && v ? <Controls a={a} v={v} /> : <CreateOwn />}
            {history}
          </aside>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Ext({ href, children, className = "" }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-0.5 transition-colors hover:text-mx-lime ${className}`}>
      {children}
      <ArrowUpRight size={11} aria-hidden />
    </a>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-card max-w-[640px]">
      <h1 className="text-[26px] font-medium">{title}</h1>
      <p className="mt-2 text-[15px] leading-normal text-mx-soft">{children}</p>
    </div>
  );
}

function Tabs({ label, items, value, set }: { label: string; items: string[]; value: number; set: (i: number) => void }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 rounded-[12px] border border-mx-line bg-mx-bg p-1">
      {items.map((it, i) => (
        <button
          key={it}
          role="tab"
          aria-selected={i === value}
          onClick={() => set(i)}
          className={`min-h-10 flex-1 cursor-pointer whitespace-nowrap rounded-[9px] border px-3 py-2 text-[14px] font-semibold transition-colors ${
            i === value ? "border-mx-edge bg-mx-card text-mx-text" : "border-transparent text-mx-muted hover:text-mx-text"
          }`}
        >
          {it}
        </button>
      ))}
    </div>
  );
}

/** A section title with an optional help mark and a note on the right. */
function Head({ id, title, help, note }: { id?: string; title: string; help?: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h3 id={id} className="flex items-center gap-1.5 text-[18px] font-bold">
        {title}
        {help && <Help label={title}>{help}</Help>}
      </h3>
      {note && <div className="text-[13px] text-mx-muted">{note}</div>}
    </div>
  );
}

/** A thin bar for "used of a cap". */
function Meter({ used, of, label, tone }: { used: number; of: number; label: string; tone: string }) {
  const w = of > 0 ? Math.min(100, (used / of) * 100) : 0;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-mx-line" role="img" aria-label={label}>
      <span className={`block h-full rounded-full ${tone}`} style={{ width: `${w}%`, minWidth: used > 0 ? 4 : 0 }} />
    </div>
  );
}

const dollars = (x: number, d = 2) => `$${money(x, d)}`;

function LiveSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy>
      <div className="rounded-[24px] border border-mx-line bg-mx-card p-5 sm:p-7">
        <div className="flex items-center gap-4">
          <div className="mx-skel size-14 !rounded-full" />
          <div className="flex flex-col gap-2">
            <div className="mx-skel h-7 w-56 sm:w-64" />
            <div className="mx-skel h-3.5 w-40 sm:w-48" />
          </div>
        </div>
        <div className="mt-7 grid gap-6 lg:grid-cols-[1.35fr_1fr]">
          <div className="flex flex-col gap-3">
            <div className="mx-skel h-3.5 w-28" />
            <div className="mx-skel h-11 w-56" />
            <div className="mx-skel h-[132px] w-full" />
          </div>
          <div className="flex flex-col gap-3">
            <div className="mx-skel h-16 w-full" />
            <div className="mx-skel h-12 w-full" />
            <div className="mx-skel h-16 w-full" />
          </div>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_350px]">
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className={`mx-card h-36 ${i === 2 ? "col-span-2 lg:col-span-1" : ""}`} />
            ))}
          </div>
          <div className="mx-card h-64" />
        </div>
        <div className="mx-card h-96" />
      </div>
    </div>
  );
}

/** True when the connected wallet owns this agent's vault: only then does the page talk to "you". */
function useMine(a: Agent) {
  const { address } = useConnection();
  const owner = isLive(a.live) ? a.live.owner : a.owner;
  return !!address && !!owner && address.toLowerCase() === owner.toLowerCase();
}

// ---------------------------------------------------------------- hero: who it is and how it is doing

const TONE = {
  up: { text: "text-mx-lime", stroke: "#b6f25a" },
  down: { text: "text-mx-bad", stroke: "#ff8a7a" },
  flat: { text: "text-mx-muted", stroke: "#9aa0a6" },
} as const;
type ToneKey = keyof typeof TONE;
const toneOf = (change: number | null | undefined): ToneKey => (change == null || Math.abs(change) < 0.00005 ? "flat" : change > 0 ? "up" : "down");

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

type Point = { v: number; label: string };

/** Portfolio value after each cycle, oldest first, ending with the vault now. */
function seriesOf(a: Agent, v: LiveVault | null) {
  const past = (a.cycles ?? []).filter((c) => c.portfolioUsd != null).reverse();
  const points: Point[] = past.map((c) => ({ v: c.portfolioUsd!, label: `Cycle #${c.number} · ${when(c.at)}` }));
  if (v) points.push({ v: v.totalUsd, label: "Now" });
  return { points, fromStart: past[0]?.number === 1, cycles: past.length };
}

const Dot = () => (
  <span aria-hidden className="mx-2">
    ·
  </span>
);

function Hero({ a, v, nets, mine, pick }: { a: Agent; v: LiveVault | null; nets: Nets; mine: boolean; pick: (n: number) => void }) {
  const owner = isLive(a.live) ? a.live.owner : a.owner;
  const { data: ens } = useEnsName({ address: owner, chainId: sepolia.id });
  const { points, fromStart, cycles } = seriesOf(a, v);
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover != null ? points[hover] : points[points.length - 1];
  const base = points[0]?.v;
  const delta = (p: Point | undefined) => (p && points.length >= 2 && base > 0 ? (p.v - base) / base : null);
  const change = delta(shown);
  const team = a.team ? (teamOf(a.team.advisors)?.name ?? "Custom") : null;

  return (
    <section aria-labelledby="agent-name" className="relative overflow-hidden rounded-[24px] border border-mx-line bg-mx-card">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: "radial-gradient(rgb(255 255 255 / 0.07) 1px, transparent 1.3px)",
          backgroundSize: "14px 14px",
          maskImage: "linear-gradient(160deg, black 0%, rgb(0 0 0 / 0.4) 30%, transparent 62%)",
        }}
      />
      <div aria-hidden className="pointer-events-none absolute -left-24 -top-32 size-80 rounded-full bg-[radial-gradient(closest-side,rgb(182_242_90/0.07),transparent)]" />

      <div className="relative flex flex-col gap-7 p-5 sm:p-7">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5 sm:gap-4">
            <Seal seed={a.name ?? a.vault} size={52} />
            <div className="min-w-0">
              <h1 id="agent-name" className="break-all text-[24px] font-medium leading-tight tracking-[-0.02em] sm:text-[32px]">
                {a.name ?? a.label}
              </h1>
              <p className="mt-1 text-[13px] leading-relaxed text-mx-muted">
                <span className="block sm:inline">
                  {a.networkLabel}
                  {a.profile && (
                    <>
                      <Dot />
                      {cap(a.profile)} profile
                    </>
                  )}
                </span>
                <span className="hidden sm:inline">
                  <Dot />
                </span>
                <span className="block sm:inline">
                  {team && (
                    <span className="hidden sm:inline">
                      {/committee/i.test(team) ? team : `${team} committee`}
                      <Dot />
                    </span>
                  )}
                  {mine ? (
                    <span className="text-mx-lime">Yours</span>
                  ) : (
                    <span className="inline-block whitespace-nowrap">
                      Owner <span className="mx-mono">{ens ?? short(owner)}</span>
                    </span>
                  )}
                </span>
              </p>
            </div>
          </div>
          {nets && (
            <div className="w-full sm:w-auto">
              <Tabs label="Network" items={nets.items} value={nets.value} set={nets.set} />
            </div>
          )}
        </header>

        <div className="grid gap-7 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-0">
          <div className="min-w-0 lg:pr-8">
            <Label
              text="Portfolio value"
              help={`What everything in the vault is worth now, in dollars: its cash plus the ${a.asset} it holds. The line shows the value after each time the committee met.`}
            />
            <p className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
              <span className="mx-num text-[40px] leading-none tracking-[-0.03em] sm:text-[48px]">{shown ? dollars(shown.v) : "Not readable"}</span>
              {change != null && (
                <span className="text-[15px]">
                  <Change value={change} />
                  <span className="ml-1.5 text-[13px] text-mx-muted">{hover != null ? shown!.label : fromStart ? "since start" : `over ${cycles} cycles`}</span>
                </span>
              )}
            </p>
            <div className="mt-5">
              <Chart points={points} tone={toneOf(delta(points[points.length - 1]))} hover={hover} setHover={setHover} />
            </div>
            <div className="mx-mono mt-2 flex justify-between gap-3 text-[11.5px] text-mx-muted">
              <span className="truncate">{points.length > 1 ? points[0].label : "The line fills in as the committee meets"}</span>
              {points.length > 1 && <span className="shrink-0">Now</span>}
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-6 border-t border-mx-line pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            {v ? <Holdings a={a} v={v} /> : <p className="text-[14px] text-mx-soft">The vault cannot be read right now.</p>}
            <LastDecision a={a} pick={pick} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Portfolio value over the cycles, sized to its box. Hovering or touching reads any point. */
function Chart({ points, tone, hover, setHover }: { points: Point[]; tone: ToneKey; hover: number | null; setHover: (i: number | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const id = useId();
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = 132;
  const pad = 12;
  const vals = points.map((p) => p.v);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const flat = points.length < 2 || max - min < max * 0.0002;
  const x = (i: number, n: number) => (n < 2 ? 0 : (i / (n - 1)) * (w - 8) + 4);
  const y = (p: number) => (flat ? h / 2 : pad + (1 - (p - min) / (max - min)) * (h - pad * 2));
  const xy = points.length < 2 ? [0, 1].map((i) => [x(i, 2), h / 2] as const) : points.map((p, i) => [x(i, points.length), y(p.v)] as const);
  const line = xy.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const [ex, ey] = xy[xy.length - 1];
  const color = TONE[tone].stroke;
  const baseY = points.length ? y(points[0].v) : h / 2;
  const at = hover != null && points.length >= 2 ? xy[hover] : null;

  const readAt = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || points.length < 2) return;
    const i = Math.round(((clientX - r.left) / r.width) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };

  return (
    <div
      ref={box}
      className="relative h-[132px] w-full touch-pan-y select-none"
      onPointerMove={(e) => readAt(e.clientX)}
      onPointerDown={(e) => readAt(e.clientX)}
      onPointerLeave={() => setHover(null)}
      onPointerCancel={() => setHover(null)}
    >
      {w > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible" role="img" aria-label={flat ? "No change in value yet" : `Portfolio value over ${points.length - 1} cycles`}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.2" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {!flat && <line x1="0" x2={w} y1={baseY} y2={baseY} stroke="#9aa0a6" strokeOpacity="0.35" strokeDasharray="2 4" />}
          {!flat && <path d={`${line} L${ex.toFixed(1)} ${h} L${xy[0][0].toFixed(1)} ${h} Z`} fill={`url(#${id})`} />}
          <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeOpacity={flat ? 0.5 : 1} />
          {!flat && xy.length <= 40 && xy.map(([px, py], i) => <circle key={i} cx={px} cy={py} r="2" fill="#16181c" stroke={color} strokeOpacity="0.6" strokeWidth="1.25" />)}
          {at ? (
            <>
              <line x1={at[0]} x2={at[0]} y1="0" y2={h} stroke="#c9cdd2" strokeOpacity="0.35" />
              <circle cx={at[0]} cy={at[1]} r="5" fill={color} stroke="#16181c" strokeWidth="2.5" />
            </>
          ) : (
            <circle cx={ex} cy={ey} r="4.5" fill={color} stroke="#16181c" strokeWidth="2.5" />
          )}
        </svg>
      )}
    </div>
  );
}

function Holdings({ a, v }: { a: Agent; v: LiveVault }) {
  const share = v.totalUsd > 0 ? v.assetUsd / v.totalUsd : 0;
  const p = a.policy;
  const [lo, hi] = p?.assetBand ?? [0, 1];
  const where = share < lo ? "below" : share > hi ? "above" : "inside";
  const rows: { name: string; sub: string; usd: number; pct: number; look: Look }[] = [
    { name: "Cash", sub: "mUSD, test dollars", usd: v.cashUsd, pct: 1 - share, look: { icon: Wallet, tint: ["#1F2A1A", "#C6F27A"] } },
    {
      name: a.asset,
      sub: `${v.asset.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${a.asset} at $${price(v.price)}`,
      usd: v.assetUsd,
      pct: share,
      look: { icon: a.asset === "ETH" ? CurrencyEth : Coins, tint: ["#1B2738", "#A8C8F5"] },
    },
  ];
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Label text="Holdings" help={`Cash is test dollars waiting to be invested. ${a.asset} is what the agent bought, valued at today's price.`} />
        <ul className="mt-3 flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.name} className="flex items-center gap-3">
              <MoveIcon look={r.look} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium">{r.name}</span>
                <span className="block truncate text-[12.5px] text-mx-muted">{r.sub}</span>
              </span>
              <span className="text-right">
                <span className="mx-num block text-[16px]">{dollars(r.usd)}</span>
                <span className="block text-[12.5px] text-mx-muted">{pctOf(r.pct)}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      {p && (
        <div>
          <div className="flex items-center justify-between gap-3">
            <Label
              text={`Target share in ${a.asset}`}
              help={`How much of the portfolio this profile keeps in ${a.asset}. The agent buys below ${pctOf(lo)} and sells above ${pctOf(hi)}. It holds ${pctOf(share)} now, so ${
                where === "below" ? "it can buy" : where === "above" ? "it can sell" : "it can buy or sell inside that range"
              }.`}
            />
            <span className="mx-num text-[15px]">{band(p.assetBand)}</span>
          </div>
          <div className="relative mt-3 h-2 rounded-full bg-mx-line" role="img" aria-label={`${pctOf(share)} in ${a.asset} now, target ${band(p.assetBand)}`}>
            <span className="absolute inset-y-0 rounded-full bg-mx-lime/25" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
            <span className="absolute inset-y-0 left-0 rounded-full bg-[#A8C8F5]/80" style={{ width: `${Math.min(100, share * 100)}%` }} />
            <span aria-hidden className="absolute -top-1 h-4 w-[3px] -translate-x-1/2 rounded-full bg-mx-text ring-2 ring-mx-card" style={{ left: `${Math.min(100, share * 100)}%` }} />
          </div>
          <p className="mt-2 text-[13px] text-mx-muted">
            <span className="text-mx-soft">{pctOf(share)} now</span>
            {", "}
            <span className={where === "inside" ? "text-mx-lime" : "text-mx-warn"}>
              {where === "below" ? "under the target, so it can buy" : where === "above" ? "over the target, so it can sell" : "inside the target"}
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

function LastDecision({ a, pick }: { a: Agent; pick: (n: number) => void }) {
  const c = a.cycles?.[0];
  const s = c ? cycleSummary(c, a.asset) : null;
  return (
    <div>
      <Label text="Last decision" help="What the committee decided the last time it met. Open it to see every step and who said what." />
      {c && s ? (
        <button
          type="button"
          onClick={() => pick(c.number)}
          className="group mt-3 flex w-full cursor-pointer items-center gap-3 rounded-[14px] border border-mx-line bg-mx-bg/60 p-3 text-left transition-[border-color,transform] hover:border-mx-edge active:scale-[0.99]"
        >
          <MoveIcon look={lookOf(c)} size={36} />
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-medium leading-snug">{s.what}</span>
            <span className="mt-0.5 block text-[12.5px] text-mx-muted">
              Cycle #{c.number} · {ago(c.at)} · <span className={TONE_TEXT[s.tone]}>{s.pill}</span>
            </span>
          </span>
          <ArrowRight size={16} className="shrink-0 text-mx-muted transition-[transform,color] group-hover:translate-x-0.5 group-hover:text-mx-text" aria-hidden />
        </button>
      ) : (
        <p className="mt-2 text-[14px] text-mx-soft">Waiting for its first cycle. The runner checks every 15 minutes.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- today: caps, budget, fee

/** The daily caps reset at 00:00 UTC; say when that is locally and when the agent last traded. */
function todaySub(a: Agent, v: LiveVault) {
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  const at = reset.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const last = (a.cycles ?? []).find((c) => c.outcome === "executed" && (c.action === "buy" || c.action === "sell"));
  const sold = v.today.sellsUsd > 0 ? `Sold $${money(v.today.sellsUsd)} of $${money(v.today.sellCapUsd)}` : `Last trade ${last ? dayOf(last.at) : "none yet"}`;
  return `${sold} · resets ${at}`;
}

function Today({ a, v }: { a: Agent; v: LiveVault }) {
  const f = v.fee;
  const p = (x: number) => `${x.toFixed(2)}%`;
  // Moneta's Uniswap hook prices each trader: identified, active agents that also provide liquidity pay less.
  const rows: { what: string; d: { pct: number; applies: boolean } }[] = [
    { what: "On-chain identity (ERC-8004)", d: f.identity },
    { what: "Traded enough in this pool", d: f.volume },
    { what: "Keeps money in the pool", d: f.liquidity },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      <div className="mx-card flex min-w-0 flex-col gap-3 !p-4 sm:!p-5">
        <Label text="Bought today" help={`How much the agent bought today against its daily limit of $${money(v.today.buyCapUsd)}. The limit starts over every day at midnight UTC.`} />
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="mx-num text-[22px] leading-none sm:text-[26px]">${money(v.today.buysUsd)}</span>
          <span className="text-[13px] text-mx-muted">of ${money(v.today.buyCapUsd)}</span>
        </p>
        <Meter used={v.today.buysUsd} of={v.today.buyCapUsd} label={`${pctOf(v.today.buyCapUsd ? v.today.buysUsd / v.today.buyCapUsd : 0)} of the daily limit used`} tone="bg-[#C6F27A]" />
        <p className="text-[12.5px] leading-snug text-mx-muted">{todaySub(a, v)}</p>
      </div>

      <div className="mx-card flex min-w-0 flex-col gap-3 !p-4 sm:!p-5">
        <Label
          text="Operating budget"
          help={`Money set aside to pay the advisors for each opinion, kept apart from the money being invested. It holds up to $${money(v.budget.capUsd)} and spends at most $${money(v.budget.maxChargePerCycleUsd, 2)} per meeting.`}
        />
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="mx-num text-[22px] leading-none sm:text-[26px]">{dollars(v.budget.usd)}</span>
          <span className="text-[13px] text-mx-muted">of ${money(v.budget.capUsd)}</span>
        </p>
        <Meter used={v.budget.usd} of={v.budget.capUsd} label={`Budget ${pctOf(v.budget.capUsd ? v.budget.usd / v.budget.capUsd : 0)} full`} tone="bg-[#C9B8F5]" />
        <p className="text-[12.5px] leading-snug text-mx-muted">{dollars(v.budget.totalChargedUsd)} paid to advisors so far</p>
      </div>

      <div className="mx-card col-span-2 flex min-w-0 flex-col gap-3 !p-4 sm:!p-5 lg:col-span-1">
        <Label
          text="Its fee on Uniswap"
          help={`What Uniswap charges this agent on each trade. Moneta's hook lowers it for agents with a verified identity, enough trading and money in the pool. Anyone else pays ${p(f.basePct)}, and it never goes under ${p(f.minPct)}.`}
        />
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="mx-num text-[22px] leading-none text-mx-lime sm:text-[26px]">{p(f.nowPct)}</span>
          <span className="text-[13px] text-mx-muted">instead of {p(f.basePct)}</span>
        </p>
        <ul className="flex flex-col gap-1.5">
          {rows
            .filter((r) => r.d.pct > 0)
            .map((r) => (
              <li key={r.what} className="flex items-center gap-2 text-[12.5px]">
                {r.d.applies ? (
                  <CheckCircle size={16} weight="fill" className="shrink-0 text-mx-lime" aria-label="Earned" />
                ) : (
                  <Circle size={16} className="shrink-0 text-mx-edge" aria-label="Not earned yet" />
                )}
                <span className={`min-w-0 truncate ${r.d.applies ? "text-mx-soft" : "text-mx-muted"}`}>{r.what}</span>
                <span className={`mx-num ml-auto shrink-0 ${r.d.applies ? "text-mx-soft" : "text-mx-muted"}`}>{`−${p(r.d.pct)}`}</span>
              </li>
            ))}
        </ul>
      </div>
    </div>
  );
}

function Moves({ a, mine }: { a: Agent; mine: boolean }) {
  const p = a.policy;
  if (!p) return null;
  return <MovesStrip a={a} mine={mine} mix={MIX[p.profile]} />;
}

// ---------------------------------------------------------------- strategies

/** How each profile leans across the moves; the advisors and the Director read the long version. */
const MIX: Record<ProfileName, string> = {
  conservative: "This profile builds slowly: it prefers buying in installments to one large buy and keeps a stop loss under the crypto it holds. Outright trades are for bringing the share back to its target.",
  moderate: "This profile mixes: positions are built in installments, a take profit locks part of a run and a stop loss sits under it, and it buys or sells outright when a trend is clear.",
  aggressive: "This profile trades on its read and keeps liquidity in the pool for the fee discount. Installments average into a falling market; stops sit wide, as a brake for a crash.",
};

const H = 3_600_000;
/** "in 40 min", "in 5 h", "in 2 days", or "now" when the next tick will take it. */
function untilLabel(iso: string) {
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return "next tick";
  if (ms < H) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 48 * H) return `in ${Math.round(ms / H)} h`;
  return `in ${Math.round(ms / (24 * H))} days`;
}
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const pctFrom = (to: number, from: number) => {
  const d = ((to - from) / from) * 100;
  return `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}%`;
};

function StrategiesCard({ a, mine }: { a: Agent; mine: boolean }) {
  const s = a.strategies;
  if (!s || !a.policy) return null;
  const plan = s.dca?.status === "active" ? s.dca : null;
  const ended = s.dca && s.dca.status !== "active" ? s.dca : null;
  const stops = s.stops.filter((x) => x.status === "active");
  const now = isLive(a.live) ? a.live.price : null;
  const runs = s.log.slice(0, 4);
  const nothing = !plan && !ended && !stops.length && !runs.length;
  return (
    <section className="mx-card flex flex-col gap-4" aria-labelledby="strategies">
      <Head
        id="strategies"
        title="Standing orders"
        help="Orders the committee left running: buying in installments, a stop loss or a take profit. Plain code checks them every 15 minutes, no AI involved."
        note="Checked every 15 minutes"
      />
      {nothing ? (
        <p className="max-w-[64ch] text-[14px] leading-normal text-mx-soft">
          None yet. When the Director starts buying in installments or sets a stop loss or take profit, code runs it from here, inside the same limits as any trade
          {mine ? " you set" : ""}.
        </p>
      ) : (
        <>
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))]">
            <Dca plan={plan} ended={ended} />
            <Stops stops={stops} now={now} asset={a.asset} />
          </div>
          {runs.length > 0 && <Runs runs={runs} />}
        </>
      )}
    </section>
  );
}

function Dca({ plan, ended }: { plan: DcaPlan | null; ended: DcaPlan | null }) {
  if (!plan)
    return (
      <div className="mx-well flex flex-col gap-2">
        <p className="flex items-center gap-2.5 text-[13px] font-semibold text-mx-text">
          <MoveIcon look={LOOK.dca} size={28} />
          Buying in installments
        </p>
        <p className="text-[13px] leading-normal text-mx-muted">
          {ended
            ? `Last plan ${ended.status === "done" ? "finished" : "stopped"} ${dayOf(ended.endedAt ?? ended.startedAt)}: ${ended.done} of ${ended.installments} bought for $${money(ended.spentUsd, 2)}${ended.status === "stopped" && ended.endReason ? `, ${ended.endReason.replace(/\.$/, "")}` : ""}.`
            : "No plan running."}
        </p>
      </div>
    );
  const left = plan.installments - plan.done - plan.skipped;
  return (
    <div className="mx-well flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <MoveIcon look={LOOK.dca} size={28} />
          <div>
            <p className="text-[13px] font-semibold text-mx-text">Buying in installments</p>
            <p className="mt-0.5 text-[12.5px] text-mx-muted">Since {dayOf(plan.startedAt)}</p>
          </div>
        </div>
        <p className="text-right">
          <span className="mx-num block text-[22px] leading-none">${money(plan.amountUsd, 2)}</span>
          <span className="mt-1 block whitespace-nowrap text-[12.5px] text-mx-muted">{every(plan.everyHours)}</span>
        </p>
      </div>
      <div className="flex gap-1" role="img" aria-label={`${plan.done} of ${plan.installments} installments bought, ${plan.skipped} skipped, ${left} left`}>
        {Array.from({ length: plan.installments }, (_, i) => (
          <span key={i} className={`h-2 min-w-1 flex-1 rounded-full ${i < plan.done ? "bg-mx-lime" : i < plan.done + plan.skipped ? "bg-mx-warn/50" : "bg-mx-line"}`} />
        ))}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <div>
          <dt className="text-[12px] text-mx-muted">Bought</dt>
          <dd className="mx-num mt-0.5 text-[15px]">
            {plan.done} of {plan.installments}
          </dd>
        </div>
        <div>
          <dt className="text-[12px] text-mx-muted">So far</dt>
          <dd className="mx-num mt-0.5 text-[15px]">${money(plan.spentUsd, 2)}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-mx-muted">Next</dt>
          <dd className="mx-num mt-0.5 text-[15px]" title={when(plan.nextAt)}>
            {untilLabel(plan.nextAt)}
          </dd>
        </div>
      </dl>
      {plan.skipped > 0 && (
        <p className="text-[12px] leading-normal text-mx-muted">
          {plural(plan.skipped, "installment")} skipped by the limits. Skips still count, so the plan ends on schedule.
        </p>
      )}
    </div>
  );
}

/** Stop loss and take profit on one price line, with the market between them. */
function Stops({ stops, now, asset }: { stops: StopOrder[]; now: number | null; asset: string }) {
  const sl = stops.find((x) => x.kind === "stop_loss");
  const tp = stops.find((x) => x.kind === "take_profit");
  if (!sl && !tp)
    return (
      <div className="mx-well flex flex-col gap-2">
        <p className="flex items-center gap-2.5 text-[13px] font-semibold text-mx-text">
          <MoveIcon look={LOOK.stop_loss} size={28} />
          Protective orders
        </p>
        <p className="text-[13px] leading-normal text-mx-muted">No stop loss or take profit set.</p>
      </div>
    );
  const mid = now ?? (sl ?? tp)!.priceAtSet;
  const lo = Math.min(sl?.triggerPrice ?? mid * 0.9, mid) * 0.97;
  const hi = Math.max(tp?.triggerPrice ?? mid * 1.1, mid) * 1.03;
  const at = (p: number) => `${((p - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="mx-well flex flex-col gap-3">
      <p className="flex items-center gap-2.5 text-[13px] font-semibold text-mx-text">
        <MoveIcon look={LOOK.stop_loss} size={28} />
        Protective orders
      </p>
      <div className="relative mx-1 mb-1 mt-6 h-1.5 rounded-full bg-mx-line" role="img" aria-label={`${asset} at ${price(mid)} USD${sl ? `, stop loss at ${price(sl.triggerPrice)}` : ""}${tp ? `, take profit at ${price(tp.triggerPrice)}` : ""}`}>
        {sl && <span className="absolute inset-y-0 left-0 rounded-l-full bg-mx-bad/40" style={{ width: at(sl.triggerPrice) }} />}
        {tp && <span className="absolute inset-y-0 right-0 rounded-r-full bg-mx-lime/40" style={{ left: at(tp.triggerPrice) }} />}
        {sl && <span aria-hidden className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-mx-bad" style={{ left: at(sl.triggerPrice) }} />}
        {tp && <span aria-hidden className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-mx-lime" style={{ left: at(tp.triggerPrice) }} />}
        <span aria-hidden className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-mx-text ring-[3px] ring-mx-bg" style={{ left: at(mid) }} />
        <span aria-hidden className="mx-num absolute -top-6 -translate-x-1/2 whitespace-nowrap text-[12px] text-mx-soft" style={{ left: at(mid) }}>
          ${price(mid)}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {[sl, tp]
          .filter((x): x is StopOrder => !!x)
          .map((x) => (
            <li key={x.id} className="flex flex-col gap-0.5 text-[13px]">
              <span className="flex items-baseline justify-between gap-3">
                <span className={`whitespace-nowrap ${x.kind === "stop_loss" ? "text-mx-bad" : "text-mx-lime"}`}>{cap(STOP_NAME[x.kind])}</span>
                <span className="mx-num whitespace-nowrap text-mx-text">
                  ${price(x.triggerPrice)} <span className="text-mx-muted">{pctFrom(x.triggerPrice, mid)}</span>
                </span>
              </span>
              <span className="text-[12px] text-mx-muted">
                Sells {x.sellPct}% of the {asset} when the market {x.kind === "stop_loss" ? "falls" : "rises"} to it
              </span>
              {x.lastBlock && <span className="text-[12px] leading-normal text-mx-warn">Reached, held by the limits: {x.lastBlock}</span>}
            </li>
          ))}
      </ul>
    </div>
  );
}

const RUN_ICON: Record<StrategyEvent["status"], { Icon: typeof CheckCircle; cls: string; label: string }> = {
  executed: { Icon: CheckCircle, cls: "text-mx-lime", label: "Executed" },
  queued: { Icon: Clock, cls: "text-mx-warn", label: "Waiting for approval" },
  skipped: { Icon: MinusCircle, cls: "text-mx-muted", label: "Skipped" },
  blocked: { Icon: MinusCircle, cls: "text-mx-warn", label: "Held by the limits" },
  failed: { Icon: XCircle, cls: "text-mx-bad", label: "Failed" },
};

function Runs({ runs }: { runs: StrategyEvent[] }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[13px] font-semibold">What code did</p>
      <ul className="flex flex-col divide-y divide-mx-line">
        {runs.map((e) => {
          const { Icon: RunIcon, cls, label } = RUN_ICON[e.status] ?? RUN_ICON.failed;
          return (
            <li key={`${e.at}-${e.kind}`} className="flex items-start gap-2.5 py-2.5 last:pb-0">
              <RunIcon size={18} weight="fill" className={`mt-px shrink-0 ${cls}`} aria-label={label} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] leading-[1.45] text-mx-soft">{e.detail}</p>
                <p className="mx-mono mt-0.5 text-[12px] text-mx-muted">
                  {when(e.at)}
                  {e.tx && (
                    <>
                      {" · "}
                      <Ext href={e.tx}>View on chain</Ext>
                    </>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- the committee's record

const ENS_APP = "https://sepolia.app.ens.domains";
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function TeamRecord({ a, mine }: { a: Agent; mine: boolean }) {
  const { data } = useQuery({ queryKey: ["advisors"], queryFn: api.advisors, refetchInterval: 60_000 });
  if (!a.team) return null;
  const seats = data ? a.team.advisors.map((s) => data.seats.find((x) => x.seat === s)).filter((x): x is SeatRecord => !!x) : [];
  const team = teamOf(a.team.advisors)?.name ?? "Custom team";
  const replaced = seats.reduce((n, s) => n + s.fired.length, 0);
  return (
    <section className="mx-card flex flex-col gap-5" aria-labelledby="team-record">
      <Head
        id="team-record"
        title={mine ? "Your committee’s record" : "The committee’s record"}
        help={
          data
            ? `Every opinion is checked against the price ${data.horizonHours} hours later and scored against doing nothing.`
            : "Every opinion is checked against the price hours later and scored against doing nothing."
        }
        note={
          data && (
            <Ext href={`https://sepolia.etherscan.io/address/${data.reputationRegistry}`} className="text-[13px]">
              Scores on chain
            </Ext>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <span className="flex">
          {a.team.advisors.map((m, i) => (
            <span key={m} title={ADV[m]?.name} className={`rounded-full ring-2 ring-mx-card ${i ? "-ml-2" : ""}`}>
              <Avatar role={m} size={32} />
            </span>
          ))}
        </span>
        <dl className="flex flex-wrap gap-x-7 gap-y-2 text-[13px]">
          <div>
            <dt className="text-mx-muted">Committee</dt>
            <dd className="font-medium">
              {team}, {a.team.advisors.length} advisors
            </dd>
          </div>
          <div>
            <dt className="text-mx-muted">Models</dt>
            <dd className="font-medium">{a.team.tier === "pro" ? "Pro, Sonnet" : "Standard, Haiku"}</dd>
          </div>
          <div>
            <dt className="inline-flex items-center gap-1 text-mx-muted">
              Meets
              <Help label="Meets">How often the committee meets. Each meeting costs a few cents from the operating budget.</Help>
            </dt>
            <dd className="font-medium">{cap(a.team.paceLabel)}</dd>
          </div>
        </dl>
      </div>
      {!data ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="mx-skel h-12 w-full" />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between border-b border-mx-line pb-2 text-[12.5px] text-mx-muted">
            <span>Advisor</span>
            <span className="inline-flex items-center gap-1">
              Edge
              <Help label="Edge">Score against doing nothing. 0 is no better or worse, above 0 its calls made money, below 0 they lost it. The red tick is where it gets replaced.</Help>
            </span>
          </div>
          <ul className="flex flex-col divide-y divide-mx-line">
            {seats.map((s) => (
              <SeatRow key={s.seat} s={s} bar={data.fireBelow} />
            ))}
          </ul>
          <p className="mt-2 max-w-[66ch] text-[12.5px] leading-normal text-mx-muted">
            An advisor under {signed(data.fireBelow - 50)} over its last {data.window} calls is replaced by a new version that inherits its lessons.
            {replaced > 0 && ` ${plural(replaced, "version")} replaced so far, open one to read why.`}
          </p>
        </div>
      )}
    </section>
  );
}

/** −43, 0, +24: a real minus sign, and a plus so a gain reads as one. */
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** "6 trades, 0 right · held 1" */
const NO_MARKS: Judged = { calls: 0, trades: 0, right: 0, stayedOut: 0, edge: null };
function judgedLine(j: Judged = NO_MARKS) {
  if (!j.calls) return "No marked calls yet";
  const trades = j.trades ? `${plural(j.trades, "trade")}, ${j.right === 0 ? "none" : j.right} made money` : "No trades";
  return j.stayedOut ? `${trades} · held ${j.stayedOut}` : trades;
}

function SeatRow({ s, bar }: { s: SeatRecord; bar: number }) {
  const info = ADV[s.seat as keyof typeof ADV];
  const name = info?.name ?? cap(s.seat);
  const edge = s.judged?.edge ?? null;
  const fireAt = bar - 50;
  const tone = edge == null || edge === 0 ? "bg-mx-soft" : edge > 0 ? "bg-mx-lime" : edge >= fireAt ? "bg-mx-warn" : "bg-mx-bad";
  const text = edge == null ? "text-mx-muted" : edge > 0 ? "text-mx-lime" : edge < fireAt ? "text-mx-bad" : "text-mx-soft";
  return (
    <li className="flex flex-col gap-2.5 py-3.5 last:pb-1">
      <div className="flex items-center gap-3">
        <Avatar role={s.seat} size={36} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[15px] font-semibold">
            {name}
            <span className="mx-mono text-[12px] font-normal text-mx-muted">v{s.version}</span>
            <Ext href={`${ENS_APP}/${s.ens}`} className="mx-mono hidden min-w-0 truncate text-[12px] font-normal text-mx-muted md:inline-flex">
              {s.ens}
            </Ext>
          </p>
          <p className="mt-0.5 text-[12.5px] leading-snug text-mx-muted">{judgedLine(s.judged)}</p>
        </div>
        <div className="flex w-[96px] shrink-0 flex-col items-end gap-1.5 sm:w-[160px]">
          <span className={`mx-num text-[16px] leading-none ${text}`}>
            <span className="sr-only">Edge </span>
            {edge == null ? "–" : signed(edge)}
          </span>
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-mx-line" role="img" aria-label={edge == null ? "No marked calls yet" : `Edge ${edge} against doing nothing`}>
            {edge != null && edge !== 0 && (
              <span className={`absolute inset-y-0 rounded-full ${tone}`} style={edge > 0 ? { left: "50%", width: `${edge}%` } : { left: `${50 + edge}%`, width: `${-edge}%` }} />
            )}
            <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-mx-soft/70" />
            <span aria-hidden className="absolute inset-y-0 w-px bg-mx-bad/70" style={{ left: `${50 + fireAt}%` }} />
          </div>
        </div>
      </div>
      {s.fired.map((f) => (
        <details key={f.version} className="group rounded-xl border border-mx-line bg-mx-bg/40 px-3 py-2.5 text-[13px] sm:ml-[48px]">
          <summary className="flex cursor-pointer list-none items-start gap-2 text-mx-soft marker:hidden [&::-webkit-details-marker]:hidden">
            <span className="shrink-0 font-medium text-mx-warn">Replaced</span>
            <span className="min-w-0">
              Version {f.version}, {dayOf(f.at)}: edge {signed(f.judged?.edge ?? f.average - 50)}, {judgedLine(f.judged).toLowerCase()}
            </span>
            <CaretRight size={13} className="ml-auto mt-1 shrink-0 text-mx-muted transition-transform group-open:rotate-90" aria-hidden />
          </summary>
          <div className="mt-2 flex flex-col gap-2 leading-[1.5]">
            <p className="text-mx-soft">{f.postMortem}</p>
            <p className="mt-1 text-[12.5px] font-semibold text-mx-text">What v{f.version + 1} inherits</p>
            <p className="whitespace-pre-line text-mx-soft">{f.lessons}</p>
            <p className="text-[12px] text-mx-muted">
              ERC-8004 #{f.agentId} marked inactive, v{f.version + 1} is #{f.successorAgentId}.{" "}
              {f.ens && (
                <Ext href={f.ens} className="text-[12px]">
                  ENS update
                </Ext>
              )}
            </p>
          </div>
        </details>
      ))}
    </li>
  );
}

// ---------------------------------------------------------------- one cycle, step by step

const STOP_NAME: Record<StopKind, string> = { stop_loss: "stop loss", take_profit: "take profit" };

/** The first cycles on Hedera used other words for the same moves and outcomes. */
const ACTION_ALIAS: Record<string, string> = { comprar_hbar: "buy", buy_hbar: "buy", vender_hbar: "sell", sell_hbar: "sell" };
const OUTCOME_ALIAS: Record<string, string> = { ejecutada: "executed", fallida: "failed" };
const norm = (c: Cycle): Cycle =>
  ACTION_ALIAS[c.action] || OUTCOME_ALIAS[c.outcome] ? { ...c, action: ACTION_ALIAS[c.action] ?? c.action, outcome: OUTCOME_ALIAS[c.outcome] ?? c.outcome } : c;

/** The icon and tint of a cycle's move. */
function lookOf(cycle: Cycle): Look {
  const c = norm(cycle);
  if (c.action === "start_dca" || c.action === "stop_dca") return LOOK.dca;
  if (c.action === "set_stop" || c.action === "clear_stop") return c.stop?.kind === "take_profit" ? LOOK.take_profit : LOOK.stop_loss;
  return LOOK[c.action as keyof typeof LOOK] ?? LOOK.hold;
}

/** The short name of a move: "Move to pool", "Start DCA", "Set take profit". */
function verb(action: string, stop?: StopParams) {
  switch (action) {
    case "add_liquidity":
      return "Move to pool";
    case "remove_liquidity":
      return "Pull from pool";
    case "start_dca":
      return "Start DCA";
    case "stop_dca":
      return "Stop DCA";
    case "set_stop":
      return stop ? `Set ${STOP_NAME[stop.kind]}` : "Set stop";
    case "clear_stop":
      return stop ? `Clear ${STOP_NAME[stop.kind]}` : "Clear stops";
    default:
      return cap(action);
  }
}

/** "every 12 hours", "every day", "every 3 days". */
function every(h: number) {
  if (h % 24 === 0) return h === 24 ? "every day" : `every ${h / 24} days`;
  return `every ${h} hour${h === 1 ? "" : "s"}`;
}

/** Asset prices from HBAR cents to ETH thousands. */
const price = (p: number) => (p >= 100 ? money(p, 0) : p >= 1 ? money(p, 2) : p.toFixed(4));

/** What an opinion asks for beyond its name: the schedule of a plan, the level of a stop, or the amount. */
function moveDetail(action: string, amountUsd: number, plan?: PlanParams, stop?: StopParams) {
  if (action === "start_dca") return `${money(amountUsd)} USD${plan ? ` × ${plan.installments}, ${every(plan.everyHours)}` : " each"}`;
  if (action === "set_stop" && stop) return `at $${price(stop.triggerPrice)}, sells ${stop.sellPct}%`;
  if (action === "stop_dca" || action === "clear_stop") return "";
  return amountUsd > 0 ? `${money(amountUsd)} USD` : "";
}

function decisionLine(c: Cycle, asset: string) {
  const amt = money(c.amountUsd);
  if (c.action === "start_dca")
    return c.plan
      ? `Buy ${asset} in ${c.plan.installments} installments of ${amt} mUSD, ${every(c.plan.everyHours)}.`
      : `Buy ${asset} in installments of ${amt} mUSD.`;
  if (c.action === "stop_dca") return "Stop the running DCA plan.";
  if (c.action === "set_stop" && c.stop)
    return `${cap(STOP_NAME[c.stop.kind])}: sell ${c.stop.sellPct}% of the ${asset} if the price ${c.stop.kind === "stop_loss" ? "falls" : "rises"} to $${price(c.stop.triggerPrice)}.`;
  if (c.action === "clear_stop") return c.stop ? `Cancel the ${STOP_NAME[c.stop.kind]}.` : "Cancel the stop orders.";
  if (c.action === "buy") return `Buy ${asset} with ${amt} mUSD.`;
  if (c.action === "sell") return `Sell ${amt} USD of ${asset}.`;
  if (c.action === "add_liquidity") return `Move ${amt} mUSD of profit to the pool.`;
  if (c.action === "remove_liquidity") return `Take ${amt} USD of liquidity out of the pool.`;
  return "Hold.";
}

/** One line and a status word for a cycle, for the history list. */
export function cycleSummary(cycle: Cycle, asset: string): { what: string; pill: string; tone: Tone } {
  const c = norm(cycle);
  const amt = `${money(c.amountUsd)} USD`;
  const hook = /MonetaHook/i.test(c.detail ?? "");
  const v = verb(c.action, c.stop);
  switch (c.outcome) {
    case "set":
      if (c.action === "start_dca") return { what: `Started DCA, ${amt} ${c.plan ? every(c.plan.everyHours) : "each"}`, pill: "Set", tone: "ok" };
      if (c.action === "stop_dca") return { what: "Stopped the DCA plan", pill: "Set", tone: "ok" };
      if (c.action === "set_stop" && c.stop) return { what: `Set a ${STOP_NAME[c.stop.kind]} at $${price(c.stop.triggerPrice)}`, pill: "Set", tone: "ok" };
      return { what: c.stop ? `Cleared the ${STOP_NAME[c.stop.kind]}` : "Cleared the stop orders", pill: "Set", tone: "ok" };
    case "executed":
      if (c.action === "remove_liquidity") return { what: `Pulled ${amt} from the pool`, pill: "Done", tone: "ok" };
      return c.action === "add_liquidity"
        ? { what: `Moved ${amt} to the pool`, pill: "Done", tone: "ok" }
        : { what: `${c.action === "buy" ? "Bought" : "Sold"} ${amt} of ${asset}`, pill: "Done", tone: "ok" };
    case "queued":
      return { what: `${v} ${amt} waits for approval`, pill: "Waiting", tone: "warn" };
    case "vetoed":
      return { what: `${v} vetoed by Risk`, pill: "Veto", tone: "warn" };
    case "blocked_by_guard":
      return { what: `${v} stopped by the owner's limits`, pill: "Blocked", tone: "bad" };
    case "failed":
      return { what: `${v} ${hook ? "reverted by the hook" : "failed"}`, pill: hook ? "Blocked" : "Failed", tone: "bad" };
    default:
      return { what: "Hold, nothing worth doing", pill: "Hold", tone: "mute" };
  }
}

interface Step {
  title: string;
  icon: Icon;
  detail: React.ReactNode;
  pill?: [string, Tone];
  extra?: React.ReactNode;
}

/** x402 amounts are tiny: 4 decimals under 0.1, 2 above; mUSD opinions can be under a tenth of a cent. */
const units = (n: number) => (n < 0.001 ? n.toFixed(6) : n < 0.1 ? n.toFixed(4) : n.toFixed(2));

function stepsOf(cycle: Cycle, asset: string, mine: boolean): Step[] {
  const c = norm(cycle);
  const acted = c.action !== "hold" && c.action !== "none";
  const paid = c.x402.reduce((s, p) => s + p.amount, 0);
  const unit = c.x402[0]?.unit ?? "HBAR";
  const steps: Step[] = [];
  steps.push({
    title: "Snapshot",
    icon: Camera,
    detail: `${c.portfolioUsd != null ? `Portfolio at ${money(c.portfolioUsd, 2)} mUSD. ` : ""}Balances, pool price, market price and 7-day history read.`,
  });
  steps.push({
    title: "Committee",
    icon: UsersThree,
    detail: c.opinions.length
      ? `${c.opinions.length} advisors answered in parallel.${c.x402.length ? ` Each opinion bought over x402: ${units(paid)} ${unit} ${unit === "HBAR" ? "on Hedera" : "on Sepolia"} in total.` : ""}`
      : "No advisor answered this cycle.",
    extra: c.opinions.length > 0 && <Opinions c={c} />,
  });
  steps.push({
    title: "Director",
    icon: Gavel,
    detail: (
      <>
        {c.ownerAsk && (
          <span className="mb-1 block text-mx-muted">
            {mine ? "You asked" : "The owner asked"}: <span className="text-mx-soft">{c.ownerAsk}</span>
          </span>
        )}
        <span className="text-mx-text">{decisionLine(c, asset)}</span>
        {c.followed.length > 0 && <span className="text-mx-muted"> Followed {c.followed.map((r) => ADV[r as keyof typeof ADV]?.name ?? r).join(", ")}.</span>}
        {c.reasoning && <Clamp text={c.reasoning} />}
      </>
    ),
    pill: ["Decided", "mute"],
  });
  steps.push(
    c.risk
      ? { title: "Risk", icon: ShieldCheck, detail: c.risk.reasoning, pill: c.risk.approve ? ["Approved", "ok"] : ["Vetoed", "warn"] }
      : { title: "Risk", icon: ShieldCheck, detail: acted ? "Not consulted." : "Not asked: the Director held.", pill: ["Skipped", "mute"] },
  );
  const ordered = ["executed", "queued", "failed", "set"].includes(c.outcome);
  steps.push(
    c.outcome === "blocked_by_guard"
      ? { title: "Code guard", icon: Lock, detail: c.detail ?? "Outside the owner's limits.", pill: ["Blocked", "bad"] }
      : ordered
        ? c.guardNotes.length
          ? { title: "Code guard", icon: Lock, detail: c.guardNotes.join(" "), pill: ["Clipped", "warn"] }
          : { title: "Code guard", icon: Lock, detail: c.outcome === "set" ? "Within the owner's limits." : "Within the per-trade and daily limits.", pill: ["Passed", "ok"] }
        : { title: "Code guard", icon: Lock, detail: "Nothing to check, no order.", pill: ["Skipped", "mute"] },
  );
  const hook = /MonetaHook/i.test(c.detail ?? "");
  const chain = (tx: string | null) =>
    tx && (
      <Ext href={tx} className="mx-link">
        View on chain
      </Ext>
    );
  steps.push(
    c.outcome === "set"
      ? {
          title: "Execution",
          icon: ArrowsLeftRight,
          detail: (
            <>
              Saved as a standing order. Code runs it every 15 minutes through the same guard, with no model call.
              {c.tx && <> First installment bought: {chain(c.tx)}</>}
            </>
          ),
          pill: ["Saved", "ok"],
        }
      : c.outcome === "executed"
        ? { title: "Execution", icon: ArrowsLeftRight, detail: <>Vault signed the swap: {c.detail}. {chain(c.tx)}</>, pill: ["Executed", "ok"] }
        : c.outcome === "queued"
          ? { title: "Execution", icon: ArrowsLeftRight, detail: c.detail ?? "Waiting for the owner's approval.", pill: ["Waiting", "warn"] }
          : c.outcome === "failed"
            ? { title: "Execution", icon: ArrowsLeftRight, detail: <>{c.detail} {chain(c.tx)}</>, pill: [hook ? "Reverted" : "Failed", "bad"] }
            : { title: "Execution", icon: ArrowsLeftRight, detail: "No transaction sent.", pill: ["None", "mute"] },
  );
  steps.push({
    title: "Logged",
    icon: Scroll,
    detail: (
      <>
        Opinions, decision and result written to {c.hcs ? "the Hedera Consensus Service" : "the agent's ENS record"}.
        {c.chargeUsd > 0 && ` The budget reimbursed the agent ${money(c.chargeUsd, 4)} USD.`}
        <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {c.hcs && (
            <Ext href={c.hcs} className="mx-link">
              HCS message
            </Ext>
          )}
          {c.ens && (
            <Ext href={c.ens} className="mx-link">
              ENS record
            </Ext>
          )}
          {c.paidTx && (
            <Ext href={c.paidTx} className="mx-link">
              Reimbursement
            </Ext>
          )}
        </span>
      </>
    ),
    pill: c.seq != null ? [`seq ${c.seq}`, "mute"] : c.ens ? ["ENS", "mute"] : undefined,
  });
  return steps;
}

function Clamp({ text, className = "" }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} className={`mt-1 w-full cursor-pointer text-left text-mx-muted hover:text-mx-soft ${open ? "block" : "line-clamp-2"} ${className}`}>
      {text}
    </button>
  );
}

function Opinions({ c }: { c: Cycle }) {
  return (
    <div className="mt-3 flex flex-col gap-2.5">
      <div className="grid gap-2 sm:grid-cols-2">
        {c.opinions.map((o) => {
          const followed = c.followed.includes(o.role);
          const detail = moveDetail(o.action, o.amountUsd, o.plan, o.stop);
          return (
            <div key={o.role} className={`rounded-[12px] border bg-mx-bg px-3 py-2.5 ${followed ? "border-[#3d5220]" : "border-mx-line"}`}>
              <div className="flex items-center gap-2.5">
                <Avatar role={o.role} size={26} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-mx-text">{ADV[o.role]?.name ?? cap(o.role)}</span>
                  <span className="mx-mono block truncate text-[11px] text-mx-muted">{advisorEns(o.role)}</span>
                </span>
                <span className="mx-num shrink-0 text-[13px] text-mx-soft" title="Confidence">
                  {Math.round(o.confidence * 100)}%
                </span>
              </div>
              <p className="mt-2 text-[13px] font-semibold text-mx-text">
                {verb(o.action, o.stop)}
                {detail && <span className="font-normal text-mx-soft"> {detail}</span>}
                {followed && <span className="ml-2 text-[12px] font-medium text-mx-lime">Followed</span>}
              </p>
              <Clamp text={o.reasoning} className="text-[13px] leading-normal" />
            </div>
          );
        })}
      </div>
      {c.x402.length > 0 && (
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12.5px] text-mx-muted">
          <span>Paid per opinion:</span>
          {c.x402.map((p) => (
            <a
              key={p.seat}
              href={p.url}
              target="_blank"
              rel="noreferrer"
              title={`${money(p.usd, 4)} USD, settled on ${p.unit === "HBAR" ? "Hedera testnet" : "Ethereum Sepolia"}`}
              className="inline-flex items-center gap-1 text-mx-soft transition-colors hover:text-mx-lime"
            >
              {cap(p.seat)}{" "}
              <span className="mx-mono text-mx-muted">
                {units(p.amount)} {p.unit}
              </span>
              <ArrowUpRight size={10} aria-hidden />
            </a>
          ))}
        </p>
      )}
    </div>
  );
}

function CycleCard({ a, sel, setSel, mine }: { a: Agent; mine: boolean } & Sel) {
  const cycles = a.cycles ?? [];
  const idx = Math.max(0, cycles.findIndex((x) => x.number === sel));
  const c = cycles[idx];
  if (!c)
    return (
      <section id="cycle" className="mx-card scroll-mt-6">
        <Head title="No cycle yet" />
        <p className="mt-2 text-[14px] leading-normal text-mx-soft">
          The runner checks this agent every 15 minutes and wakes the committee on its first check, then when its pace says so.
        </p>
      </section>
    );
  const steps = stepsOf(c, a.asset, mine);
  const s = cycleSummary(c, a.asset);
  return (
    <section id="cycle" aria-labelledby="cycle-title" className="mx-card flex scroll-mt-6 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <MoveIcon look={lookOf(c)} size={44} />
          <div className="min-w-0">
            <h2 id="cycle-title" className="text-[22px] font-bold leading-tight">
              Cycle #{c.number}
            </h2>
            <p className="mt-0.5 text-[13px] text-mx-muted">
              {idx === 0 ? "Latest" : "Earlier"} · {when(c.at)} · <span className={TONE_TEXT[s.tone]}>{s.pill}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="mr-1 text-[13px] text-mx-muted">
            {idx + 1} of {cycles.length}
          </span>
          {([1, -1] as const).map((d) => {
            const to = cycles[idx + d];
            return (
              <button
                key={d}
                type="button"
                onClick={() => to && setSel(to.number)}
                disabled={!to}
                aria-label={d > 0 ? "Earlier cycle" : "Later cycle"}
                className="grid size-9 cursor-pointer place-items-center rounded-full border border-mx-line text-mx-soft transition-colors hover:border-mx-edge hover:text-mx-text disabled:cursor-default disabled:opacity-35"
              >
                {d > 0 ? <CaretLeft size={15} weight="bold" /> : <CaretRight size={15} weight="bold" />}
              </button>
            );
          })}
        </div>
      </div>
      <ol key={c.number} className="flex flex-col">
        {steps.map((st, i) => {
          const Glyph = st.icon;
          const tone = st.pill?.[1] ?? "mute";
          const iconTone = tone === "mute" ? "text-mx-soft" : TONE_TEXT[tone];
          return (
            <li key={st.title} className="mx-step flex gap-3.5" style={{ ["--i" as string]: i }}>
              <div className="flex w-8 flex-col items-center">
                <div className={`grid size-8 shrink-0 place-items-center rounded-full border border-mx-line bg-mx-bg ${iconTone}`}>
                  <Glyph size={16} weight="duotone" aria-hidden />
                </div>
                {i < steps.length - 1 && <div className="min-h-2.5 w-px flex-1 bg-mx-line" />}
              </div>
              <div className="min-w-0 flex-1 pb-5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-[15px] font-semibold">{st.title}</span>
                  {st.pill && <span className={pillClass(st.pill[1])}>{st.pill[0]}</span>}
                </div>
                <div className="mt-1 text-[14px] leading-normal text-mx-soft">{st.detail}</div>
                {st.extra}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------- history, about, create

function History({ a, sel, pick, sticky }: { a: Agent; sel: number | null; pick: (n: number) => void; sticky: boolean }) {
  const cycles = a.cycles ?? [];
  const current = sel ?? cycles[0]?.number;
  const topic = cycles.find((c) => c.hcs)?.hcs ?? null;
  return (
    <section aria-labelledby="history" className={`mx-card flex flex-col gap-3 !p-4 sm:!p-5 ${sticky ? "sticky top-6" : ""}`}>
      <div className="px-1">
        <Head
          id="history"
          title="Every decision"
          help="Each time the committee met, newest first. Every meeting is written to a public record that nobody can change afterwards."
          note={
            topic ? (
              <Ext href={topic} className="mx-mono text-[12px]">
                HCS {topic.split("/").pop()}
              </Ext>
            ) : (
              plural(cycles.length, "cycle")
            )
          }
        />
      </div>
      {cycles.length === 0 && <p className="px-1 text-[13px] text-mx-muted">Nothing yet. Each cycle lands here with its result.</p>}
      <ul className={`-mx-1 flex flex-col gap-0.5 overflow-y-auto px-1 ${sticky ? "max-h-[calc(100dvh-150px)]" : "max-h-[520px]"}`}>
        {cycles.map((c) => {
          const s = cycleSummary(c, a.asset);
          const on = c.number === current;
          return (
            <li key={c.number}>
              <button
                type="button"
                onClick={() => pick(c.number)}
                aria-pressed={on}
                className={`flex w-full cursor-pointer items-center gap-3 rounded-[12px] px-2.5 py-2.5 text-left transition-colors ${on ? "bg-[#1f2228]" : "hover:bg-white/[0.03]"}`}
              >
                <MoveIcon look={lookOf(c)} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{s.what}</span>
                  <span className="mx-mono block truncate text-[11.5px] text-mx-muted">
                    #{c.number} · {when(c.at)}
                    {c.seq != null ? ` · seq ${c.seq}` : ""}
                  </span>
                </span>
                <span className={pillClass(s.tone)}>{s.pill}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function About({ a, mine }: { a: Agent; mine: boolean }) {
  const { address } = useConnection();
  const owner = isLive(a.live) ? a.live.owner : a.owner;
  const { data: ens } = useEnsName({ address: owner, chainId: sepolia.id });
  const rows: { k: string; v: React.ReactNode; help?: string }[] = [
    { k: "Owner", v: <span className={`mx-mono ${ens ? "text-mx-lime" : ""}`}>{ens ?? short(owner)}</span> },
    {
      k: "Identity",
      v: a.links.ens ? <Ext href={a.links.ens}>ERC-8004 #{a.agentId}</Ext> : `ERC-8004 #${a.agentId}`,
      help: "Its public ID on chain. Uniswap lowers its fee for having one, and its record follows it.",
    },
    {
      k: "Vault",
      v: (
        <Ext href={a.links.vault} className="mx-mono">
          {short(a.vault)}
        </Ext>
      ),
      help: "The contract that holds the money. Only the owner can take money out.",
    },
    { k: "Network", v: a.networkLabel },
    { k: "Invests in", v: a.asset },
    { k: "Profile", v: a.profile ? cap(a.profile) : "–", help: "Set by the owner's answers about risk. It decides the target share and the trade limits." },
    ...(a.policy
      ? [
          { k: "Per trade", v: `Up to $${money(a.policy.maxTradeUsd)}` },
          { k: "Per day", v: `Up to $${money(a.policy.dailyCapUsd)}` },
          { k: "Needs a signature", v: `Above $${money(a.policy.approvalAboveUsd)}`, help: "Trades bigger than this wait until the owner approves them with their wallet." },
          { k: "Price impact", v: `Max ${a.policy.maxImpactBps / 100}%`, help: "How far one trade may move the pool price. The Uniswap hook rejects anything bigger." },
        ]
      : []),
  ];
  return (
    <section aria-labelledby="about" className="mx-card flex flex-col gap-3">
      <Head id="about" title="About this agent" note={a.createdAt ? `Created ${dayOf(a.createdAt)}` : undefined} />
      <dl className="grid gap-x-8 sm:grid-cols-2">
        {rows.map((r) => (
          <div key={r.k} className="flex min-w-0 items-center justify-between gap-3 border-b border-mx-line py-2.5">
            <dt className="inline-flex shrink-0 items-center gap-1 text-[13px] text-mx-muted">
              {r.k}
              {r.help && <Help label={r.k}>{r.help}</Help>}
            </dt>
            <dd className="min-w-0 truncate text-right text-[13px] font-medium">{r.v}</dd>
          </div>
        ))}
      </dl>
      {!mine && !address && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <p className="text-[13px] text-mx-muted">Is this yours? Connect the owner&apos;s wallet to manage it.</p>
          <MxConnect className="mx-ghost mx-sm" />
        </div>
      )}
    </section>
  );
}

function CreateOwn() {
  return (
    <section className="relative overflow-hidden rounded-[16px] border border-mx-line bg-mx-card p-5">
      <div aria-hidden className="pointer-events-none absolute -bottom-20 -right-16 size-56 rounded-full bg-[radial-gradient(closest-side,rgb(182_242_90/0.1),transparent)]" />
      <h3 className="relative text-[18px] font-bold">Want an agent like this?</h3>
      <p className="relative mt-1.5 text-[14px] leading-normal text-mx-soft">Answer a few questions about risk, pick a committee and fund a vault with test dollars.</p>
      <Link href="/create" className="mx-btn mx-sm relative mt-4 w-full">
        Create your own
        <ArrowRight size={16} weight="bold" aria-hidden />
      </Link>
    </section>
  );
}

// ---------------------------------------------------------------- owner controls

function Controls({ a, v }: { a: Agent; v: LiveVault }) {
  const qc = useQueryClient();
  const chainId = CHAIN_ID[a.network];
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const n = Number(amount);
  const valid = n > 0 && Number.isFinite(n);
  const room = Math.max(0, v.budget.capUsd - v.budget.usd);
  const token = () => read<`0x${string}`>(chainId, { address: v.vault, abi: vaultAbi, functionName: "budgetToken" });

  async function run(key: string, fn: () => Promise<string>) {
    setBusy(key);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await fn() });
      await qc.invalidateQueries({ queryKey: ["agent"] });
    } catch (e) {
      setMsg({ ok: false, text: reason(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="controls" className="mx-card flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <MoveIcon look={{ icon: Wallet, tint: ["#1F2A1A", "#C6F27A"] }} size={36} />
        <div>
          <h3 id="controls" className="text-[18px] font-bold leading-tight">
            Your money
          </h3>
          <p className="text-[12.5px] text-mx-muted">Signed by your wallet on {a.networkLabel}</p>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {[
          { k: "Cash", v: v.cashUsd },
          { k: a.asset, v: v.assetUsd },
          { k: "Budget", v: v.budget.usd },
        ].map((x) => (
          <div key={x.k} className="min-w-0 rounded-[10px] bg-mx-bg px-2.5 py-2">
            <dt className="text-[12px] text-mx-muted">{x.k}</dt>
            <dd className="mx-num mt-0.5 truncate text-[14px]">{dollars(x.v)}</dd>
          </div>
        ))}
      </dl>
      <label htmlFor="amt" className="mx-well mx-field block transition-colors">
        <span className="text-[12.5px] text-mx-muted">Amount</span>
        <span className="mt-1 flex items-baseline gap-1.5">
          <input id="amt" className="mx-input min-w-0 flex-1" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          <span className="mx-num text-[18px] text-mx-muted">mUSD</span>
        </span>
      </label>
      <div className="grid grid-cols-3 gap-2">
        <button
          className="mx-btn mx-sm !px-2"
          disabled={!valid || !!busy}
          onClick={() =>
            run("add", async () => {
              const t = await token();
              await send(chainId, { address: t, abi: erc20Abi, functionName: "mint", args: [v.owner, parseUnits(amount, 6)] });
              await send(chainId, { address: t, abi: erc20Abi, functionName: "transfer", args: [v.vault, parseUnits(amount, 6)] });
              return `${money(n, 2)} test mUSD added to capital.`;
            })
          }
        >
          {busy === "add" ? "Adding" : "Add"}
        </button>
        <button
          className="mx-btn mx-ghost mx-sm !px-2"
          disabled={!valid || n > room || n > v.cashUsd || !!busy}
          onClick={() =>
            run("alloc", async () => {
              await send(chainId, { address: v.vault, abi: vaultAbi, functionName: "allocateBudget", args: [parseUnits(amount, 6)] });
              return `${money(n, 2)} mUSD moved from capital into the operating budget.`;
            })
          }
        >
          {busy === "alloc" ? "Moving" : "To budget"}
        </button>
        <button
          className="mx-btn mx-ghost mx-sm !px-2"
          disabled={!valid || n > v.cashUsd || !!busy}
          onClick={() =>
            run("out", async () => {
              const t = await token();
              await send(chainId, { address: v.vault, abi: vaultAbi, functionName: "withdraw", args: [t, v.owner, parseUnits(amount, 6)] });
              return `${money(n, 2)} mUSD sent to your wallet.`;
            })
          }
        >
          {busy === "out" ? "Sending" : "Withdraw"}
        </button>
      </div>
      <p className="text-[12px] leading-normal text-mx-muted">
        Add mints test mUSD into the vault. To budget moves cash to the advisors&apos; budget. Withdraw sends cash back to your wallet.
        {valid && n > room && ` The budget has room for ${money(room, 2)} mUSD more.`}
      </p>
      {msg && (
        <p role="status" className={`text-[13px] ${msg.ok ? "text-mx-lime" : "text-mx-bad"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}

function Pending({ a, v, mine }: { a: Agent; v: LiveVault; mine: boolean }) {
  const qc = useQueryClient();
  const chainId = CHAIN_ID[a.network];
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const n = v.pendingTrades.length;
  const who = mine ? "your" : "the owner’s";
  async function act(key: string, fn: "approveTrade" | "rejectTrade", id: number) {
    setBusy(key);
    setMsg(null);
    try {
      await send(chainId, { address: v.vault, abi: vaultAbi, functionName: fn, args: [BigInt(id)] });
      setMsg({ ok: true, text: fn === "approveTrade" ? "Trade approved and executed." : "Trade rejected." });
      await qc.invalidateQueries({ queryKey: ["agent"] });
    } catch (e) {
      setMsg({ ok: false, text: reason(e) });
    } finally {
      setBusy(null);
    }
  }
  return (
    <section aria-labelledby="pending" className={`mx-card flex flex-col gap-4 ${mine ? "!border-mx-warn/70" : ""}`}>
      <div className="flex items-center gap-3">
        <MoveIcon look={{ icon: Signature, tint: ["#3A2E16", "#F2C46B"] }} size={40} />
        <div className="min-w-0">
          <h3 id="pending" className="text-[18px] font-bold leading-tight">
            {n === 1 ? "1 trade waits" : `${n} trades wait`} for {who} signature
          </h3>
          <p className="mt-0.5 text-[13px] text-mx-muted">
            {a.policy ? `Above ${who} approval limit of $${money(a.policy.approvalAboveUsd)}. ` : ""}Nothing moves until {mine ? "you sign" : "the owner signs"}.
          </p>
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {v.pendingTrades.map((t) => (
          <li key={t.id} className="mx-well flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-3">
              <MoveIcon look={t.side === "buy" ? LOOK.buy : LOOK.sell} size={32} />
              <span>
                <span className="block text-[14px] font-semibold">
                  {cap(t.side)} <span className="mx-num">${money(t.amountUsd)}</span> of {a.asset}
                </span>
                <span className="block text-[12.5px] text-mx-muted">Proposed {ago(t.createdAt)}</span>
              </span>
            </span>
            {mine && (
              <span className="flex gap-2">
                <button className="mx-btn mx-sm" disabled={!!busy} onClick={() => act(`a${t.id}`, "approveTrade", t.id)}>
                  {busy === `a${t.id}` ? "Approving" : "Approve"}
                </button>
                <button className="mx-btn mx-ghost mx-sm" disabled={!!busy} onClick={() => act(`r${t.id}`, "rejectTrade", t.id)}>
                  {busy === `r${t.id}` ? "Rejecting" : "Reject"}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {msg && (
        <p role="status" className={`text-[13px] ${msg.ok ? "text-mx-lime" : "text-mx-bad"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
