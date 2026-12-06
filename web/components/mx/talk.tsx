"use client";
// The owner talks to the agent's committee: an instruction becomes a committee cycle now, signed by the owner's wallet.
// The committee follows it when it fits the profile and the limits, and says why when it does not. Owner only.
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { signMessage } from "wagmi/actions";
import { ArrowUpRight } from "@phosphor-icons/react";
import { API, api, instructionMessage, isLive, keyMessage, type Agent, type Cycle, type InstructResult, type PlanParams, type StopParams } from "@/lib/api";
import { wagmiConfig } from "@/lib/chain";
import { reason } from "@/lib/tx";
import { CopyLine } from "@/components/copy";
import { ADV, cap, money } from "./data";

const MAX = 500;

export function Talk({ a }: { a: Agent }) {
  const { address } = useConnection();
  const owner = isLive(a.live) ? a.live.owner : a.owner;
  if (!address || !owner || address.toLowerCase() !== owner.toLowerCase() || !a.policy) return null;
  return <TalkBox a={a} />;
}

function TalkBox({ a }: { a: Agent }) {
  const qc = useQueryClient();
  const name = a.name ?? a.label;
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<"idle" | "signing" | "working">("idle");
  const [started, setStarted] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InstructResult | null>(null);
  const busy = phase !== "idle";
  const suggestions = [
    { label: "Buy 50 USD more", text: `Buy 50 USD more of ${a.asset}.` },
    { label: "Set a stop loss 8% below", text: `Set a stop loss 8% below the current ${a.asset} price.` },
    { label: "Stop the DCA", text: "Stop the DCA plan." },
    { label: "Why the last move?", text: "Why did you make the last move?" },
  ];

  async function send() {
    const instruction = text.replace(/\s+/g, " ").trim();
    if (instruction.length < 3 || busy) return;
    setError(null);
    setResult(null);
    setPhase("signing");
    try {
      const message = instructionMessage(name, a.network, instruction, new Date().toISOString());
      const signature = await signMessage(wagmiConfig, { message });
      setPhase("working");
      setStarted(Date.now());
      const r = await api.instruct(name, { message, signature });
      setResult(r);
      if (r.ran) setText("");
      await qc.invalidateQueries({ queryKey: ["agent"] });
    } catch (e) {
      setError(reason(e));
    } finally {
      setPhase("idle");
    }
  }

  return (
    <section className="mx-card flex flex-col gap-4" aria-label="Talk to your committee">
      <div>
        <h3 className="text-[18px] font-bold">Talk to your committee</h3>
        <p className="mt-1 max-w-[68ch] text-[13px] leading-normal text-mx-soft">
          Tell it what you want. It meets now, follows you when it fits your profile and limits, and says why when it does not. Trades above ${money(a.policy?.approvalAboveUsd ?? 0)} still wait for your signature.
        </p>
      </div>
      <label htmlFor="talk" className="mx-well mx-field block transition-colors">
        <span className="sr-only">Your instruction</span>
        <textarea
          id="talk"
          rows={2}
          maxLength={MAX}
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
          }}
          placeholder={`Put 100 USD more into ${a.asset}`}
          className="block w-full resize-none bg-transparent text-[15px] leading-normal text-mx-text outline-none placeholder:text-[#4a515b]"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {suggestions.map((s) => (
          <button key={s.label} type="button" className="mx-btn mx-ghost mx-sm" disabled={busy} onClick={() => setText(s.text)}>
            {s.label}
          </button>
        ))}
        <button type="button" className="mx-btn mx-sm ml-auto" disabled={busy || text.trim().length < 3} onClick={send}>
          {phase === "signing" ? "Sign in your wallet" : phase === "working" ? "Working" : "Send"}
        </button>
      </div>
      {phase === "working" && <Working since={started} />}
      {error && <p className="text-[13px] text-mx-bad">{error}</p>}
      {result && <Answer r={result} asset={a.asset} />}
      <ConnectClaude a={a} />
    </section>
  );
}

function Working({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  const step = s < 15 ? "Reading the vault and the market" : s < 45 ? "The advisors are answering" : s < 75 ? "The Director decides and Risk reviews" : "Executing and writing the record";
  return (
    <div className="mx-well flex items-center justify-between gap-3" role="status" aria-live="polite">
      <span className="text-[14px] text-mx-soft">{step}. This takes 30 to 90 seconds.</span>
      <span className="mx-mono shrink-0 text-[13px] text-mx-muted">{s} s</span>
    </div>
  );
}

const price = (x: number) => (x >= 100 ? money(x) : x.toFixed(4));
const every = (h: number) => (h % 24 === 0 ? `every ${h / 24 === 1 ? "day" : `${h / 24} days`}` : `every ${h} h`);

/** One move in plain words. */
function move(action: string, usd: number, asset: string, plan?: PlanParams, stop?: StopParams) {
  const amt = `${money(usd)} USD`;
  switch (action) {
    case "buy":
      return `Buy ${amt} of ${asset}`;
    case "sell":
      return `Sell ${amt} of ${asset}`;
    case "add_liquidity":
      return `Move ${amt} of profit to the pool`;
    case "remove_liquidity":
      return `Take ${amt} out of the pool`;
    case "start_dca":
      return `Buy ${asset} in installments of ${amt}${plan ? `, ${plan.installments} times, ${every(plan.everyHours)}` : ""}`;
    case "stop_dca":
      return "Stop the DCA plan";
    case "set_stop":
      return stop ? `Set a ${stop.kind === "stop_loss" ? "stop loss" : "take profit"} at $${price(stop.triggerPrice)}, selling ${stop.sellPct}%` : "Set a stop order";
    case "clear_stop":
      return stop ? `Cancel the ${stop.kind === "stop_loss" ? "stop loss" : "take profit"}` : "Cancel the stop orders";
    default:
      return "Hold";
  }
}

const OUTCOME: Record<string, { text: string; tone: string }> = {
  executed: { text: "Done", tone: "text-mx-lime" },
  set: { text: "Saved as a standing order", tone: "text-mx-lime" },
  queued: { text: "Waits for your signature", tone: "text-mx-warn" },
  vetoed: { text: "Risk vetoed it", tone: "text-mx-warn" },
  blocked_by_guard: { text: "Stopped by your limits", tone: "text-mx-bad" },
  failed: { text: "Failed", tone: "text-mx-bad" },
  hold: { text: "No move", tone: "text-mx-muted" },
};

function Answer({ r, asset }: { r: InstructResult; asset: string }) {
  if (!r.ran || !r.cycle)
    return (
      <div className="mx-well">
        <p className="text-[14px] font-semibold">The committee did not meet</p>
        <p className="mt-1 whitespace-pre-line text-[13px] leading-normal text-mx-soft">{r.reason}</p>
      </div>
    );
  const c: Cycle = r.cycle;
  const out = OUTCOME[c.outcome] ?? { text: cap(c.outcome.replace(/_/g, " ")), tone: "text-mx-muted" };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-mx-muted">
        You asked: <span className="text-mx-soft">{r.instruction}</span>
      </p>
      {c.opinions.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {c.opinions.map((o) => (
            <div key={o.role} className="mx-well !p-3">
              <p className="text-[13px] font-semibold">
                {ADV[o.role]?.name ?? cap(o.role)} <span className="font-normal text-mx-soft">{move(o.action, o.amountUsd, asset, o.plan, o.stop)}</span>
              </p>
              <p className="mt-1 text-[13px] leading-normal text-mx-muted">{o.reasoning}</p>
            </div>
          ))}
        </div>
      )}
      <div className="mx-well flex flex-col gap-2">
        <p className="text-[14px] font-semibold">
          Director <span className="font-normal text-mx-text">{move(c.action, c.amountUsd, asset, c.plan, c.stop)}</span>
        </p>
        {c.reasoning && <p className="text-[13px] leading-normal text-mx-soft">{c.reasoning}</p>}
        {c.risk && (
          <p className="text-[13px] leading-normal text-mx-muted">
            Risk {c.risk.approve ? "approved" : "vetoed"}: {c.risk.reasoning}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-mx-line pt-2 text-[13px]">
          <span className={`font-semibold ${out.tone}`}>{out.text}</span>
          {c.detail && c.outcome !== "hold" && <span className="text-mx-muted">{c.detail}</span>}
          {c.tx && <Ext href={c.tx}>Transaction</Ext>}
          {c.paidTx && <Ext href={c.paidTx}>Payment</Ext>}
        </p>
        {c.outcome === "queued" && <p className="text-[13px] text-mx-warn">Approve or reject it in Waiting for you, at the top of this page.</p>}
      </div>
    </div>
  );
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="mx-link inline-flex items-center gap-0.5">
      {children}
      <ArrowUpRight size={11} aria-hidden />
    </a>
  );
}

/** One signature gives the owner an MCP key, so Claude (or any MCP client) can instruct this committee too. */
function ConnectClaude({ a }: { a: Agent }) {
  const name = a.name ?? a.label;
  const [busy, setBusy] = useState(false);
  const [command, setCommand] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const message = keyMessage(name, new Date().toISOString());
      const signature = await signMessage(wagmiConfig, { message });
      const k = await api.mcpKey(name, { message, signature });
      setCommand(`claude mcp add --transport http moneta ${API}/mcp --header "Authorization: Bearer ${k.token}"`);
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2.5 border-t border-mx-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold">Talk to it from Claude</p>
          <p className="mt-0.5 text-[13px] text-mx-muted">One signature gives Claude a key that only works for {name}.</p>
        </div>
        <button type="button" className="mx-btn mx-ghost mx-sm" disabled={busy} onClick={connect}>
          {busy ? "Sign in your wallet" : command ? "New key" : "Connect to Claude"}
        </button>
      </div>
      {command && (
        <>
          <CopyLine text={command} />
          <p className="text-[12px] text-mx-muted">Run it in your terminal. The key is shown once; a new key replaces this one.</p>
        </>
      )}
      {error && <p className="text-[13px] text-mx-bad">{error}</p>}
    </div>
  );
}
