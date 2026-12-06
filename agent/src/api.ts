// What the web app and the MCP tools read: agents, their live vaults, their cycles, quotes and estimates.
// Reads only. Writing to chain happens in the runner queue (server.ts) or from the owner's own wallet.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import type { Address } from "viem";
import type { Network } from "./config.js";
import { ALL_ADVISORS, scoreProfile, type AdvisorRole, type Answers } from "./profile.js";
import type { Tier } from "./pricing.js";
import { PACES } from "./triggers.js";
import type { Pace } from "./team.js";
import { net, NETWORKS } from "./nets.js";
import { listAgents, policyOf, teamOf, stateDirOf, type AgentRecord } from "./agents.js";
import { estimateMonth } from "./estimate.js";
import { configFor, quote, validLabel, BUDGET_CAP_USD, MAX_CHARGE_PER_CYCLE_USD } from "./create.js";
import { isLabelFree, freeLabel } from "./ens/name-agent.js";
import { ROOT_NAME } from "./ens/ens.js";
import { readStrategies, type Strategies, type StopKind } from "./strategy-state.js";

/** JSON with bigints as decimal strings. */
export const toJson = (x: unknown) => JSON.parse(JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

const live = new Map<string, { at: number; v: Awaited<ReturnType<ReturnType<typeof net>["vault"]>> }>();
async function liveVault(a: AgentRecord) {
  const key = `${a.network}:${a.vault.toLowerCase()}`;
  const hit = live.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const v = await net(a.network).vault(a.vault);
  live.set(key, { at: Date.now(), v });
  return v;
}

type PlanParams = { everyHours: number; installments: number } | null;
type StopParams = { kind: StopKind; triggerPrice: number; sellPct: number } | null;

export interface CycleSummary {
  at: string;
  action: string;
  amountUsd: number;
  /** start_dca: the plan the Director asked for (before the code check). Absent in cycles from before strategies. */
  plan: PlanParams;
  /** set_stop / clear_stop: the order the Director asked for. */
  stop: StopParams;
  outcome: string;
  detail: string | null;
  tx: string | null;
  reasoning: string | null;
  followed: string[];
  risk: { approve: boolean; reasoning: string } | null;
  opinions: { role: string; action: string; amountUsd: number; plan: PlanParams; stop: StopParams; confidence: number; reasoning: string }[];
  chargeUsd: number;
  /** Opinions bought over x402 this cycle: HBAR on Hedera testnet or mUSD on Sepolia, on the agent's network. */
  x402: { seat: string; amount: number; unit: string; usd: number; url: string }[];
  paidTx: string | null;
  receiptHash: string | null;
  hcs: string | null;
  /** Sequence number of this cycle's message on the HCS topic. */
  seq: number | null;
  /** 1 for the agent's first cycle. */
  number: number;
  guardNotes: string[];
  ens: string | null;
  portfolioUsd: number | null;
  /** What the owner asked, when the owner started this cycle. */
  ownerAsk: string | null;
  /** A queued trade's id in the vault, for the owner's approval. */
  pendingId: number | null;
}

function summarize(j: any, number: number): CycleSummary {
  const d = j.committee?.decision;
  return {
    at: j.snapshot?.at,
    action: d?.action ?? "none",
    amountUsd: d?.amountUsd ?? 0,
    plan: d?.plan ?? null,
    stop: d?.stop ?? null,
    outcome: j.outcome?.status ?? "unknown",
    detail: j.outcome?.detail ?? null,
    tx: j.outcome?.tx ?? null,
    reasoning: d?.reasoning ?? null,
    followed: d?.followed ?? [],
    risk: j.committee?.review ?? null,
    opinions: (j.committee?.opinions ?? [])
      .filter((o: any) => o.opinion)
      .map((o: any) => ({ role: o.role, action: o.opinion.action, amountUsd: o.opinion.amountUsd, plan: o.opinion.plan ?? null, stop: o.opinion.stop ?? null, confidence: o.opinion.confidence, reasoning: o.opinion.reasoning })),
    chargeUsd: j.payment?.owedUsd ?? j.bill?.chargeUsd ?? 0,
    x402: (j.committee?.purchases ?? []).map((p: any) => ({
      seat: p.seat,
      amount: p.amount ?? Number(p.tinybars) / 1e8, // cycles from before Sepolia settlement carried tinybars only
      unit: p.unit ?? "HBAR",
      usd: p.usd,
      url: p.url,
    })),
    paidTx: j.payment?.tx ?? null,
    receiptHash: j.payment?.receiptHash ?? null,
    hcs: j.hcs?.url ?? null,
    seq: j.hcs?.sequence ?? null,
    number,
    guardNotes: j.outcome?.guardNotes ?? [],
    ens: j.ens ?? null,
    portfolioUsd: j.snapshot?.portfolio?.totalUsd ?? null,
    ownerAsk: j.ownerAsk?.text ?? null,
    pendingId: j.outcome?.pendingId ?? null,
  };
}

export function cyclesOf(a: AgentRecord, limit = 10): CycleSummary[] {
  const dir = path.join(stateDirOf(a), "cycles");
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).sort();
  return files
    .map((f, i) => ({ f, n: i + 1 }))
    .reverse()
    .slice(0, limit)
    .map(({ f, n }) => summarize(JSON.parse(readFileSync(path.join(dir, f), "utf8")), n));
}

/** One cycle file of an agent, numbered like the list. */
export function cycleFromFile(a: AgentRecord, file: string): CycleSummary {
  const dir = path.join(stateDirOf(a), "cycles");
  const n = readdirSync(dir).sort().indexOf(path.basename(file)) + 1;
  return summarize(JSON.parse(readFileSync(file, "utf8")), n || 1);
}

export function strategiesOf(a: AgentRecord): Strategies {
  const s = readStrategies(stateDirOf(a));
  return { ...s, log: s.log.slice(-20).reverse() };
}

function links(a: AgentRecord) {
  const n = net(a.network);
  return {
    vault: n.address(a.vault),
    ens: a.name ? `https://sepolia.app.ens.domains/${a.name}` : null,
    created: a.tx ?? null,
  };
}

/** One agent on one network: config, live vault and recent cycles. */
export async function agentView(a: AgentRecord, opts: { cycles?: number } = {}) {
  const policy = policyOf(a);
  const team = teamOf(a);
  const vault = await liveVault(a).catch((e: Error) => ({ error: e.message }));
  const cycles = cyclesOf(a, opts.cycles ?? 1);
  return {
    name: a.name,
    label: a.label,
    network: a.network,
    networkLabel: net(a.network).label,
    asset: net(a.network).asset.symbol,
    vault: a.vault,
    agentId: a.agentId,
    owner: "owner" in vault ? vault.owner : a.owner,
    createdAt: a.createdAt || null,
    profile: policy?.profile ?? null,
    policy,
    team: policy || team ? { advisors: team?.advisors ?? policy?.advisors ?? [], tier: team?.tier ?? "standard", pace: team?.pace ?? "normal", paceLabel: PACES[(team?.pace ?? "normal") as Pace].label } : null,
    live: vault,
    lastCycle: cycles[0] ?? null,
    /** Standing DCA plan and stop orders, plus the last runs code made for them. */
    strategies: strategiesOf(a),
    cycles: opts.cycles ? cycles : undefined,
    links: links(a),
  };
}

export async function listAgentViews(filter: { owner?: string; network?: Network } = {}) {
  const views = await Promise.all(listAgents().filter((a) => !filter.network || a.network === filter.network).map((a) => agentView(a)));
  return views.filter((v) => !filter.owner || v.owner.toLowerCase() === filter.owner.toLowerCase());
}

/** All networks an ENS name (or label, or vault) runs on. */
export async function agentByName(q: string, cycles = 10) {
  const s = q.toLowerCase().replace(new RegExp(`\\.${ROOT_NAME.replace(".", "\\.")}$`), "");
  const matches = listAgents().filter((a) => a.label === s || a.name === q.toLowerCase() || a.vault.toLowerCase() === s);
  return Promise.all(matches.map((a) => agentView(a, { cycles })));
}

export interface CreateRequest {
  network: Network;
  label: string;
  answers: Answers;
  team?: AdvisorRole[];
  tier?: Tier;
  pace?: Pace;
  capitalUsd: number;
  budgetUsd: number;
}

/** Profile, team, monthly estimate and the createVault call the owner's wallet will send. */
export async function prepareCreate(r: CreateRequest) {
  if (!NETWORKS.includes(r.network)) throw new Error(`network must be one of ${NETWORKS.join(", ")}`);
  if (!validLabel(r.label)) throw new Error("label must be 3 to 32 lowercase letters, digits or hyphens");
  if (!(r.capitalUsd > 0)) throw new Error("capitalUsd must be positive");
  if (!(r.budgetUsd > 0 && r.budgetUsd <= BUDGET_CAP_USD)) throw new Error(`budgetUsd must be between 0 and ${BUDGET_CAP_USD}`);
  const cfg = configFor(r.answers, r.team, r.tier, r.pace);
  const [q, estimate, free] = await Promise.all([quote(r.network, r.label, cfg, r.capitalUsd, r.budgetUsd), estimateMonth(r.network, cfg.team, cfg.tier, cfg.pace), isLabelFree(r.label)]);
  return toJson({
    ...q,
    nameFree: free,
    nameNote: free ? null : `${r.label}.${ROOT_NAME} is taken; the agent will be named ${await freeLabel(r.label)}.${ROOT_NAME}`,
    team: cfg.team,
    tier: cfg.tier,
    pace: cfg.pace,
    estimate,
    budgetCapUsd: BUDGET_CAP_USD,
    maxChargePerCycleUsd: MAX_CHARGE_PER_CYCLE_USD,
    totalUsd: Number(q.capital + q.budget + q.fee) / 1e6,
  });
}

export function profileFor(answers: Answers) {
  return scoreProfile(answers);
}

export async function nameCheck(label: string) {
  if (!validLabel(label)) return { label, valid: false, free: false, suggestion: null };
  const free = await isLabelFree(label);
  return { label, valid: true, free, name: `${label}.${ROOT_NAME}`, suggestion: free ? null : `${await freeLabel(label)}.${ROOT_NAME}` };
}

export const ADVISORS = ALL_ADVISORS;
export type { Address };
