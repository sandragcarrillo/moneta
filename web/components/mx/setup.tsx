"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useBalance, useConnect, useConnection, useConnectors } from "wagmi";
import { parseEventLogs } from "viem";
import {
  ArrowLeft,
  ArrowRight,
  ArrowsLeftRight,
  CalendarBlank,
  Check,
  CircleNotch,
  Coins,
  Hexagon,
  Compass,
  Crosshair,
  KeyReturn,
  Newspaper,
  Plant,
  ShieldCheck,
  ShieldWarning,
  Swap,
  TrendUp,
  Wallet,
  Waves,
  type Icon,
} from "@phosphor-icons/react";
import { api, type AdvisorRole, type Answers, type Estimate, type Network, type Pace, type Prepared, type Tier } from "@/lib/api";
import { CHAIN_ID, NETWORK_INFO, erc20Abi, factoryAbi } from "@/lib/chain";
import { read, reason, send } from "@/lib/tx";
import { short } from "@/lib/content";
import { readWalletHistory, type Experience, type WalletHistory } from "@/lib/wallet-history";
import { ADV, ASSETS, QUESTIONS, TEAMS, TEAM_FOR, advisorEns, avatarStyle, band, cap, cents, money, type Team, type TeamId } from "./data";

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{1,30})[a-z0-9]$/;
const LAST = QUESTIONS.length; // index of question 6 (the asset)
const PACES: { pace: Pace; name: string }[] = [
  { pace: "calm", name: "Calm" },
  { pace: "normal", name: "Normal" },
  { pace: "active", name: "Active" },
];

function useDebounced<T>(value: T, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function Setup() {
  const [view, setView] = useState<"wallet" | "profile" | "team">("wallet");
  const [wallet, setWallet] = useState<WalletHistory | null>(null);
  const [answers, setAnswers] = useState<Partial<Answers>>({});
  const [assetId, setAssetId] = useState<string | null>(null);
  const [q, setQ] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [teamId, setTeamId] = useState<TeamId | null>(null);
  const [tier, setTier] = useState<Tier>("standard");
  const [pace, setPace] = useState<Pace>("normal");

  const answered = QUESTIONS.filter((x) => answers[x.key]).length;
  const complete = answered === QUESTIONS.length;
  const asset = ASSETS.find((a) => a.id === assetId) ?? null;
  const network: Network = asset?.network ?? "hedera-testnet";
  const { data: policy } = useQuery({ queryKey: ["profile", answers], queryFn: () => api.profile(answers as Answers), enabled: complete });
  const ready = !!policy && !!asset;
  const recommended = policy ? TEAM_FOR[policy.profile] : "balanced";
  const team = TEAMS.find((t) => t.id === (teamId ?? recommended))!;

  const goTeam = () => {
    if (!ready) return;
    setView("team");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const stepN = view === "team" ? 2 : 1;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="mb-2.5 flex min-h-8 items-center justify-between text-[13px] text-mx-muted">
          <span>
            <b className="font-semibold text-mx-text">Step {stepN} of 3</b> · {stepN === 1 ? "Profile" : "Team"}
          </span>
          <span>Next: {stepN === 1 ? "Team" : "Live"}</span>
        </div>
        <div role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={3} aria-valuenow={stepN} className="h-1.5 rounded-full bg-mx-line">
          <div className="h-1.5 rounded-full bg-mx-lime transition-[width] duration-300" style={{ width: view === "wallet" ? "12%" : stepN === 1 ? "33%" : "66%" }} />
        </div>
      </div>

      {view === "wallet" ? (
        <WalletStart
          onContinue={(h) => {
            setWallet(h);
            // The wallet's history suggests the experience answer; the owner can change it at its question.
            if (h) setAnswers((x) => ({ ...x, experience: h.experience }));
            setView("profile");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      ) : view === "profile" ? (
        <div className="flex flex-wrap items-start gap-6">
          <Questions
            answers={answers}
            setAnswer={(k, v) => setAnswers((x) => ({ ...x, [k]: v }))}
            assetId={assetId}
            setAssetId={setAssetId}
            q={q}
            setQ={(n) => {
              setDir(n >= q ? 1 : -1);
              setQ(n);
            }}
            dir={dir}
            ready={ready}
            onDone={goTeam}
            wallet={wallet}
          />
          <ProfileCard policy={policy ?? null} missing={QUESTIONS.length - answered + (asset ? 0 : 1)} asset={asset} ready={ready} onNext={goTeam} />
        </div>
      ) : (
        policy &&
        asset && (
          <TeamView
            profile={cap(policy.profile)}
            team={team}
            landed={team.id === recommended}
            pick={(id) => {
              setTeamId(id);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            network={network}
            tier={tier}
            setTier={setTier}
            pace={pace}
            setPace={setPace}
            answers={answers as Answers}
            back={() => {
              setView("profile");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        )
      )}
    </div>
  );
}

// ---------------------------------------------------------------- profile: one question at a time

function Questions(p: {
  answers: Partial<Answers>;
  setAnswer: (k: keyof Answers, v: string) => void;
  assetId: string | null;
  setAssetId: (id: string) => void;
  q: number;
  setQ: (n: number) => void;
  dir: 1 | -1;
  ready: boolean;
  onDone: () => void;
  wallet: WalletHistory | null;
}) {
  const { q, setQ } = p;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const isAsset = q === LAST;
  const question = QUESTIONS[q];
  const value = isAsset ? p.assetId : question ? p.answers[question.key] : null;
  const options = isAsset ? ASSETS.filter((a) => a.network) : question.options;
  const canNext = !!value;

  const next = useCallback(() => {
    if (q < LAST) setQ(q + 1);
    else if (p.ready) p.onDone();
  }, [q, setQ, p]);

  const pick = useCallback(
    (i: number) => {
      if (isAsset) {
        const a = ASSETS.filter((x) => x.network)[i];
        if (!a) return;
        p.setAssetId(a.id);
        return;
      }
      const o = question.options[i];
      if (!o) return;
      p.setAnswer(question.key, o.value);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setQ(q + 1), 260);
    },
    [isAsset, question, p, q, setQ],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= options.length) {
        e.preventDefault();
        pick(n - 1);
      } else if (e.key === "Enter" && canNext && !(t?.tagName === "BUTTON")) {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowUp" && q > 0) {
        e.preventDefault();
        setQ(q - 1);
      } else if (e.key === "ArrowDown" && canNext && q < LAST) {
        e.preventDefault();
        setQ(q + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [options.length, pick, canNext, next, q, setQ]);

  const done = (i: number) => (i === LAST ? !!p.assetId : !!p.answers[QUESTIONS[i].key]);
  const reachable = (i: number) => i === 0 || done(i - 1) || done(i);

  return (
    <section className="mx-card flex min-w-0 flex-[999_1_560px] flex-col gap-6">
      <div>
        <h1 className="text-[34px] font-medium leading-tight tracking-[-0.02em]">Your investor profile</h1>
        <p className="mt-2 text-[15px] text-mx-muted">Five questions and the asset you want. Code turns them into limits, no AI involved.</p>
        {p.wallet && (
          <p className="mt-3 inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-mx-soft">
            <span className="size-2 rounded-full bg-mx-lime" aria-hidden />
            Read from <span className="mx-mono">{p.wallet.ens ?? short(p.wallet.address)}</span>
            <span className="text-mx-muted">· {historyLine(p.wallet)}</span>
          </p>
        )}
      </div>

      <ol className="flex flex-wrap gap-1.5" aria-label="Questions">
        {Array.from({ length: LAST + 1 }, (_, i) => (
          <li key={i}>
            <button
              type="button"
              onClick={() => setQ(i)}
              disabled={!reachable(i)}
              aria-current={i === q ? "step" : undefined}
              aria-label={`Question ${i + 1}${done(i) ? ", answered" : ""}`}
              className={`grid size-8 place-items-center rounded-full border text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                i === q ? "border-mx-text bg-mx-text text-mx-bg" : done(i) ? "border-mx-lime text-mx-lime hover:bg-[#1d2a12]" : "border-mx-edge text-mx-muted"
              }`}
            >
              {done(i) && i !== q ? <Check size={13} weight="bold" aria-hidden /> : i + 1}
            </button>
          </li>
        ))}
      </ol>

      <div key={q} className={`flex min-h-[340px] flex-col ${p.dir === 1 ? "mx-enter" : "mx-back"}`}>
        <p className="mx-lbl">
          Question {q + 1} of {LAST + 1}
        </p>
        <h2 className="mt-3 max-w-[30rem] text-[clamp(26px,3.2vw,34px)] font-medium leading-[1.12] tracking-[-0.02em]">
          {isAsset ? "Which asset should your agent invest in?" : question.q}
        </h2>
        {isAsset && <p className="mt-2 text-[13px] text-mx-muted">One asset per agent. It trades it against test dollars in the Moneta pool on Uniswap v4.</p>}

        <div role="radiogroup" aria-label={isAsset ? "Asset" : question.q} className="mt-6 flex max-w-[440px] flex-col gap-2.5">
          {isAsset
            ? ASSETS.map((a, i) => {
                const on = p.assetId === a.id;
                const live = !!a.network;
                return (
                  <button
                    key={a.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!live}
                    data-on={on}
                    onClick={() => p.setAssetId(a.id)}
                    className="mx-chip min-h-[54px] w-full justify-start rounded-[14px] px-3.5 text-[16px]"
                  >
                    <Key n={live ? i + 1 : null} on={on} />
                    <span>{a.label}</span>
                    {live && <span className={`text-[13px] ${on ? "text-[#2c3a17]" : "text-mx-muted"}`}>{a.where}</span>}
                    <span className={`ml-auto rounded-full px-[7px] py-0.5 text-[11px] font-semibold ${on ? "bg-mx-bg text-mx-lime" : "bg-mx-line text-mx-soft"}`}>{live ? "Testnet" : "Soon"}</span>
                  </button>
                );
              })
            : question.options.map((o, i) => {
                const on = value === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-on={on}
                    onClick={() => pick(i)}
                    className="mx-chip min-h-[54px] w-full justify-start rounded-[14px] px-3.5 text-[16px]"
                  >
                    <Key n={i + 1} on={on} />
                    {o.label}
                  </button>
                );
              })}
        </div>

        {!isAsset && question.key === "experience" && p.wallet && (
          <div className="mx-well mt-4 flex max-w-[440px] items-start gap-2.5 text-[13px] leading-normal">
            <Wallet size={18} weight="duotone" className="mt-px shrink-0 text-mx-lime" aria-hidden />
            <p className="text-mx-soft">
              {value === p.wallet.experience ? (
                <>
                  Suggested from your wallet: <b className="font-semibold text-mx-text">{expLabel(p.wallet.experience)}</b>. {p.wallet.why} Pick another answer if
                  it does not fit.
                </>
              ) : (
                <>
                  Your wallet suggested <b className="font-semibold text-mx-text">{expLabel(p.wallet.experience)}</b>. Your answer wins.
                </>
              )}
            </p>
          </div>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-3 pt-8">
          <button type="button" className="mx-btn mx-ghost" onClick={() => setQ(q - 1)} disabled={q === 0}>
            <ArrowLeft size={16} aria-hidden /> Back
          </button>
          {q < LAST ? (
            <button type="button" className="mx-btn" onClick={next} disabled={!canNext}>
              OK <Check size={16} weight="bold" aria-hidden />
            </button>
          ) : (
            <button type="button" className="mx-btn" onClick={p.onDone} disabled={!p.ready}>
              See my team <ArrowRight size={16} aria-hidden />
            </button>
          )}
          <span className="hidden items-center gap-1.5 text-[13px] text-mx-muted sm:inline-flex">
            press <b className="font-semibold text-mx-soft">Enter</b> <KeyReturn size={14} aria-hidden />
          </span>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- start: the wallet first

const EXP_LABEL: Record<Experience, string> = { none: "None", some: "Some", a_lot: "Experienced" };
const expLabel = (e: Experience) => EXP_LABEL[e];
const monthYear = (d: Date) => d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
const plural = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;

function since(d: Date) {
  const days = (Date.now() - d.getTime()) / 86_400_000;
  if (days < 45) return "this month";
  if (days < 365) return `${Math.round(days / 30)} months ago`;
  const y = Math.floor(days / 365.25);
  return `${y} year${y === 1 ? "" : "s"} ago`;
}

/** "since Mar 2019 · 1,284 transactions · used Uniswap" */
function historyLine(h: WalletHistory) {
  if (!h.transactions) return "no history on Ethereum or Hedera yet";
  const where = h.chains.map((c) => c.network).join(" and ");
  return [h.firstTxAt && `since ${monthYear(h.firstTxAt)}`, `${plural(h.transactions, "transaction")} on ${where}`, h.defi.length ? `used ${h.defi[0]}` : null].filter(Boolean).join(" · ");
}

function WalletStart({ onContinue }: { onContinue: (h: WalletHistory | null) => void }) {
  const { address, isConnected } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const wallet = connectors[0];
  const { data: h, isPending, isError, refetch } = useQuery({
    queryKey: ["wallet-history", address],
    queryFn: () => readWalletHistory(address!),
    enabled: !!address,
    staleTime: 600_000,
    retry: 1,
  });

  const facts: { icon: Icon; text: string }[] = h
    ? h.transactions
      ? [
          { icon: CalendarBlank, text: h.firstTxAt ? `First transaction in ${monthYear(h.firstTxAt)}, ${since(h.firstTxAt)}` : "First transaction date unknown" },
          ...h.chains.map((c) => ({
            icon: c.network === "Hedera" ? Hexagon : ArrowsLeftRight,
            text: `${c.more ? `${c.transactions}+ transactions` : plural(c.transactions, "transaction")} on ${c.network}, ${c.balance.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${c.coin}${c.hasTokens ? " and other tokens" : ""}`,
          })),
          { icon: Swap, text: h.defi.length ? `Has used ${h.defi.join(", ")}` : "No trading or lending in its recent transactions" },
        ]
      : [{ icon: ArrowsLeftRight, text: "No transactions on Ethereum or Hedera yet. That is fine: the questions cover the rest." }]
    : [];

  const connected = isConnected && !!address;
  const preview: { icon: Icon; text: string }[] = [
    { icon: CalendarBlank, text: "When the wallet made its first transaction" },
    { icon: ArrowsLeftRight, text: "How many transactions it has on Ethereum and Hedera" },
    { icon: Coins, text: "Its ETH and HBAR, and whether it holds other tokens" },
    { icon: Swap, text: "Which apps it used: Uniswap, Aave, Curve, Lido" },
  ];
  const next = [
    { n: 1, title: "Profile", text: "Five questions set your limits in code." },
    { n: 2, title: "Team", text: "Pick advisors and see what a month costs." },
    { n: 3, title: "Deposit", text: "One transaction creates your vault and its name." },
  ];

  return (
    <section className="mx-card mx-enter grid gap-8 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:gap-10 md:p-9">
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-[34px] font-medium leading-tight tracking-[-0.02em]">Start with your wallet</h1>
          <p className="mt-2 max-w-[52ch] text-[15px] text-mx-muted">
            Connect the wallet you invest from. Moneta reads its public history on Ethereum and Hedera to suggest how experienced you are. Nothing is signed and nothing moves.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {connected ? (
            <button type="button" className="mx-btn" onClick={() => onContinue(h ?? null)} disabled={isPending}>
              Continue to the questions <ArrowRight size={16} aria-hidden />
            </button>
          ) : (
            <button type="button" className="mx-btn" onClick={() => wallet && connect.mutate({ connector: wallet })} disabled={!wallet || connect.isPending}>
              <Wallet size={16} weight="bold" aria-hidden /> {connect.isPending ? "Connecting" : wallet ? "Connect wallet" : "No wallet found"}
            </button>
          )}
          <button type="button" className="mx-btn mx-ghost" onClick={() => onContinue(null)}>
            Skip, answer myself
          </button>
          {connect.error && (
            <p className="w-full text-[13px] text-mx-bad">
              {/provider not found/i.test(connect.error.message) ? "No browser wallet found. Install one, or skip and answer the questions yourself." : reason(connect.error)}
            </p>
          )}
        </div>

        <ol className="mt-auto grid gap-3 border-t border-mx-line pt-5 sm:grid-cols-3">
          {next.map((x) => (
            <li key={x.n} className="flex flex-col gap-1">
              <span className="flex items-center gap-2 text-[13.5px] font-semibold text-mx-text">
                <span className="mx-mono grid size-5 place-items-center rounded-md border border-mx-edge text-[11px] text-mx-muted">{x.n}</span>
                {x.title}
              </span>
              <span className="text-[12.5px] leading-[1.45] text-mx-muted">{x.text}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="mx-well flex flex-col gap-4 self-start" aria-live="polite">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[15px] font-semibold">{connected ? "What we read from your wallet" : "What Moneta reads"}</p>
          <span className="mx-mono text-[12.5px] text-mx-muted">{connected ? (h?.ens ?? short(address)) : "Read only"}</span>
        </div>

        {!connected ? (
          <>
            <ul className="flex flex-col gap-3">
              {preview.map((f) => (
                <li key={f.text} className="flex items-center gap-3 text-[14px] text-mx-soft">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-mx-line/60 text-mx-muted">
                    <f.icon size={17} weight="duotone" aria-hidden />
                  </span>
                  {f.text}
                </li>
              ))}
            </ul>
            <p className="border-t border-mx-line pt-3.5 text-[12.5px] leading-[1.5] text-mx-muted">
              Public data from Blockscout and the Hedera mirror node. It only suggests your answer to the experience question; you can change it.
            </p>
          </>
        ) : isPending ? (
          <ul className="flex flex-col gap-3" aria-label="Reading your wallet">
            {[68, 52, 60, 44].map((w) => (
              <li key={w} className="flex items-center gap-3">
                <span className="mx-skel size-8 rounded-lg" />
                <span className="mx-skel h-3.5 rounded" style={{ width: `${w}%` }} />
              </li>
            ))}
          </ul>
        ) : isError || !h ? (
          <p className="text-[13.5px] text-mx-soft">
            We could not read this wallet right now. You can try again or answer the questions yourself.{" "}
            <button type="button" className="mx-link font-semibold" onClick={() => refetch()}>
              Try again
            </button>
          </p>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {facts.map((f) => (
                <li key={f.text} className="flex items-center gap-3 text-[14px] text-mx-soft">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-mx-line/60 text-mx-lime">
                    <f.icon size={17} weight="duotone" aria-hidden />
                  </span>
                  {f.text}
                </li>
              ))}
            </ul>
            <div className="flex items-start gap-3 border-t border-mx-line pt-4">
              <Check size={18} weight="bold" className="mt-0.5 shrink-0 text-mx-lime" aria-hidden />
              <p className="text-[14px] leading-normal text-mx-soft">
                We suggest <b className="font-semibold text-mx-text">{expLabel(h.experience)}</b> for crypto experience. {h.why} You can change it at question 3.
              </p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Key({ n, on }: { n: number | null; on: boolean }) {
  return (
    <span aria-hidden className={`mx-mono grid size-6 shrink-0 place-items-center rounded-[7px] border text-[12px] ${on ? "border-mx-bg bg-mx-bg text-mx-lime" : "border-mx-edge text-mx-muted"}`}>
      {n ?? "·"}
    </span>
  );
}

function ProfileCard({ policy, missing, asset, ready, onNext }: { policy: Awaited<ReturnType<typeof api.profile>> | null; missing: number; asset: (typeof ASSETS)[number] | null; ready: boolean; onNext: () => void }) {
  const limits = policy
    ? [
        ["Crypto band", band(policy.assetBand)],
        ["Max per trade", `$${money(policy.maxTradeUsd)}`],
        ["Daily cap", `$${money(policy.dailyCapUsd)}`],
        ["Max price impact", `${policy.maxImpactBps / 100}%`],
      ]
    : [
        ["Crypto band", "—"],
        ["Max per trade", "—"],
        ["Daily cap", "—"],
        ["Max price impact", "—"],
      ];
  return (
    <aside className="mx-card flex flex-[1_1_340px] flex-col gap-[18px] lg:sticky lg:top-6">
      <p className="mx-lbl">Your profile</p>
      {policy ? (
        <h2 key={policy.profile} className="mx-enter text-[44px] font-bold leading-none text-mx-lime">
          {cap(policy.profile)}
        </h2>
      ) : (
        <h2 className="text-[44px] font-bold leading-none text-mx-edge">{missing > 0 ? `${missing} to go` : "…"}</h2>
      )}
      <p className="text-[15px] leading-normal text-mx-soft">
        These limits are written to your vault and enforced on-chain.
        {policy && ` Trades above $${money(policy.approvalAboveUsd)} wait for your signature.`}
      </p>
      <div className="grid grid-cols-2 gap-2.5">
        {limits.map(([k, v]) => (
          <div key={k} className="mx-well">
            <p className="mx-lbl">{k}</p>
            <p className={`mx-num mt-1.5 text-[22px] ${v === "—" ? "text-mx-edge" : ""}`}>{v}</p>
          </div>
        ))}
      </div>
      <div className="mx-well">
        <p className="mx-lbl">Invests in</p>
        <p className="mt-1.5 text-[15px] font-semibold">{asset ? `${asset.label} on ${asset.where}` : "Not picked yet"}</p>
      </div>
      <button className="mx-btn" onClick={onNext} disabled={!ready}>
        See my team
      </button>
    </aside>
  );
}

// ---------------------------------------------------------------- team and deposit

function TeamView(p: {
  profile: string;
  team: Team;
  landed: boolean;
  pick: (id: TeamId) => void;
  network: Network;
  tier: Tier;
  setTier: (t: Tier) => void;
  pace: Pace;
  setPace: (p: Pace) => void;
  answers: Answers;
  back: () => void;
}) {
  const estimates = useQueries({
    queries: TEAMS.map((t) => ({
      queryKey: ["estimate", p.network, t.members, p.tier, p.pace],
      queryFn: () => api.estimate(p.network, t.members, p.tier, p.pace),
      staleTime: 300_000,
    })),
  });
  const est = (id: TeamId) => estimates[TEAMS.findIndex((t) => t.id === id)]?.data;
  const chosen = est(p.team.id);
  const others = TEAMS.filter((t) => t.id !== p.team.id);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[34px] font-medium leading-tight tracking-[-0.02em]">Your advisory team</h1>
        <p className="mt-2 text-[15px] text-mx-muted">Your {p.profile} profile matched you with a team. Director decides and Risk can veto in every team.</p>
      </div>
      <div className="flex flex-wrap items-stretch gap-5">
        <section key={p.team.id} className="mx-card mx-enter flex min-w-0 flex-[999_1_560px] flex-col gap-4 !border-mx-lime">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <p className="mx-lbl !text-mx-lime">{p.landed ? "You landed in" : "You picked"}</p>
              <h2 className="mt-1.5 text-[32px] font-bold leading-none">{p.team.name}</h2>
            </div>
            <Price e={chosen} big />
          </div>
          <p className="text-[15px] leading-normal text-mx-soft">{p.team.why}</p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {p.team.members.map((m) => (
              <div key={m} className="mx-well flex items-center gap-3">
                <Avatar role={m} />
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">{ADV[m].name}</p>
                  <p className="mx-mono mt-0.5 truncate text-[12px] text-mx-muted">{advisorEns(m)}</p>
                  <p className="mt-1 text-[13px] text-mx-soft">{ADV[m].what}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="grid gap-4 border-t border-mx-line pt-4 sm:grid-cols-2">
            <div>
              <p className="mx-lbl">Models</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {(["standard", "pro"] as const).map((t) => (
                  <button key={t} type="button" className="mx-chip" data-on={p.tier === t} aria-pressed={p.tier === t} onClick={() => p.setTier(t)}>
                    {t === "standard" ? "Standard · Haiku" : "Pro · Sonnet"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mx-lbl">Pace</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {PACES.map((x) => (
                  <button key={x.pace} type="button" className="mx-chip" data-on={p.pace === x.pace} aria-pressed={p.pace === x.pace} onClick={() => p.setPace(x.pace)}>
                    {x.name}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[13px] leading-normal text-mx-muted sm:col-span-2">
              {chosen
                ? `Each advisor sells its opinion per call over x402. ${cap(chosen.paceLabel)}: about ${Math.round(chosen.cyclesPerMonth)} cycles a month on last week's ${NETWORK_INFO[p.network].asset} prices, near ${money(chosen.monthUsd, 2)} USD. Director and Risk run on Claude Opus.`
                : "Each advisor sells its opinion per call over x402. Director and Risk run on Claude Opus."}
            </p>
          </div>
        </section>

        <Deposit network={p.network} team={p.team} tier={p.tier} pace={p.pace} answers={p.answers} back={p.back} />
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-[20px] font-bold">Other teams you could pick</h3>
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
          {others.map((t) => (
            <div key={t.id} className="mx-card flex flex-col gap-2.5 !p-[18px]">
              <div className="flex items-baseline justify-between gap-2">
                <span className="mx-head text-[18px] font-bold">{t.name}</span>
                <Price e={est(t.id)} />
              </div>
              <p className="text-[13px] leading-normal text-mx-soft">{t.why}</p>
              <div className="flex">
                {t.members.map((m, i) => (
                  <span key={m} title={ADV[m].name} className={`inline-flex items-center justify-center rounded-full border-2 border-mx-card font-bold ${i ? "-ml-[9px]" : ""}`} style={avatarStyle(m, 30)}>
                    {ADV[m].name.slice(0, 2)}
                  </span>
                ))}
              </div>
              <p className="text-[12px] text-mx-muted">{t.fit}</p>
              <button type="button" className="mx-btn mx-ghost mt-auto" onClick={() => p.pick(t.id)}>
                Switch to this team
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Price({ e, big = false }: { e: Estimate | undefined; big?: boolean }) {
  if (!e) return <span className={`mx-skel inline-block ${big ? "h-7 w-28" : "h-4 w-16"}`} aria-label="Loading price" />;
  return big ? (
    <span className="text-right">
      <span className="mx-head block text-[22px] font-bold text-mx-lime">
        {cents(e.perCycleUsd)}
        <span className="font-ui text-[14px] font-medium text-mx-muted"> / cycle</span>
      </span>
      <span className="block text-[12px] text-mx-muted">≈ ${money(e.monthUsd, 2)} a month</span>
    </span>
  ) : (
    <span className="text-right text-[13px] text-mx-muted">
      {cents(e.perCycleUsd)}/cycle
      <span className="block text-[12px]">≈ ${money(e.monthUsd, 2)}/mo</span>
    </span>
  );
}

/** What each seat looks at, as a glyph: Steady guards, Trend reads direction, Opportunities aims, Yield grows, News reads, Flows watches the chain. */
const ICON: Record<string, Icon> = {
  steady: ShieldCheck,
  trend: TrendUp,
  opportunities: Crosshair,
  yield: Plant,
  news: Newspaper,
  flows: Waves,
  director: Compass,
  risk: ShieldWarning,
};

export function Avatar({ role, size = 38 }: { role: string; size?: number }) {
  const Glyph = ICON[role];
  const style = avatarStyle(role, size);
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold"
      style={{ ...style, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${style.color} 22%, transparent)` }}
    >
      {Glyph ? <Glyph size={Math.round(size * 0.52)} weight="duotone" /> : (ADV[role as AdvisorRole]?.name ?? role).slice(0, 2)}
    </span>
  );
}

type Phase = "idle" | "mint" | "approve" | "create" | "name" | "done";
const PHASES: { key: Exclude<Phase, "idle" | "done">; label: string }[] = [
  { key: "mint", label: "Mint test dollars" },
  { key: "approve", label: "Let the factory take the deposit" },
  { key: "create", label: "Create the vault and its ERC-8004 identity" },
  { key: "name", label: "Name the agent on ENS" },
];

function Deposit({ network, team, tier, pace, answers, back }: { network: Network; team: Team; tier: Tier; pace: Pace; answers: Answers; back: () => void }) {
  const router = useRouter();
  const { address, isConnected } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const chainId = CHAIN_ID[network];
  const info = NETWORK_INFO[network];
  const { data: gas } = useBalance({ address, chainId: chainId as never, query: { enabled: !!address } });

  const [label, setLabel] = useState("");
  const [capital, setCapital] = useState("1000");
  const [budget, setBudget] = useState("20");
  // The budget starts at about a month of this team at this pace; the owner can put in any amount up to the cap.
  const { data: est } = useQuery({ queryKey: ["estimate", network, team.members, tier, pace], queryFn: () => api.estimate(network, team.members, tier, pace), staleTime: 300_000 });
  const touched = useRef(false);
  useEffect(() => {
    if (est && !touched.current) setBudget(String(Math.min(50, Math.max(5, Math.ceil(est.monthUsd)))));
  }, [est]);
  const debounced = useDebounced(label);
  const labelOk = LABEL_RE.test(debounced) && label === debounced;
  const { data: nameCheck, isFetching: checking } = useQuery({ queryKey: ["name", debounced], queryFn: () => api.name(debounced), enabled: LABEL_RE.test(debounced) });
  const capitalN = Number(capital);
  const budgetN = Number(budget);
  const valid = labelOk && capitalN > 0 && budgetN > 0 && budgetN <= 50;

  const body = useMemo(
    () => ({ network, label: debounced, answers, team: team.members as AdvisorRole[], tier, pace, capitalUsd: capitalN, budgetUsd: budgetN }),
    [network, debounced, answers, team, tier, pace, capitalN, budgetN],
  );
  const { data: prep, error: prepError } = useQuery({ queryKey: ["prepare", body], queryFn: () => api.prepare(body), enabled: valid, staleTime: 60_000 });

  const [phase, setPhase] = useState<Phase>("idle");
  const [done, setDone] = useState<Phase[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const noGas = !!gas && gas.value === 0n;

  async function deploy(q: Prepared) {
    if (!address) return;
    setErr(null);
    setDone([]);
    const total = BigInt(q.capital) + BigInt(q.budget) + BigInt(q.fee);
    const finish = (ph: Phase) => setDone((d) => [...d, ph]);
    try {
      setPhase("mint");
      const bal = await read<bigint>(chainId, { address: q.usd, abi: erc20Abi, functionName: "balanceOf", args: [address] });
      if (bal < total) await send(chainId, { address: q.usd, abi: erc20Abi, functionName: "mint", args: [address, total - bal] });
      finish("mint");

      setPhase("approve");
      const allowance = await read<bigint>(chainId, { address: q.usd, abi: erc20Abi, functionName: "allowance", args: [address, q.factory] });
      if (allowance < total) await send(chainId, { address: q.usd, abi: erc20Abi, functionName: "approve", args: [q.factory, total] });
      finish("approve");

      setPhase("create");
      const t = q.terms;
      const lim = (l: typeof t.usdLimits) => ({ maxPerTrade: BigInt(l.maxPerTrade), dailyCap: BigInt(l.dailyCap), approvalAbove: BigInt(l.approvalAbove) });
      const receipt = await send(chainId, {
        address: q.factory,
        abi: factoryAbi,
        functionName: "createVault",
        args: [
          { usdLimits: lim(t.usdLimits), assetLimits: lim(t.assetLimits), maxImpactBps: t.maxImpactBps, budgetCap: BigInt(t.budgetCap), maxChargePerCycle: BigInt(t.maxChargePerCycle) },
          BigInt(q.capital),
          BigInt(q.budget),
          q.label,
          q.agentURI,
          q.config,
        ],
      });
      const [ev] = parseEventLogs({ abi: factoryAbi, eventName: "VaultCreated", logs: receipt.logs });
      const vault = ev.args.vault;
      finish("create");

      setPhase("name");
      const synced = await api.sync();
      const mine = synced.find((x) => x.vault.toLowerCase() === vault.toLowerCase());
      finish("name");
      setPhase("done");
      router.push(`/agents/${mine?.name ?? vault}`);
    } catch (e) {
      setErr(reason(e));
      setPhase("idle");
    }
  }

  const wallet = connectors[0];
  const busy = phase !== "idle";
  const ensName = prep ? (prep.nameFree ? prep.ensName : (prep.nameNote?.match(/named (\S+)$/)?.[1] ?? prep.ensName)) : null;

  return (
    <section className="mx-card flex flex-[1_1_320px] flex-col gap-3.5">
      <p className="mx-lbl">Deposit</p>

      <label className="mx-well mx-field block transition-colors">
        <span className="mx-lbl">Agent name</span>
        <span className="mt-1.5 flex items-baseline gap-1">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32))}
            placeholder="lucia-savings"
            className="mx-input mx-mono min-w-0 flex-1 !text-[17px] !font-medium"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
          />
          <span className="mx-mono text-[14px] text-mx-muted">.moneta.eth</span>
        </span>
      </label>
      <p className="-mt-1.5 min-h-5 text-[12.5px]">
        {!label ? (
          <span className="text-mx-muted">Its own ENS name, owned by your wallet.</span>
        ) : !LABEL_RE.test(label) ? (
          <span className="text-mx-muted">3 to 32 lowercase letters, digits or hyphens.</span>
        ) : checking || label !== debounced ? (
          <span className="text-mx-muted">Checking…</span>
        ) : nameCheck?.free ? (
          <span className="text-mx-lime">{nameCheck.name} is free.</span>
        ) : nameCheck ? (
          <span className="text-mx-warn">Taken. It would be named {nameCheck.suggestion}.</span>
        ) : null}
      </p>

      <Amount id="capital" label="Capital (invested)" value={capital} set={setCapital} disabled={busy} />
      <Amount
        id="budget"
        label="Advisor budget"
        value={budget}
        set={(v) => {
          touched.current = true;
          setBudget(v);
        }}
        disabled={busy}
        note={budgetN > 50 ? "At most 50 mUSD." : undefined}
        hint={est && budgetN > 0 && budgetN <= 50 ? lasts(est, budgetN) : undefined}
      />

      {busy || err ? (
        <ol className="flex flex-col gap-2.5 py-1" aria-live="polite">
          {PHASES.map((ph) => {
            const ok = done.includes(ph.key);
            const now = phase === ph.key;
            return (
              <li key={ph.key} className={`flex items-center gap-2.5 text-[14px] ${ok || now ? "text-mx-text" : "text-mx-muted"}`}>
                <span className={`grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold ${ok ? "bg-mx-lime text-mx-bg" : "border border-mx-edge"}`}>
                  {ok ? <Check size={13} weight="bold" aria-hidden /> : now ? <CircleNotch size={13} className="animate-spin" aria-hidden /> : null}
                </span>
                {ph.label}
              </li>
            );
          })}
          {err && <li className="text-[13px] text-mx-bad">{err}</li>}
        </ol>
      ) : (
        <p className="text-[13px] leading-normal text-mx-muted">
          The contract keeps both boxes apart. The budget reimburses the agent for each opinion it buys, never more than a set amount per cycle. When it runs low, realized profit refills it first. Unused budget can be withdrawn.
        </p>
      )}

      {prep && (
        <p className="text-[13px] text-mx-soft">
          You deposit <b className="mx-num text-mx-text">{money(prep.totalUsd, 2)}</b> test USD{Number(prep.fee) > 0 ? `, ${money(Number(prep.fee) / 1e6, 2)} of it the creation fee` : ""}. Free to mint on {info.label}.
        </p>
      )}
      {prepError && <p className="text-[13px] text-mx-bad">{(prepError as Error).message}</p>}
      {isConnected && noGas && (
        <p className="text-[13px] text-mx-warn">
          This wallet has no {info.gas} for gas.{" "}
          <a className="mx-link underline underline-offset-2" href={info.faucet} target="_blank" rel="noreferrer">
            Get some from the faucet
          </a>
          .
        </p>
      )}

      <div className="mt-auto flex gap-2.5 pt-1">
        <button type="button" className="mx-btn mx-ghost" onClick={back} disabled={busy}>
          Back
        </button>
        {!isConnected ? (
          <button type="button" className="mx-btn flex-1" onClick={() => wallet && connect.mutate({ connector: wallet })} disabled={!wallet || connect.isPending}>
            {connect.isPending ? "Connecting" : "Connect wallet"}
          </button>
        ) : (
          <button type="button" className="mx-btn flex-1" onClick={() => prep && deploy(prep)} disabled={!prep || !valid || busy || noGas}>
            {busy ? "Deploying…" : "Deposit and deploy"}
          </button>
        )}
      </div>
      {ensName && !busy && <p className="mx-mono -mt-1 text-center text-[12px] text-mx-muted">{ensName}</p>}
    </section>
  );
}

/** How long the budget lasts at this team's measured cost and pace. Profit refills it, so this is the floor. */
function lasts(e: Estimate, budget: number) {
  const perDay = e.monthUsd / 30;
  const days = perDay > 0 ? budget / perDay : Infinity;
  const span = !Number.isFinite(days) ? "a long time" : days >= 60 ? `about ${Math.round(days / 30)} months` : `about ${Math.max(1, Math.round(days))} days`;
  return `Your team costs about ${cents(e.perCycleUsd)} a cycle and runs about ${Math.round(e.cyclesPerMonth)} cycles a month at this pace, so ${money(budget)} mUSD lasts ${span}. Profit refills it, and what you do not use you can withdraw.`;
}

function Amount({ id, label, value, set, disabled, note, hint }: { id: string; label: string; value: string; set: (v: string) => void; disabled?: boolean; note?: string; hint?: string }) {
  return (
    <label htmlFor={id} className="mx-well mx-field block transition-colors">
      <span className="mx-lbl">{label}</span>
      <span className="mt-1.5 flex items-baseline gap-1.5">
        <input id={id} className="mx-input min-w-0 flex-1 !text-[24px]" inputMode="decimal" value={value} onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""))} disabled={disabled} />
        <span className="mx-num text-[24px]">mUSD</span>
      </span>
      {note && <span className="mt-1 block text-[12.5px] text-mx-bad">{note}</span>}
      {!note && hint && <span className="mt-1.5 block text-[12.5px] leading-normal text-mx-muted">{hint}</span>}
    </label>
  );
}
