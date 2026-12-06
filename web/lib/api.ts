// The Moneta server's API (agent/src/server.ts). Everything here is read-only, except sync after a createVault.
export const API = (process.env.NEXT_PUBLIC_MONETA_API ?? "http://localhost:8790").replace(/\/$/, "");

export type Network = "sepolia" | "hedera-testnet";
export type AdvisorRole = "steady" | "trend" | "opportunities" | "yield" | "news" | "flows";
export type Tier = "standard" | "pro";
export type Pace = "calm" | "normal" | "active";
export type ProfileName = "conservative" | "moderate" | "aggressive";

export interface Answers {
  horizon: "under_6_months" | "6_to_24_months" | "over_2_years";
  drop20: "sell_everything" | "wait" | "buy_more";
  experience: "none" | "some" | "a_lot";
  goal: "protect_what_i_have" | "grow_steadily" | "grow_fast";
  shareOfSavings: "small" | "about_half" | "almost_all";
}

export interface Policy {
  profile: ProfileName;
  score: number;
  assetBand: [number, number];
  lpBand: [number, number];
  maxTradeUsd: number;
  dailyCapUsd: number;
  approvalAboveUsd: number;
  maxImpactBps: number;
  advisors: AdvisorRole[];
}

export interface Opinion {
  role: AdvisorRole;
  action: string;
  amountUsd: number;
  confidence: number;
  reasoning: string;
}

export interface Cycle {
  at: string;
  action: string;
  amountUsd: number;
  outcome: string;
  detail: string | null;
  tx: string | null;
  reasoning: string | null;
  followed: string[];
  risk: { approve: boolean; reasoning: string } | null;
  opinions: Opinion[];
  chargeUsd: number;
  /** Opinions bought over x402 this cycle: HBAR on Hedera testnet or mUSD on Sepolia. */
  x402: { seat: string; amount: number; unit: string; usd: number; url: string }[];
  paidTx: string | null;
  receiptHash: string | null;
  hcs: string | null;
  seq: number | null;
  number: number;
  guardNotes: string[];
  ens: string | null;
  portfolioUsd: number | null;
}

export interface PendingTrade {
  id: number;
  side: "buy" | "sell";
  amountIn: number;
  amountUsd: number;
  createdAt: string;
}

export interface LiveVault {
  network: Network;
  vault: `0x${string}`;
  owner: `0x${string}`;
  agentId: number;
  price: number;
  cashUsd: number;
  asset: number;
  assetUsd: number;
  totalUsd: number;
  budget: { usd: number; capUsd: number; maxChargePerCycleUsd: number; totalChargedUsd: number };
  pendingTrades: PendingTrade[];
  today: { buysUsd: number; buyCapUsd: number; sellsUsd: number; sellCapUsd: number };
  fee: {
    basePct: number;
    nowPct: number;
    minPct: number;
    identity: { pct: number; applies: boolean };
    volume: { pct: number; applies: boolean };
    liquidity: { pct: number; applies: boolean };
  };
}

export interface Agent {
  name: string | null;
  label: string;
  network: Network;
  networkLabel: string;
  asset: string;
  vault: `0x${string}`;
  agentId: number;
  owner: `0x${string}`;
  createdAt: string | null;
  profile: ProfileName | null;
  policy: Policy | null;
  team: { advisors: AdvisorRole[]; tier: Tier; pace: Pace; paceLabel: string } | null;
  live: LiveVault | { error: string };
  lastCycle: Cycle | null;
  cycles?: Cycle[];
  links: { vault: string; ens: string | null; created: string | null };
}

export interface Estimate {
  network: Network;
  team: AdvisorRole[];
  tier: Tier;
  pace: Pace;
  paceLabel: string;
  cyclesLastWeek: number;
  days: number;
  cyclesPerMonth: number;
  perCycleUsd: number;
  newsPerRunUsd: number | null;
  monthModelUsd: number;
  monthUsd: number;
  margin: number;
}

export interface Prepared {
  network: Network;
  chainId: number;
  factory: `0x${string}`;
  usd: `0x${string}`;
  policy: Policy;
  price: number;
  terms: {
    usdLimits: { maxPerTrade: string; dailyCap: string; approvalAbove: string };
    assetLimits: { maxPerTrade: string; dailyCap: string; approvalAbove: string };
    maxImpactBps: number;
    budgetCap: string;
    maxChargePerCycle: string;
  };
  capital: string;
  budget: string;
  fee: string;
  label: string;
  ensName: string;
  agentURI: string;
  config: string;
  nameFree: boolean;
  nameNote: string | null;
  team: AdvisorRole[];
  tier: Tier;
  pace: Pace;
  estimate: Estimate;
  budgetCapUsd: number;
  maxChargePerCycleUsd: number;
  totalUsd: number;
}

export interface NameCheck {
  label: string;
  valid: boolean;
  free: boolean;
  name?: string;
  suggestion: string | null;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

/** One seat's record: opinions marked against the market hours later, its version and the versions fired before it. */
export interface Judged {
  calls: number;
  trades: number;
  right: number;
  stayedOut: number;
  /** Average score minus 50: 0 is the same as doing nothing, below 0 the trades lost. */
  edge: number | null;
}
export interface SeatRecord {
  seat: string;
  ens: string;
  version: number;
  agentId: number | null;
  average: number | null;
  opinions: number;
  judged: Judged;
  recent: { at: string; net: Network; version: number; action: string; movePct: number; score: number; tx: string | null }[];
  fired: { version: number; agentId: number | null; at: string; average: number; opinions: number; judged: Judged; postMortem: string; lessons: string; successorAgentId: number | null; ens: string | null }[];
}
export interface Advisors {
  horizonHours: number;
  fireBelow: number;
  window: number;
  reputationRegistry: string;
  seats: SeatRecord[];
}

export const api = {
  advisors: () => call<Advisors>("/api/advisors"),
  agents: (owner?: string) => call<Agent[]>(`/api/agents${owner ? `?owner=${owner}` : ""}`),
  agent: (name: string, cycles = 20) => call<Agent[]>(`/api/agents/${encodeURIComponent(name)}?cycles=${cycles}`),
  profile: (answers: Answers) => call<Policy>("/api/profile", { method: "POST", body: JSON.stringify(answers) }),
  estimate: (network: Network, team: AdvisorRole[], tier: Tier, pace: Pace) =>
    call<Estimate>(`/api/estimate?network=${network}&team=${team.join(",")}&tier=${tier}&pace=${pace}`),
  name: (label: string) => call<NameCheck>(`/api/names/${encodeURIComponent(label)}`),
  prepare: (body: { network: Network; label: string; answers: Answers; team: AdvisorRole[]; tier: Tier; pace: Pace; capitalUsd: number; budgetUsd: number }) =>
    call<Prepared>("/api/prepare", { method: "POST", body: JSON.stringify(body) }),
  sync: () => call<{ name: string | null; vault: string; network: Network }[]>("/api/agents/sync", { method: "POST" }),
};

export const isLive = (v: Agent["live"]): v is LiveVault => !("error" in v);
