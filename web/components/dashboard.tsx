"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { ArrowUpRight, Check, X } from "@phosphor-icons/react";
import { parseUnits } from "viem";
import { api, isLive, type Agent, type LiveVault } from "@/lib/api";
import { CHAIN_ID, erc20Abi, vaultAbi } from "@/lib/chain";
import { send, read, reason } from "@/lib/tx";
import { ADVISOR_NAME, PROFILE_LINE, ago, pct, short, usd } from "@/lib/content";
import { Acta, ActaSkeleton } from "./acta";
import { Offline, NetworkChip } from "./live";
import { Seal } from "./seal";
import { ConnectButton } from "./connect";

export function Dashboard({ name }: { name: string }) {
  const { data, error } = useQuery({ queryKey: ["agent", name], queryFn: () => api.agent(name, 20), refetchInterval: 30_000 });
  const [tab, setTab] = useState(0);
  if (error) return <Offline />;
  if (!data) return <ActaSkeleton />;
  if (!data.length)
    return (
      <div className="panel p-8">
        <h1 className="display text-[32px]">No agent called {name}</h1>
        <p className="mt-2 text-ink-2">
          A new agent shows up here a minute after its vault is created, once it has its ENS name. <Link className="btn-line" href="/agents">See all agents</Link>
        </p>
      </div>
    );
  const a = data[Math.min(tab, data.length - 1)];
  return (
    <div>
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex min-w-0 items-center gap-5 md:gap-7">
          <Seal seed={a.name ?? a.vault} size={96} layers={3} detail={80} />
          <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
            <NetworkChip label={a.networkLabel} />
            <span>Investor agent · ERC-8004 #{a.agentId}</span>
          </p>
          <h1 className="display mt-3 break-all text-[clamp(2.4rem,5.4vw,4.6rem)]">{a.name ?? a.label}</h1>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-ink-2">
            <span>
              Owner <span className="num">{short(a.owner)}</span>
            </span>
            {a.links.ens && <Ext href={a.links.ens}>ENS profile</Ext>}
            <Ext href={a.links.vault}>Vault</Ext>
            {a.links.created && <Ext href={a.links.created}>Created</Ext>}
          </p>
          </div>
        </div>
        {data.length > 1 && (
          <div className="flex rounded-full bg-wash p-1" role="tablist">
            {data.map((d, i) => (
              <button
                key={d.network}
                role="tab"
                aria-selected={i === tab}
                onClick={() => setTab(i)}
                className={`rounded-full px-4 py-2 text-[14px] transition-colors ${i === tab ? "bg-paper text-ink shadow-[0_0_0_1px_var(--rule),0_2px_6px_-3px_rgb(var(--shade)/0.3)]" : "text-ink-2 hover:text-ink"}`}
              >
                {d.networkLabel}
              </button>
            ))}
          </div>
        )}
      </header>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          {isLive(a.live) ? <Portfolio a={a} v={a.live} /> : <div className="panel p-6 text-ink-2">Vault unavailable: {a.live.error}</div>}
          {isLive(a.live) && a.live.pendingTrades.length > 0 && <Pending a={a} v={a.live} />}
          <section>
            <h2 className="display mb-4 text-[28px]">Decisions</h2>
            {a.cycles?.length ? (
              <div className="space-y-5">
                {a.cycles.map((c) => (
                  <Acta key={c.at} cycle={c} compact />
                ))}
              </div>
            ) : (
              <div className="panel p-6 text-ink-2">
                No committee cycle yet. The runner checks this agent every 15 minutes and wakes the committee on its first check, then when its pace says so.
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <Team a={a} />
          {isLive(a.live) && <Budget a={a} v={a.live} />}
          {a.policy && <Limits a={a} />}
        </aside>
      </div>
    </div>
  );
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 hover:text-verdigris">
      {children}
      <ArrowUpRight size={12} aria-hidden />
    </a>
  );
}

function Portfolio({ a, v }: { a: Agent; v: LiveVault }) {
  const share = v.totalUsd > 0 ? v.assetUsd / v.totalUsd : 0;
  const band = a.policy?.assetBand;
  return (
    <section className="panel p-6 md:p-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="label">Portfolio</p>
          <p className="num mt-1 text-[clamp(2.2rem,4.4vw,3.2rem)] leading-none tracking-[-0.03em]">
            {usd(v.totalUsd)} <span className="text-[0.45em] text-ink-3">USD</span>
          </p>
        </div>
        <p className="num text-[13px] text-ink-2 sm:text-right">
          1 {a.asset} = {v.price < 1 ? v.price.toFixed(5) : usd(v.price)} USD
          <span className="label block">pool price</span>
        </p>
      </div>

      <History a={a} />

      <div className="mt-7">
        <div className="relative h-3 overflow-hidden rounded-full bg-[var(--rule)]">
          <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--verdigris)] transition-[width] duration-500" style={{ width: `${Math.min(100, share * 100)}%` }} />
        </div>
        {band && (
          <div className="relative mt-1.5 h-4">
            <span
              className="absolute top-0 h-1.5 rounded-full border-x border-b border-[var(--ink-3)]"
              style={{ left: `${band[0] * 100}%`, width: `${(band[1] - band[0]) * 100}%` }}
              aria-hidden
            />
            <span className="label absolute top-1.5" style={{ left: `${band[0] * 100}%` }}>
              target {pct(band[0])} to {pct(band[1])} in {a.asset}
            </span>
          </div>
        )}
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-4 border-t rule pt-5 sm:grid-cols-3">
        <Stat k="Dollars" v={`${usd(v.cashUsd)} USD`} />
        <Stat k={a.asset} v={`${v.asset.toLocaleString("en-US", { maximumFractionDigits: 4 })}`} sub={`${usd(v.assetUsd)} USD`} />
        <Stat k={`In ${a.asset}`} v={pct(share)} />
      </dl>
    </section>
  );
}

/** Portfolio value at each committee cycle, oldest to newest. */
function History({ a }: { a: Agent }) {
  const pts = (a.cycles ?? [])
    .filter((c) => c.portfolioUsd != null)
    .map((c) => ({ t: +new Date(c.at), v: c.portfolioUsd! }))
    .sort((x, y) => x.t - y.t);
  if (pts.length < 2) return null;
  const W = 600;
  const H = 120;
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const lo = Math.min(...pts.map((p) => p.v));
  const hi = Math.max(...pts.map((p) => p.v));
  const pad = (hi - lo) * 0.15 || hi * 0.01 || 1;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v: number) => H - ((v - (lo - pad)) / (hi + pad - (lo - pad))) * H;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
  const change = pts[pts.length - 1].v - pts[0].v;
  return (
    <figure className="mt-6">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-28 w-full overflow-visible" role="img" aria-label={`Portfolio across ${pts.length} cycles`}>
        <defs>
          <linearGradient id="hist" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--verdigris)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--verdigris)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line}L${W} ${H}L0 ${H}Z`} fill="url(#hist)" />
        <path d={line} fill="none" stroke="var(--verdigris)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <figcaption className="label mt-2 flex justify-between">
        <span>
          {pts.length} cycles since {new Date(t0).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
        </span>
        <span className="num">
          {usd(pts[0].v, 0)} → <span className={change >= 0 ? "text-verdigris" : "text-rust"}>{usd(pts[pts.length - 1].v, 0)} USD</span>
        </span>
      </figcaption>
    </figure>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div>
      <dt className="label">{k}</dt>
      <dd className="num mt-1 text-[16px]">{v}</dd>
      {sub && <dd className="num text-[12.5px] text-ink-3">{sub}</dd>}
    </div>
  );
}

function useOwner(v: LiveVault) {
  const { address } = useConnection();
  return !!address && address.toLowerCase() === v.owner.toLowerCase();
}

function useAction(a: Agent) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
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
  return { busy, msg, run, chainId: CHAIN_ID[a.network] };
}

function Pending({ a, v }: { a: Agent; v: LiveVault }) {
  const owner = useOwner(v);
  const { busy, msg, run, chainId } = useAction(a);
  return (
    <section className="panel border-l-4 border-[var(--amber)] p-6">
      <h2 className="display text-[24px]">Waiting for you</h2>
      <p className="mt-1 text-[14px] text-ink-2">These trades are above your approval threshold. Nothing moves until you approve.</p>
      <ul className="mt-4 divide-y divide-[var(--rule)]">
        {v.pendingTrades.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span>
              <span className={`font-medium ${t.side === "buy" ? "text-verdigris" : "text-rust"}`}>{t.side}</span>{" "}
              <span className="num">{usd(t.amountUsd, 0)} USD</span>
              <span className="label ml-2">{ago(t.createdAt)}</span>
            </span>
            {owner ? (
              <span className="flex gap-2">
                <button
                  className="btn-accent h-9"
                  disabled={!!busy}
                  onClick={() => run(`a${t.id}`, async () => (await send(chainId, { address: v.vault, abi: vaultAbi, functionName: "approveTrade", args: [BigInt(t.id)] }), "Trade approved and executed."))}
                >
                  <Check size={15} aria-hidden /> {busy === `a${t.id}` ? "Approving" : "Approve"}
                </button>
                <button
                  className="btn-ghost h-9"
                  disabled={!!busy}
                  onClick={() => run(`r${t.id}`, async () => (await send(chainId, { address: v.vault, abi: vaultAbi, functionName: "rejectTrade", args: [BigInt(t.id)] }), "Trade rejected."))}
                >
                  <X size={15} aria-hidden /> Reject
                </button>
              </span>
            ) : (
              <span className="label">Only the owner can approve</span>
            )}
          </li>
        ))}
      </ul>
      {msg && <p className={`mt-3 text-[13.5px] ${msg.ok ? "text-verdigris" : "text-rust"}`}>{msg.text}</p>}
    </section>
  );
}

function Team({ a }: { a: Agent }) {
  if (!a.team) return null;
  return (
    <section className="panel p-6">
      <p className="label">Team</p>
      <p className="mt-1 text-[15px]">
        <span className="capitalize">{a.profile}</span> profile · <span className="capitalize">{a.team.tier}</span> · <span className="capitalize">{a.team.pace}</span> pace
      </p>
      {a.profile && <p className="mt-1 text-[13.5px] text-ink-2">{PROFILE_LINE[a.profile]}</p>}
      <ul className="mt-4 flex flex-wrap gap-2">
        {a.team.advisors.map((r) => (
          <li key={r} className="rounded-full bg-wash px-3 py-1 text-[13px]">
            {ADVISOR_NAME[r] ?? r}
          </li>
        ))}
        <li className="rounded-full px-3 py-1 text-[13px] text-ink-3 shadow-[inset_0_0_0_1px_var(--rule-strong)]">Director</li>
        <li className="rounded-full px-3 py-1 text-[13px] text-ink-3 shadow-[inset_0_0_0_1px_var(--rule-strong)]">Risk</li>
      </ul>
      <p className="label mt-4">{a.team.paceLabel}</p>
    </section>
  );
}

function Budget({ a, v }: { a: Agent; v: LiveVault }) {
  const owner = useOwner(v);
  const { busy, msg, run, chainId } = useAction(a);
  const [amount, setAmount] = useState("5");
  const b = v.budget;
  const room = Math.max(0, b.capUsd - b.usd);
  const n = Number(amount);
  const valid = n > 0 && Number.isFinite(n);

  const usdToken = () => read<`0x${string}`>(chainId, { address: v.vault, abi: vaultAbi, functionName: "budgetToken" });
  return (
    <section className="panel p-6">
      <p className="label">Operating budget</p>
      <p className="num mt-1 text-[28px] leading-none">
        {usd(b.usd)} <span className="text-[14px] text-ink-3">of {usd(b.capUsd, 0)} USD</span>
      </p>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[var(--rule)]">
        <div className="h-full rounded-full bg-ink-2" style={{ width: `${Math.min(100, (b.usd / b.capUsd) * 100)}%` }} />
      </div>
      <dl className="mt-4 space-y-1.5 text-[13.5px]">
        <Row k="Paid to advisors so far" v={`${usd(b.totalChargedUsd, 4)} USD`} />
        <Row k="Most a cycle can cost" v={`${usd(b.maxChargePerCycleUsd)} USD`} />
      </dl>
      <p className="mt-3 text-[13px] leading-relaxed text-ink-3">
        The budget pays the advisors per cycle. When it falls under a fifth of the cap, the agent tops it up from realized profit. The contract never lets it go past the cap.
      </p>

      {owner ? (
        <div className="mt-5 border-t rule pt-5">
          <label className="label" htmlFor="amt">
            Amount in USD
          </label>
          <input id="amt" className="input num mt-1.5" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          <div className="mt-3 grid gap-2">
            <button
              className="btn-ink"
              disabled={!valid || n > room || n > v.cashUsd || !!busy}
              onClick={() =>
                run("alloc", async () => {
                  await send(chainId, { address: v.vault, abi: vaultAbi, functionName: "allocateBudget", args: [parseUnits(amount, 6)] });
                  return `${usd(n)} USD moved from capital into the budget.`;
                })
              }
            >
              {busy === "alloc" ? "Moving" : "Move capital into the budget"}
            </button>
            <button
              className="btn-ghost"
              disabled={!valid || !!busy}
              onClick={() =>
                run("add", async () => {
                  const token = await usdToken();
                  await send(chainId, { address: token, abi: erc20Abi, functionName: "mint", args: [v.owner, parseUnits(amount, 6)] });
                  await send(chainId, { address: token, abi: erc20Abi, functionName: "transfer", args: [v.vault, parseUnits(amount, 6)] });
                  return `${usd(n)} test USD added to the vault's capital.`;
                })
              }
            >
              {busy === "add" ? "Adding" : "Add test dollars to capital"}
            </button>
            <button
              className="btn-ghost"
              disabled={!valid || n > v.cashUsd || !!busy}
              onClick={() =>
                run("out", async () => {
                  const token = await usdToken();
                  await send(chainId, { address: v.vault, abi: vaultAbi, functionName: "withdraw", args: [token, v.owner, parseUnits(amount, 6)] });
                  return `${usd(n)} USD sent to your wallet.`;
                })
              }
            >
              {busy === "out" ? "Withdrawing" : "Withdraw dollars"}
            </button>
          </div>
          {valid && n > room && <p className="label mt-2">The budget has room for {usd(room)} USD more.</p>}
          {msg && <p className={`mt-3 text-[13.5px] ${msg.ok ? "text-verdigris" : "text-rust"}`}>{msg.text}</p>}
        </div>
      ) : (
        <div className="mt-5 flex items-center justify-between gap-3 border-t rule pt-5">
          <p className="text-[13px] text-ink-3">Connect the owner&apos;s wallet to manage funds.</p>
          <ConnectButton className="h-9" />
        </div>
      )}
    </section>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-2">{k}</dt>
      <dd className="num">{v}</dd>
    </div>
  );
}

function Limits({ a }: { a: Agent }) {
  const p = a.policy!;
  return (
    <section className="panel p-6">
      <p className="label">Limits in the vault</p>
      <p className="mt-1 text-[13.5px] text-ink-2">Enforced by the contract. Only the owner can change them.</p>
      <dl className="mt-4 space-y-1.5 text-[13.5px]">
        <Row k="Per trade" v={`${usd(p.maxTradeUsd, 0)} USD`} />
        <Row k="Per day" v={`${usd(p.dailyCapUsd, 0)} USD`} />
        <Row k="Needs your approval above" v={`${usd(p.approvalAboveUsd, 0)} USD`} />
        <Row k="Max price impact" v={`${(p.maxImpactBps / 100).toFixed(2)}%`} />
      </dl>
    </section>
  );
}
