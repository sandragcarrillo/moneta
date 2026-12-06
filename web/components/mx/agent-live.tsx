"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection, useEnsName } from "wagmi";
import { sepolia } from "wagmi/chains";
import { parseUnits } from "viem";
import { ArrowUpRight } from "@phosphor-icons/react";
import { api, isLive, type Agent, type Cycle, type Judged, type LiveVault, type SeatRecord } from "@/lib/api";
import { CHAIN_ID, erc20Abi, vaultAbi } from "@/lib/chain";
import { read, reason, send } from "@/lib/tx";
import { ago, short } from "@/lib/content";
import { ADV, advisorEns, band, cap, money, pctOf, pillClass, teamOf, type Tone } from "./data";
import { MxConnect } from "./shell";
import { Avatar } from "./setup";

export function AgentLive({ name }: { name: string }) {
  const { data, error } = useQuery({ queryKey: ["agent", name], queryFn: () => api.agent(name, 30), refetchInterval: 30_000 });
  const [net, setNet] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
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
  const a = data[Math.min(net, data.length - 1)];
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-all text-[34px] font-medium leading-tight tracking-[-0.02em]">{a.name ?? a.label}</h1>
          <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-mx-muted">
            <span>{a.networkLabel}</span>
            <span aria-hidden>·</span>
            <span>ERC-8004 #{a.agentId}</span>
            <span aria-hidden>·</span>
            <Ext href={a.links.vault}>Vault {short(a.vault)}</Ext>
            {a.links.ens && (
              <>
                <span aria-hidden>·</span>
                <Ext href={a.links.ens}>ENS</Ext>
              </>
            )}
          </p>
        </div>
        {data.length > 1 && (
          <Tabs
            label="Network"
            items={data.map((d) => d.networkLabel)}
            value={Math.min(net, data.length - 1)}
            set={(i) => {
              setNet(i);
              setSel(null);
            }}
          />
        )}
      </div>
      {isLive(a.live) && a.live.pendingTrades.length > 0 && <Pending a={a} v={a.live} />}
      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-4">
          {isLive(a.live) ? <Stats a={a} v={a.live} /> : <div className="mx-card text-[14px] text-mx-soft">Vault unavailable: {a.live.error}</div>}
          <Moves a={a} />
          <CycleCard a={a} sel={sel} setSel={setSel} />
          <TeamRecord a={a} />
        </div>
        <Investor a={a} sel={sel} setSel={setSel} />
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

function LiveSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy>
      <div className="mx-skel h-10 w-72" />
      <div className="flex flex-wrap gap-5">
        <div className="flex flex-[999_1_640px] flex-col gap-4">
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="mx-card !p-4">
                <div className="mx-skel h-3 w-20" />
                <div className="mx-skel mt-3 h-6 w-28" />
              </div>
            ))}
          </div>
          <div className="mx-card h-48" />
          <div className="mx-card h-96" />
        </div>
        <div className="mx-card h-96 flex-[1_1_320px]" />
      </div>
    </div>
  );
}

/** The daily caps reset at 00:00 UTC; say when that is for the owner and when the agent last traded. */
function todaySub(a: Agent, v: LiveVault) {
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  const at = reset.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const last = (a.cycles ?? []).find((c) => c.outcome === "executed" && (c.action === "buy" || c.action === "sell"));
  const sold = v.today.sellsUsd > 0 ? `Sold $${money(v.today.sellsUsd)} of $${money(v.today.sellCapUsd)}` : `Last trade ${last ? dayOf(last.at) : "none yet"}`;
  return `${sold} \u00b7 resets ${at}`;
}

function Stats({ a, v }: { a: Agent; v: LiveVault }) {
  const share = v.totalUsd > 0 ? v.assetUsd / v.totalUsd : 0;
  const team = a.team ? (teamOf(a.team.advisors)?.name ?? "Custom team") : "Team";
  const stats = [
    { k: "Capital", v: `${money(v.totalUsd, 2)} mUSD`, sub: `mUSD ${pctOf(1 - share)} · ${a.asset} ${pctOf(share)}` },
    { k: "Crypto band", v: a.policy ? band(a.policy.assetBand) : "—", sub: `${a.profile ? cap(a.profile) : "Profile"} · now ${pctOf(share)}` },
    { k: "Bought today", v: `$${money(v.today.buysUsd)} of $${money(v.today.buyCapUsd)}`, sub: todaySub(a, v) },
    { k: "Advisor budget", v: `${money(v.budget.usd, 2)} mUSD`, sub: `${team} · paid per opinion over x402` },
  ];
  return (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]">
      {stats.map((s) => (
        <div key={s.k} className="mx-card !p-4">
          <p className="mx-lbl">{s.k}</p>
          <p className="mx-num mt-1.5 text-[22px]">{s.v}</p>
          <p className="mt-1 text-[13px] text-mx-muted">{s.sub}</p>
        </div>
      ))}
    </div>
  );
}

function Moves({ a }: { a: Agent }) {
  const p = a.policy;
  if (!p) return null;
  const team = a.team ? (teamOf(a.team.advisors)?.name ?? "Custom team") : "";
  const moves = [
    { name: "Buy", rule: `Up to $${money(p.maxTradeUsd)} per trade and $${money(p.dailyCapUsd)} a day. Above $${money(p.approvalAboveUsd)} it waits for your signature.` },
    { name: "Sell", rule: `Same limits, paid in ${a.asset}. Brings crypto back inside the ${band(p.assetBand)} band when it drifts.` },
    { name: "Move profit to pool", rule: "Realized profit becomes full-range liquidity in the Moneta pool and earns its fees." },
    { name: "Pull from pool", rule: `Takes liquidity back to the vault when it sits above the ${band(p.lpBand)} pool band or the portfolio needs it.` },
    { name: "Hold", rule: "When the market did not move enough, the committee is not woken and nothing is spent." },
  ];
  return (
    <section className="mx-card flex flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2.5">
        <h3 className="text-[18px] font-bold">What your agent can do</h3>
        <span className="text-[13px] text-mx-muted">
          {cap(p.profile)} profile{team && ` · ${team}`}
        </span>
      </div>
      <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
        {moves.map((m) => (
          <div key={m.name} className="mx-well last:col-[1/-1]">
            <p className="text-[15px] font-semibold">{m.name}</p>
            <p className="mt-1 text-[13px] leading-[1.45] text-mx-soft">{m.rule}</p>
          </div>
        ))}
      </div>
      <p className="text-[13px] text-mx-muted">
        Trades: <b className="font-semibold text-mx-text">{a.asset} on {a.networkLabel}</b> · Max price impact {p.maxImpactBps / 100}%, enforced by MonetaHook
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- the team's record

const ENS_APP = "https://sepolia.app.ens.domains";
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function TeamRecord({ a }: { a: Agent }) {
  const { data } = useQuery({ queryKey: ["advisors"], queryFn: api.advisors, refetchInterval: 60_000 });
  if (!data || !a.team) return null;
  const seats = [...a.team.advisors, "director"].map((s) => data.seats.find((x) => x.seat === s)).filter((x): x is SeatRecord => !!x);
  return (
    <section className="mx-card flex flex-col gap-3.5" aria-labelledby="team-record">
      <div className="flex flex-wrap items-baseline justify-between gap-2.5">
        <h3 id="team-record" className="text-[18px] font-bold">
          Your team&apos;s record
        </h3>
        <Ext href={`https://sepolia.etherscan.io/address/${data.reputationRegistry}`} className="text-[13px]">
          ERC-8004 feedback
        </Ext>
      </div>
      <p className="max-w-[62ch] text-[13px] leading-normal text-mx-muted">
        Code checks every call against the price {data.horizonHours} hours later. Edge is how much better than doing nothing: 0 means it only said hold, below
        0 its trades lost money, above 0 they made it. An advisor under {signed(data.fireBelow - 50)} over its last {data.window} calls is fired and replaced by a new
        version that inherits the lessons.
      </p>
      <ul className="flex flex-col divide-y divide-mx-line">
        {seats.map((s) => (
          <SeatRow key={s.seat} s={s} bar={data.fireBelow} />
        ))}
      </ul>
    </section>
  );
}

/** −43, 0, +24: a real minus sign, and a plus so a gain reads as one. */
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : "0");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** "6 trades, 0 right · held 1" */
function judgedLine(j: Judged) {
  if (!j.calls) return "No marked calls yet";
  const trades = j.trades ? `${plural(j.trades, "trade")}, ${j.right} right` : "No trades";
  return j.stayedOut ? `${trades} \u00b7 held ${j.stayedOut}` : trades;
}

function SeatRow({ s, bar }: { s: SeatRecord; bar: number }) {
  const name = ADV[s.seat as keyof typeof ADV]?.name ?? cap(s.seat);
  const edge = s.judged.edge;
  const fireAt = bar - 50;
  const tone = edge == null || edge === 0 ? "bg-mx-soft" : edge > 0 ? "bg-mx-lime" : edge >= fireAt ? "bg-mx-warn" : "bg-mx-bad";
  const text = edge == null ? "text-mx-muted" : edge > 0 ? "text-mx-lime" : edge < fireAt ? "text-mx-bad" : "text-mx-soft";
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-3">
        <Avatar role={s.seat} size={30} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[15px] font-semibold">
            {name}
            <span className="mx-mono text-[12px] font-normal text-mx-muted">v{s.version}</span>
            <Ext href={`${ENS_APP}/${s.ens}`} className="mx-mono truncate text-[12px] font-normal">
              {s.ens}
            </Ext>
          </p>
          <div className="mt-1.5 flex items-center gap-2.5">
            <div
              className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-mx-line"
              role="img"
              aria-label={edge == null ? "No marked calls yet" : `Edge ${edge} against doing nothing`}
            >
              {edge != null && edge !== 0 && (
                <span
                  className={`absolute inset-y-0 rounded-full ${tone}`}
                  style={edge > 0 ? { left: "50%", width: `${edge}%` } : { left: `${50 + edge}%`, width: `${-edge}%` }}
                />
              )}
              <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-mx-soft/70" />
              <span aria-hidden className="absolute inset-y-0 w-px bg-mx-bad/70" style={{ left: `${50 + fireAt}%` }} />
            </div>
            <span className={`mx-num w-[44px] shrink-0 text-right text-[14px] font-semibold ${text}`}>{edge == null ? "\u2013" : signed(edge)}</span>
          </div>
          <p className="mt-1 text-[12.5px] text-mx-muted">{judgedLine(s.judged)}</p>
        </div>
      </div>
      {s.fired.map((f) => (
        <details key={f.version} className="group ml-[42px] rounded-xl border border-mx-line bg-mx-bg/40 px-3 py-2 text-[13px]">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-mx-soft marker:hidden">
            <span className={pillClass("bad")}>Fired</span>
            <span>
              v{f.version} on {dayOf(f.at)}: edge {signed(f.judged.edge ?? f.average - 50)}, {judgedLine(f.judged).toLowerCase()}
            </span>
            <span className="ml-auto text-mx-muted transition-transform group-open:rotate-90" aria-hidden>
              ›
            </span>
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

const verb = (action: string) => (action === "add_liquidity" ? "Move to pool" : action === "remove_liquidity" ? "Pull from pool" : cap(action));

function decisionLine(c: Cycle, asset: string) {
  const amt = money(c.amountUsd);
  if (c.action === "buy") return `Buy ${asset} with ${amt} mUSD.`;
  if (c.action === "sell") return `Sell ${amt} USD of ${asset}.`;
  if (c.action === "add_liquidity") return `Move ${amt} mUSD of profit to the pool.`;
  if (c.action === "remove_liquidity") return `Take ${amt} USD of liquidity out of the pool.`;
  return "Hold.";
}

/** One line and a pill for a cycle, for the history list. */
export function cycleSummary(c: Cycle, asset: string): { what: string; pill: string; tone: Tone } {
  const amt = `${money(c.amountUsd)} USD`;
  const hook = /MonetaHook/i.test(c.detail ?? "");
  switch (c.outcome) {
    case "executed":
      if (c.action === "remove_liquidity") return { what: `Pulled ${amt} from the pool`, pill: "Done", tone: "ok" };
      return c.action === "add_liquidity"
        ? { what: `Moved ${amt} of profit to pool`, pill: "Done", tone: "ok" }
        : { what: `${c.action === "buy" ? "Bought" : "Sold"} ${amt} of ${asset}`, pill: "Done", tone: "ok" };
    case "queued":
      return { what: `${verb(c.action)} ${amt} waits for you`, pill: "Waiting", tone: "warn" };
    case "vetoed":
      return { what: `${verb(c.action)} vetoed by Risk`, pill: "Veto", tone: "warn" };
    case "blocked_by_guard":
      return { what: `${verb(c.action)} stopped by your limits`, pill: "Blocked", tone: "bad" };
    case "failed":
      return { what: `${verb(c.action)} ${hook ? "reverted by the hook" : "failed"}`, pill: hook ? "Blocked" : "Failed", tone: "bad" };
    default:
      return { what: "Hold, nothing worth doing", pill: "Hold", tone: "mute" };
  }
}

interface Step {
  title: string;
  detail: React.ReactNode;
  pill?: [string, Tone];
  extra?: React.ReactNode;
}

/** x402 amounts are tiny: 4 decimals under 0.1, 2 above; mUSD opinions can be under a tenth of a cent. */
const units = (n: number) => (n < 0.001 ? n.toFixed(6) : n < 0.1 ? n.toFixed(4) : n.toFixed(2));

function stepsOf(c: Cycle, asset: string): Step[] {
  const acted = c.action !== "hold" && c.action !== "none";
  const paid = c.x402.reduce((s, p) => s + p.amount, 0);
  const unit = c.x402[0]?.unit ?? "HBAR";
  const steps: Step[] = [];
  steps.push({
    title: "Snapshot",
    detail: `${c.portfolioUsd != null ? `Portfolio at ${money(c.portfolioUsd, 2)} mUSD. ` : ""}Balances, pool price, market price and 7-day history read.`,
  });
  steps.push({
    title: "Committee",
    detail: c.opinions.length
      ? `${c.opinions.length} advisors answered in parallel.${c.x402.length ? ` Each opinion bought over x402: ${units(paid)} ${unit} ${unit === "HBAR" ? "on Hedera" : "on Sepolia"} in total.` : ""}`
      : "No advisor answered this cycle.",
    extra: c.opinions.length > 0 && <Opinions c={c} />,
  });
  steps.push({
    title: "Director",
    detail: (
      <>
        <span className="text-mx-text">{decisionLine(c, asset)}</span>
        {c.followed.length > 0 && <span className="text-mx-muted"> Followed {c.followed.map((r) => ADV[r as keyof typeof ADV]?.name ?? r).join(", ")}.</span>}
        {c.reasoning && <Clamp text={c.reasoning} />}
      </>
    ),
    pill: ["Decided", "mute"],
  });
  steps.push(
    c.risk
      ? { title: "Risk", detail: c.risk.reasoning, pill: c.risk.approve ? ["Approved", "ok"] : ["Vetoed", "warn"] }
      : { title: "Risk", detail: acted ? "Not consulted." : "Not asked: the Director held.", pill: ["Skipped", "mute"] },
  );
  const ordered = ["executed", "queued", "failed"].includes(c.outcome);
  steps.push(
    c.outcome === "blocked_by_guard"
      ? { title: "Code guard", detail: c.detail ?? "Outside your limits.", pill: ["Blocked", "bad"] }
      : ordered
        ? c.guardNotes.length
          ? { title: "Code guard", detail: c.guardNotes.join(" "), pill: ["Clipped", "warn"] }
          : { title: "Code guard", detail: "Within your per-trade and daily limits.", pill: ["Passed", "ok"] }
        : { title: "Code guard", detail: "Nothing to check, no order.", pill: ["Skipped", "mute"] },
  );
  const hook = /MonetaHook/i.test(c.detail ?? "");
  steps.push(
    c.outcome === "executed"
      ? { title: "Execution", detail: <>Vault signed the swap: {c.detail}. {c.tx && <Ext href={c.tx} className="mx-link">See the transaction</Ext>}</>, pill: ["Executed", "ok"] }
      : c.outcome === "queued"
        ? { title: "Execution", detail: c.detail ?? "Waiting for your approval.", pill: ["Waiting", "warn"] }
        : c.outcome === "failed"
          ? { title: "Execution", detail: <>{c.detail} {c.tx && <Ext href={c.tx} className="mx-link">Transaction</Ext>}</>, pill: [hook ? "Reverted" : "Failed", "bad"] }
          : { title: "Execution", detail: "No transaction sent.", pill: ["None", "mute"] },
  );
  steps.push({
    title: "Logged",
    detail: (
      <>
        Opinions, decision and result written to {c.hcs ? "the Hedera Consensus Service" : "the agent's ENS record"}.
        {c.chargeUsd > 0 && ` The budget reimbursed the agent ${money(c.chargeUsd, 4)} USD.`}
        <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {c.hcs && <Ext href={c.hcs} className="mx-link">HCS message</Ext>}
          {c.ens && <Ext href={c.ens} className="mx-link">ENS record</Ext>}
          {c.paidTx && <Ext href={c.paidTx} className="mx-link">Reimbursement</Ext>}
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
    <div className="mt-2.5 flex flex-col gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {c.opinions.map((o) => {
          const followed = c.followed.includes(o.role);
          return (
            <div key={o.role} className={`rounded-[10px] border bg-mx-bg px-3 py-2.5 ${followed ? "border-[#3d5220]" : "border-mx-line"}`}>
              <p className="mx-mono flex items-center justify-between gap-2 text-[12px] text-mx-lime">
                <span className="truncate">{advisorEns(o.role)}</span>
                <span className="shrink-0 text-mx-muted">{Math.round(o.confidence * 100)}%</span>
              </p>
              <p className="mt-1 text-[13px] font-semibold text-mx-text">
                {verb(o.action)}
                {o.amountUsd > 0 && ` ${money(o.amountUsd)} USD`}
                {followed && <span className="ml-2 text-[11px] font-semibold text-mx-lime">followed</span>}
              </p>
              <Clamp text={o.reasoning} className="text-[13px] leading-normal" />
            </div>
          );
        })}
      </div>
      {c.x402.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Opinions bought over x402">
          {c.x402.map((p) => (
            <li key={p.seat}>
              <a
                href={p.url}
                target="_blank"
                rel="noreferrer"
                title={`${money(p.usd, 4)} USD, settled on ${p.unit === "HBAR" ? "Hedera testnet" : "Ethereum Sepolia"}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-mx-edge px-2.5 py-1 text-[12px] text-mx-soft transition-colors hover:border-mx-lime hover:text-mx-lime"
              >
                {cap(p.seat)} <span className="mx-mono text-mx-muted">{units(p.amount)} {p.unit}</span>
                <ArrowUpRight size={10} aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Sel = { sel: number | null; setSel: (n: number) => void };

function CycleCard({ a, sel, setSel }: { a: Agent } & Sel) {
  const cycles = a.cycles ?? [];
  const c = cycles.find((x) => x.number === sel) ?? cycles[0];
  if (!c)
    return (
      <section className="mx-card">
        <p className="mx-lbl">Live</p>
        <h2 className="mt-1 text-[26px] font-bold">No cycle yet</h2>
        <p className="mt-2 text-[14px] leading-normal text-mx-soft">
          The runner checks this agent every 15 minutes and wakes the committee on its first check, then when its pace says so.
        </p>
      </section>
    );
  const steps = stepsOf(c, a.asset);
  return (
    <section className="mx-card flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="mx-lbl">{c === cycles[0] ? "Live" : "Earlier"}</p>
          <h2 className="mt-1 text-[26px] font-bold">
            Cycle #{c.number} <span className="font-ui text-[14px] font-medium text-mx-muted">{ago(c.at)}</span>
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {cycles.slice(0, 4).map((x) => (
            <button key={x.number} type="button" className="mx-chip" data-pick={x.number === c.number} aria-pressed={x.number === c.number} onClick={() => setSel(x.number)}>
              #{x.number}
            </button>
          ))}
        </div>
      </div>
      <ol key={c.number} className="flex flex-col">
        {steps.map((s, i) => (
          <li key={s.title} className="mx-step flex gap-3.5" style={{ ["--i" as string]: i }}>
            <div className="flex w-7 flex-col items-center">
              <div className="grid size-7 shrink-0 place-items-center rounded-full bg-mx-lime text-[13px] font-semibold text-mx-bg">{i + 1}</div>
              {i < steps.length - 1 && <div className="min-h-2.5 w-0.5 flex-1 bg-mx-line" />}
            </div>
            <div className="min-w-0 flex-1 pb-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-[15px] font-semibold">{s.title}</span>
                {s.pill && <span className={pillClass(s.pill[1])}>{s.pill[0]}</span>}
              </div>
              <div className="mt-1 text-[14px] leading-normal text-mx-soft">{s.detail}</div>
              {s.extra}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------- investor panel

function Investor({ a, sel, setSel }: { a: Agent } & Sel) {
  const owner = isLive(a.live) ? a.live.owner : a.owner;
  const { data: ens } = useEnsName({ address: owner, chainId: sepolia.id });
  const [tab, setTab] = useState(0);
  const cycles = a.cycles ?? [];
  const current = sel ?? cycles[0]?.number;
  const topic = cycles.find((c) => c.hcs)?.hcs ?? null;
  const team = a.team ? (teamOf(a.team.advisors)?.name ?? "Custom team") : "—";
  const v = isLive(a.live) ? a.live : null;

  return (
    <aside aria-label="Investor panel" className="mx-card flex min-w-0 max-w-full flex-[1_1_320px] flex-col gap-4 lg:sticky lg:top-6 lg:max-w-[380px]">
      <div className="flex items-center gap-3">
        <div aria-hidden className="mx-head grid size-11 shrink-0 place-items-center rounded-full border border-mx-lime bg-[#23300F] text-[18px] font-bold text-mx-lime">
          {ens ? ens.charAt(0).toUpperCase() : <span className="text-[14px]">0x</span>}
        </div>
        <div className="min-w-0">
          <p className="mx-lbl">Investor</p>
          <p className="mx-mono mt-0.5 truncate text-[16px] font-medium">{ens ?? short(owner)}</p>
          {ens && <p className="mx-mono mt-0.5 text-[12px] text-mx-muted">{short(owner)}</p>}
        </div>
      </div>
      <Tabs label="Investor panel" items={["History", "Account"]} value={tab} set={setTab} />

      {tab === 0 ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[14px] font-semibold">Every decision, public</span>
            {topic && (
              <a className="mx-link mx-mono text-[12px]" href={topic} target="_blank" rel="noreferrer">
                HCS {topic.split("/").pop()}
              </a>
            )}
          </div>
          {cycles.length === 0 && <p className="text-[13px] text-mx-muted">Nothing yet. Each cycle lands here with its result.</p>}
          <ul className="flex max-h-[560px] flex-col gap-2 overflow-y-auto pr-0.5">
            {cycles.map((c) => {
              const s = cycleSummary(c, a.asset);
              const on = c.number === current;
              return (
                <li key={c.number}>
                  <button
                    type="button"
                    onClick={() => setSel(c.number)}
                    aria-pressed={on}
                    className={`flex w-full cursor-pointer flex-col gap-1 rounded-[12px] border px-3.5 py-3 text-left transition-colors ${on ? "border-mx-edge bg-[#1b1e23]" : "border-mx-line hover:border-mx-edge"}`}
                  >
                    <span className="flex justify-between gap-2">
                      <span className="text-[14px] font-semibold">
                        #{c.number} {s.what}
                      </span>
                      <span className={`${pillClass(s.tone)} shrink-0 self-start`}>{s.pill}</span>
                    </span>
                    <span className="mx-mono text-[12px] text-mx-muted">
                      {c.seq != null ? `seq ${c.seq} · ` : ""}
                      {new Date(c.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <dl className="flex flex-col gap-2.5">
            <Row k="Investor ENS" v={ens ?? "None set"} mono lime={!!ens} />
            <Row k="Agent" v={a.name ?? a.label} mono />
            <Row k="Agent identity" v={`ERC-8004 #${a.agentId}`} />
            <Row k="Network" v={a.networkLabel} />
            <Row k="Profile" v={a.profile ? cap(a.profile) : "—"} />
            <Row k="Team" v={team} />
            <Row k="Models" v={a.team ? (a.team.tier === "pro" ? "Pro · Sonnet" : "Standard · Haiku") : "—"} />
            <Row k="Pace" v={a.team ? cap(a.team.pace) : "—"} />
            <Row k="Invests in" v={a.asset} />
          </dl>
          {v && <Fee v={v} />}
          {v && <Funds a={a} v={v} />}
        </div>
      )}
    </aside>
  );
}

function Row({ k, v, mono, lime }: { k: string; v: string; mono?: boolean; lime?: boolean }) {
  return (
    <div className="flex justify-between gap-3 border-b border-mx-line pb-2.5">
      <dt className="text-[13px] text-mx-muted">{k}</dt>
      <dd className={`min-w-0 truncate text-right text-[13px] ${mono ? "mx-mono" : "font-semibold"} ${lime ? "text-mx-lime" : ""}`}>{v}</dd>
    </div>
  );
}

function Fee({ v }: { v: LiveVault }) {
  const f = v.fee;
  const p = (x: number) => `${x.toFixed(2)}%`;
  const parts: [string, { pct: number; applies: boolean }][] = [
    ["ERC-8004", f.identity],
    ["volume", f.volume],
    ["liquidity", f.liquidity],
  ];
  const on = parts.filter(([, d]) => d.applies && d.pct > 0);
  const off = parts.filter(([, d]) => !d.applies && d.pct > 0);
  return (
    <div className="mx-well">
      <p className="mx-lbl">Swap fee for this agent</p>
      <p className="mt-1.5 text-[13px] leading-[1.6] text-mx-soft">
        {p(f.basePct)} base
        {on.map(([n, d]) => ` − ${p(d.pct)} ${n}`)} = <b className="text-mx-lime">{p(f.nowPct)}</b>
      </p>
      {off.length > 0 && <p className="mt-1 text-[12px] text-mx-muted">Not earned yet: {off.map(([n, d]) => `${n} (−${p(d.pct)})`).join(", ")}.</p>}
    </div>
  );
}

function Funds({ a, v }: { a: Agent; v: LiveVault }) {
  const { address } = useConnection();
  const qc = useQueryClient();
  const owner = !!address && address.toLowerCase() === v.owner.toLowerCase();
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

  if (!owner)
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-[13px] text-mx-muted">Connect the owner&apos;s wallet to move funds in and out.</p>
        <MxConnect className="mx-ghost w-full" />
      </div>
    );
  return (
    <div className="flex flex-col gap-2.5">
      <label htmlFor="amt" className="mx-well mx-field block transition-colors">
        <span className="mx-lbl">Amount</span>
        <span className="mt-1.5 flex items-baseline gap-1.5">
          <input id="amt" className="mx-input min-w-0 flex-1" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          <span className="mx-num text-[22px]">mUSD</span>
        </span>
      </label>
      <div className="flex gap-2.5">
        <button
          className="mx-btn mx-ghost mx-sm flex-1"
          disabled={!valid || n > room || n > v.cashUsd || !!busy}
          onClick={() =>
            run("alloc", async () => {
              await send(chainId, { address: v.vault, abi: vaultAbi, functionName: "allocateBudget", args: [parseUnits(amount, 6)] });
              return `${money(n, 2)} mUSD moved from capital into the advisor budget.`;
            })
          }
        >
          {busy === "alloc" ? "Moving" : "To budget"}
        </button>
        <button
          className="mx-btn mx-ghost mx-sm flex-1"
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
          {busy === "add" ? "Adding" : "Add capital"}
        </button>
        <button
          className="mx-btn mx-ghost mx-sm flex-1"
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
      {valid && n > room && <p className="text-[12px] text-mx-muted">The budget has room for {money(room, 2)} mUSD more.</p>}
      {msg && <p className={`text-[13px] ${msg.ok ? "text-mx-lime" : "text-mx-bad"}`}>{msg.text}</p>}
    </div>
  );
}

function Pending({ a, v }: { a: Agent; v: LiveVault }) {
  const { address } = useConnection();
  const qc = useQueryClient();
  const owner = !!address && address.toLowerCase() === v.owner.toLowerCase();
  const chainId = CHAIN_ID[a.network];
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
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
    <section className="mx-card flex flex-col gap-3 !border-mx-warn">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[18px] font-bold">Waiting for you</h3>
        <span className="text-[13px] text-mx-muted">Above your approval threshold. Nothing moves until you sign.</span>
      </div>
      <ul className="flex flex-col gap-2">
        {v.pendingTrades.map((t) => (
          <li key={t.id} className="mx-well flex flex-wrap items-center justify-between gap-3">
            <span className="text-[14px]">
              <b className="font-semibold">{cap(t.side)}</b> <span className="mx-num">{money(t.amountUsd)} USD</span>
              <span className="ml-2 text-[12px] text-mx-muted">{ago(t.createdAt)}</span>
            </span>
            {owner ? (
              <span className="flex gap-2">
                <button className="mx-btn mx-sm" disabled={!!busy} onClick={() => act(`a${t.id}`, "approveTrade", t.id)}>
                  {busy === `a${t.id}` ? "Approving" : "Approve"}
                </button>
                <button className="mx-btn mx-ghost mx-sm" disabled={!!busy} onClick={() => act(`r${t.id}`, "rejectTrade", t.id)}>
                  Reject
                </button>
              </span>
            ) : (
              <span className="text-[12px] text-mx-muted">Only the owner can approve</span>
            )}
          </li>
        ))}
      </ul>
      {msg && <p className={`text-[13px] ${msg.ok ? "text-mx-lime" : "text-mx-bad"}`}>{msg.text}</p>}
    </section>
  );
}

