"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useBalance, useConnection } from "wagmi";
import { parseEventLogs } from "viem";
import { ArrowLeft, ArrowRight, Check, CircleNotch } from "@phosphor-icons/react";
import { api, type AdvisorRole, type Answers, type Network, type Pace, type Prepared, type Tier } from "@/lib/api";
import { CHAIN_ID, NETWORK_INFO, erc20Abi, factoryAbi } from "@/lib/chain";
import { send, read, reason } from "@/lib/tx";
import { ADVISORS, PACES, PROFILE_LINE, QUESTIONS, pct, usd } from "@/lib/content";
import { ConnectButton } from "./connect";
import { Seal } from "./seal";

const STEPS = ["Profile", "Team", "Vault", "Create"] as const;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{1,30})[a-z0-9]$/;

function useDebounced<T>(value: T, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function CreateFlow() {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Partial<Answers>>({});
  const [team, setTeam] = useState<AdvisorRole[] | null>(null);
  const [tier, setTier] = useState<Tier>("standard");
  const [pace, setPace] = useState<Pace>("normal");
  const [network, setNetwork] = useState<Network>("sepolia");
  const [label, setLabel] = useState("");
  const [capital, setCapital] = useState("1000");
  const [budget, setBudget] = useState("10");

  const complete = QUESTIONS.every((q) => answers[q.key]);
  const { data: policy } = useQuery({ queryKey: ["profile", answers], queryFn: () => api.profile(answers as Answers), enabled: complete });
  const chosen = team ?? policy?.advisors ?? [];
  const { data: estimate, isFetching: estimating } = useQuery({
    queryKey: ["estimate", network, chosen, tier, pace],
    queryFn: () => api.estimate(network, chosen, tier, pace),
    enabled: !!policy,
  });
  const debouncedLabel = useDebounced(label);
  const labelOk = LABEL_RE.test(debouncedLabel);
  const { data: nameCheck, isFetching: checking } = useQuery({ queryKey: ["name", debouncedLabel], queryFn: () => api.name(debouncedLabel), enabled: labelOk });

  const capitalN = Number(capital);
  const budgetN = Number(budget);
  const vaultOk = labelOk && label === debouncedLabel && capitalN > 0 && budgetN > 0 && budgetN <= 50;
  const canNext = [complete && !!policy, chosen.length > 0, vaultOk, false][step];
  const go = (to: number) => {
    setStep(to);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_360px] lg:gap-14">
      <div className="min-w-0">
        <div className="mb-3 h-[3px] overflow-hidden rounded-full bg-wash" aria-hidden>
          <div className="h-full rounded-full bg-verdigris transition-[width] duration-500 ease-out" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>
        <ol className="mb-12 flex flex-wrap gap-x-6 gap-y-2 text-[14px]" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s} className={`flex items-center gap-2 ${i === step ? "text-ink" : i < step ? "text-verdigris" : "text-ink-3"}`} aria-current={i === step ? "step" : undefined}>
              <span className={`grid size-6 place-items-center rounded-full text-[12px] ${i === step ? "bg-ink text-on-ink" : i < step ? "bg-verdigris-soft" : "shadow-[inset_0_0_0_1px_var(--rule-strong)]"}`}>
                {i < step ? <Check size={12} weight="bold" aria-hidden /> : i + 1}
              </span>
              {s}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <section>
            <h1 className="display text-[clamp(2.4rem,4.6vw,3.6rem)]">Five questions about you.</h1>
            <p className="mt-4 max-w-[36rem] text-[15.5px] leading-relaxed text-ink-2">Your answers become a profile by code. The profile sets how much of the vault can sit in the volatile asset and how large a trade can be before it waits for you.</p>
            <div className="mt-10 space-y-9">
              {QUESTIONS.map((q) => (
                <fieldset key={q.key}>
                  <legend className="text-[16px] font-medium">{q.q}</legend>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {q.options.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        data-on={answers[q.key] === o.value}
                        onClick={() => setAnswers((x) => ({ ...x, [q.key]: o.value }))}
                        className="choice px-4 py-3 text-left text-[14.5px]"
                        aria-pressed={answers[q.key] === o.value}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </section>
        )}

        {step === 1 && policy && (
          <section>
            <h1 className="display text-[clamp(2.4rem,4.6vw,3.6rem)]">Hire the advisors.</h1>
            <p className="mt-4 max-w-[36rem] text-[15.5px] leading-relaxed text-ink-2">
              We picked the ones a {policy.profile} profile needs. Each one costs per cycle it runs, so more advisors means more opinions and a higher bill. The Director and Risk always sit in.
            </p>
            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              {ADVISORS.map((a) => {
                const on = chosen.includes(a.role);
                return (
                  <button
                    key={a.role}
                    type="button"
                    data-on={on}
                    aria-pressed={on}
                    onClick={() => setTeam(on ? chosen.filter((r) => r !== a.role) : [...chosen, a.role])}
                    className="choice p-4 text-left"
                  >
                    <span className="flex items-center justify-between">
                      <span className="font-medium">{a.name}</span>
                      <span className={`grid size-5 place-items-center rounded-[6px] ${on ? "bg-verdigris text-on-accent" : "shadow-[inset_0_0_0_1px_var(--rule-strong)]"}`}>
                        {on && <Check size={12} weight="bold" aria-hidden />}
                      </span>
                    </span>
                    <span className="mt-1.5 block text-[13.5px] leading-relaxed text-ink-2">{a.does}</span>
                    <span className="label mt-2 block">Reads: {a.reads}</span>
                  </button>
                );
              })}
            </div>

            <h2 className="mt-12 text-[16px] font-medium">Models</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["standard", "Standard", "Advisors on Claude Haiku. Director and Risk on Claude Opus."],
                  ["pro", "Pro", "Advisors on Claude Sonnet for deeper reads. Director and Risk on Claude Opus."],
                ] as const
              ).map(([t, n, d]) => (
                <button key={t} type="button" data-on={tier === t} aria-pressed={tier === t} onClick={() => setTier(t)} className="choice p-4 text-left">
                  <span className="font-medium">{n}</span>
                  <span className="mt-1 block text-[13.5px] text-ink-2">{d}</span>
                </button>
              ))}
            </div>

            <h2 className="mt-10 text-[16px] font-medium">Pace</h2>
            <p className="mt-1 text-[14px] text-ink-2">The runner checks every 15 minutes, but the committee only wakes when the market moves enough or the heartbeat comes due.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {PACES.map((p) => (
                <button key={p.pace} type="button" data-on={pace === p.pace} aria-pressed={pace === p.pace} onClick={() => setPace(p.pace)} className="choice p-4 text-left">
                  <span className="font-medium">{p.name}</span>
                  <span className="mt-1 block text-[13px] text-ink-2">{p.line}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {step === 2 && (
          <section>
            <h1 className="display text-[clamp(2.4rem,4.6vw,3.6rem)]">Name it and fund it.</h1>
            <p className="mt-4 max-w-[36rem] text-[15.5px] leading-relaxed text-ink-2">The agent gets its own name under moneta.eth, owned by your wallet. Test dollars are free to mint on both networks.</p>

            <h2 className="mt-10 text-[16px] font-medium">Network</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {(Object.keys(NETWORK_INFO) as Network[]).map((n) => (
                <button key={n} type="button" data-on={network === n} aria-pressed={network === n} onClick={() => setNetwork(n)} className="choice p-4 text-left">
                  <span className="font-medium">{NETWORK_INFO[n].label}</span>
                  <span className="mt-1 block text-[13.5px] text-ink-2">Invests in {NETWORK_INFO[n].asset} through the Moneta pool. Gas in {NETWORK_INFO[n].gas}.</span>
                </button>
              ))}
            </div>

            <label htmlFor="label" className="mt-10 block text-[16px] font-medium">
              Name
            </label>
            <div className="mt-3 flex items-center overflow-hidden rounded-[12px] bg-paper shadow-[inset_0_0_0_1px_var(--rule-strong)] transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--verdigris),0_0_0_4px_var(--glow)]">
              <input
                id="label"
                value={label}
                onChange={(e) => setLabel(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32))}
                placeholder="lucia-savings"
                className="num h-11 min-w-0 flex-1 bg-transparent px-3.5 text-[15px] outline-none focus-visible:outline-none"
                autoComplete="off"
                spellCheck={false}
              />
              <span className="num pr-3.5 text-[15px] text-ink-3">.moneta.eth</span>
            </div>
            <p className="mt-2 min-h-5 text-[13px]">
              {!label ? (
                <span className="text-ink-3">3 to 32 lowercase letters, digits or hyphens.</span>
              ) : !LABEL_RE.test(label) ? (
                <span className="text-ink-3">3 to 32 characters; it can&apos;t start or end with a hyphen.</span>
              ) : checking || label !== debouncedLabel ? (
                <span className="text-ink-3">Checking…</span>
              ) : nameCheck?.free ? (
                <span className="text-verdigris">{nameCheck.name} is free.</span>
              ) : nameCheck ? (
                <span className="text-rust">Taken. The agent would be named {nameCheck.suggestion}.</span>
              ) : null}
            </p>

            <div className="mt-8 grid gap-6 sm:grid-cols-2">
              <div>
                <label htmlFor="capital" className="text-[16px] font-medium">
                  Capital
                </label>
                <p className="mt-1 text-[13.5px] text-ink-2">What the agent invests.</p>
                <input id="capital" className="input num mt-3" inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value.replace(/[^\d.]/g, ""))} />
              </div>
              <div>
                <label htmlFor="budget" className="text-[16px] font-medium">
                  Operating budget
                </label>
                <p className="mt-1 text-[13.5px] text-ink-2">Pays the advisors per cycle. Up to 50 USD.</p>
                <input id="budget" className="input num mt-3" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d.]/g, ""))} />
                {budgetN > 50 && <p className="mt-2 text-[13px] text-rust">The budget can hold at most 50 USD.</p>}
              </div>
            </div>
          </section>
        )}

        {step === 3 && policy && (
          <Sign
            body={{ network, label, answers: answers as Answers, team: chosen, tier, pace, capitalUsd: capitalN, budgetUsd: budgetN }}
          />
        )}

        <div className="mt-12 flex items-center justify-between border-t rule pt-6">
          <button type="button" onClick={() => go(step - 1)} disabled={step === 0} className="btn-ghost">
            <ArrowLeft size={15} aria-hidden /> Back
          </button>
          {step < 3 && (
            <button type="button" onClick={() => go(step + 1)} disabled={!canNext} className="btn-ink">
              {step === 2 ? "Review" : "Continue"} <ArrowRight size={15} aria-hidden />
            </button>
          )}
        </div>
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="plate">
        <div className="plate-core p-6">
          <div className="flex items-center gap-4 border-b rule pb-5">
            <Seal seed={LABEL_RE.test(label) ? `${label}.moneta.eth` : "your-agent"} size={64} layers={3} detail={60} />
            <div className="min-w-0">
              <p className="label">Your agent</p>
              <p className="num mt-0.5 truncate text-[14.5px]">{LABEL_RE.test(label) ? `${label}.moneta.eth` : "name.moneta.eth"}</p>
            </div>
          </div>
          {policy ? (
            <>
              <p className="display mt-5 text-[30px] capitalize">{policy.profile}</p>
              <p className="mt-1 text-[13.5px] text-ink-2">{PROFILE_LINE[policy.profile]}</p>
              <dl className="mt-5 space-y-1.5 text-[13.5px]">
                <Line k={`In the asset`} v={`${pct(policy.assetBand[0])} to ${pct(policy.assetBand[1])}`} />
                <Line k="Per trade" v={`${usd(policy.maxTradeUsd, 0)} USD`} />
                <Line k="Per day" v={`${usd(policy.dailyCapUsd, 0)} USD`} />
                <Line k="Your approval above" v={`${usd(policy.approvalAboveUsd, 0)} USD`} />
              </dl>
              <div className="mt-5 border-t rule pt-5">
                <p className="label flex items-center gap-2">
                  Estimated month {estimating && <CircleNotch size={12} className="animate-spin" aria-hidden />}
                </p>
                {estimate ? (
                  <>
                    <p className="num mt-1 text-[30px] leading-none">
                      {usd(estimate.monthUsd)} <span className="text-[14px] text-ink-3">USD</span>
                    </p>
                    <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
                      About {Math.round(estimate.cyclesPerMonth)} committee cycles a month at {usd(estimate.perCycleUsd * 100, 1)} cents each
                      {estimate.newsPerRunUsd ? `, plus News at ${usd(estimate.newsPerRunUsd * 100, 1)} cents up to twice a day` : ""}. Replayed on last week&apos;s real {NETWORK_INFO[network].asset} prices.
                    </p>
                  </>
                ) : (
                  <div className="skeleton mt-2 h-8 w-32" />
                )}
              </div>
            </>
          ) : (
            <p className="mt-5 text-[14px] text-ink-3">Answer the questions to see your profile and what the agent will cost. Its seal changes with the name you give it.</p>
          )}
        </div>
        </div>
      </aside>
    </div>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-2">{k}</dt>
      <dd className="num">{v}</dd>
    </div>
  );
}

type Phase = "idle" | "mint" | "approve" | "create" | "name" | "done";
const PHASES: { key: Exclude<Phase, "idle">; label: string }[] = [
  { key: "mint", label: "Mint test dollars" },
  { key: "approve", label: "Let the factory take the deposit" },
  { key: "create", label: "Create the vault and its ERC-8004 identity" },
  { key: "name", label: "Name the agent on ENS" },
];

function Sign({ body }: { body: Parameters<typeof api.prepare>[0] }) {
  const router = useRouter();
  const { address, isConnected } = useConnection();
  const chainId = CHAIN_ID[body.network];
  const info = NETWORK_INFO[body.network];
  const { data: q, error: prepError } = useQuery({ queryKey: ["prepare", body], queryFn: () => api.prepare(body), staleTime: 60_000 });
  const { data: gas } = useBalance({ address, chainId: chainId as never, query: { enabled: !!address } });
  const [phase, setPhase] = useState<Phase>("idle");
  const [done, setDone] = useState<Phase[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ vault: string; name: string | null; tx: string } | null>(null);
  const noGas = !!gas && gas.value === 0n;

  const total = useMemo(() => (q ? BigInt(q.capital) + BigInt(q.budget) + BigInt(q.fee) : 0n), [q]);

  async function create(p: Prepared) {
    if (!address) return;
    setErr(null);
    const finish = (ph: Phase) => setDone((d) => [...d, ph]);
    try {
      setPhase("mint");
      const bal = await read<bigint>(chainId, { address: p.usd, abi: erc20Abi, functionName: "balanceOf", args: [address] });
      if (bal < total) await send(chainId, { address: p.usd, abi: erc20Abi, functionName: "mint", args: [address, total - bal] });
      finish("mint");

      setPhase("approve");
      const allowance = await read<bigint>(chainId, { address: p.usd, abi: erc20Abi, functionName: "allowance", args: [address, p.factory] });
      if (allowance < total) await send(chainId, { address: p.usd, abi: erc20Abi, functionName: "approve", args: [p.factory, total] });
      finish("approve");

      setPhase("create");
      const t = p.terms;
      const lim = (l: typeof t.usdLimits) => ({ maxPerTrade: BigInt(l.maxPerTrade), dailyCap: BigInt(l.dailyCap), approvalAbove: BigInt(l.approvalAbove) });
      const receipt = await send(chainId, {
        address: p.factory,
        abi: factoryAbi,
        functionName: "createVault",
        args: [
          { usdLimits: lim(t.usdLimits), assetLimits: lim(t.assetLimits), maxImpactBps: t.maxImpactBps, budgetCap: BigInt(t.budgetCap), maxChargePerCycle: BigInt(t.maxChargePerCycle) },
          BigInt(p.capital),
          BigInt(p.budget),
          p.label,
          p.agentURI,
          p.config,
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
      setResult({ vault, name: mine?.name ?? null, tx: info.explorerTx(receipt.transactionHash) });
    } catch (e) {
      setErr(reason(e));
      setPhase("idle");
    }
  }

  return (
    <section>
      <h1 className="display text-[clamp(2.4rem,4.6vw,3.6rem)]">Review and sign.</h1>
      {prepError && <p className="mt-4 text-rust">{(prepError as Error).message}</p>}
      {!q ? (
        <div className="mt-8 space-y-3">
          <div className="skeleton h-5 w-2/3" />
          <div className="skeleton h-5 w-1/2" />
        </div>
      ) : (
        <>
          <dl className="panel mt-8 divide-y divide-[var(--rule)] text-[14.5px]">
            <Item k="Name" v={q.nameFree ? q.ensName : (q.nameNote?.match(/named (\S+)$/)?.[1] ?? q.ensName)} note={q.nameFree ? undefined : `${q.ensName} is taken`} />
            <Item k="Network" v={info.label} />
            <Item k="Team" v={`${q.team.length} advisors, ${q.tier}, ${q.pace} pace`} />
            <Item k="Capital" v={`${usd(Number(q.capital) / 1e6)} USD`} />
            <Item k="Operating budget" v={`${usd(Number(q.budget) / 1e6)} USD`} />
            <Item k="Creation fee" v={`${usd(Number(q.fee) / 1e6)} USD`} />
            <Item k="You deposit" v={`${usd(q.totalUsd)} test USD`} strong />
          </dl>
          <p className="mt-4 text-[13.5px] leading-relaxed text-ink-2">
            You sign up to four transactions from your wallet. The vault is yours: Moneta&apos;s runner can only trade inside your limits and charge the budget, and you can withdraw at any time.
          </p>

          <div className="mt-8">
            {!isConnected ? (
              <ConnectButton className="h-12 px-6" />
            ) : noGas ? (
              <p className="panel p-5 text-[14px]">
                This wallet has no {info.gas} for gas.{" "}
                <a className="btn-line" href={info.faucet} target="_blank" rel="noreferrer">
                  Get some from the faucet
                </a>
                , then come back.
              </p>
            ) : phase === "done" && result ? (
              <div className="panel p-6">
                <p className="display text-[28px]">{result.name ?? "Your agent"} is live.</p>
                <p className="mt-2 text-[14px] text-ink-2">The runner picks it up within 15 minutes and wakes the committee on its first check.</p>
                <div className="mt-5 flex flex-wrap items-center gap-4">
                  <button className="btn-accent" onClick={() => router.push(`/agents/${result.name ?? result.vault}`)}>
                    Open the dashboard <ArrowRight size={15} aria-hidden />
                  </button>
                  <a className="btn-line text-[14px]" href={result.tx} target="_blank" rel="noreferrer">
                    See the transaction
                  </a>
                </div>
              </div>
            ) : (
              <button className="btn-ink h-12 px-6 text-[15px]" disabled={phase !== "idle"} onClick={() => create(q)}>
                {phase === "idle" ? `Create ${q.ensName}` : "Working…"}
              </button>
            )}
            {err && <p className="mt-3 text-[14px] text-rust">{err}</p>}
          </div>

          {phase !== "idle" && (
            <ol className="mt-8 space-y-3">
              {PHASES.map((p) => {
                const ok = done.includes(p.key);
                const now = phase === p.key;
                return (
                  <li key={p.key} className={`flex items-center gap-3 text-[14.5px] ${ok ? "text-ink" : now ? "text-ink" : "text-ink-3"}`}>
                    <span className="grid size-6 place-items-center">
                      {ok ? <Check size={16} weight="bold" className="text-verdigris" aria-hidden /> : now ? <CircleNotch size={16} className="animate-spin" aria-hidden /> : <span className="size-1.5 rounded-full bg-[var(--rule-strong)]" />}
                    </span>
                    {p.label}
                    {now && p.key === "name" && <span className="label">about a minute, four transactions on Sepolia</span>}
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

function Item({ k, v, strong, note }: { k: string; v: string; strong?: boolean; note?: string }) {
  return (
    <div className="flex justify-between gap-4 px-5 py-3">
      <dt className="text-ink-2">{k}</dt>
      <dd className={`num text-right ${strong ? "font-medium" : ""}`}>
        {v}
        {note && <span className="label block font-sans">{note}</span>}
      </dd>
    </div>
  );
}
