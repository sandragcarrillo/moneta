// What each cycle costs Moneta in model usage, and what Moneta charges the owner for it.
// List prices from Anthropic's model docs (USD per million tokens), checked 2026-12-04.
import type { AdvisorRole } from "./profile.js";

export type Model = "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5";

export const PRICES: Record<Model, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 }, // prompts up to 100K tokens
};
export const WEB_SEARCH_USD = 10 / 1000;

export type Seat = AdvisorRole | "director" | "risk";

/** Standard team: cheap but capable advisors. The strongest model where the decision is made and checked. */
export const SEAT_MODEL: Record<Seat, Model> = {
  steady: "claude-haiku-5-5",
  trend: "claude-haiku-5-5",
  opportunities: "claude-haiku-5-5",
  yield: "claude-haiku-5-5",
  flows: "claude-haiku-5-5",
  news: "claude-sonnet-5-5", // reads and weighs search results
  director: "claude-opus-5-5",
  risk: "claude-opus-5-5",
};

/** Team tier the owner picks: standard (Haiku advisors) or pro (Sonnet advisors). News, Director and Risk are the same in both. */
export type Tier = "standard" | "pro";
export function seatModel(seat: Seat, tier: Tier): Model {
  if (tier === "pro" && !["news", "director", "risk"].includes(seat)) return "claude-sonnet-5-5";
  return SEAT_MODEL[seat];
}

/** Model cost per seat per cycle, measured on testnet receipts (2026-12-04). Defaults for estimates and published prices. */
export const MEASURED_SEAT_USD: Record<string, number> = {
  "claude-haiku-5-5": 0.0004, // desk advisor, standard
  "claude-sonnet-5-5": 0.0052, // desk advisor, pro
  news: 0.06, // Sonnet + one web search, fresh; cached for 12 hours
  director: 0.017,
  risk: 0.011,
};

/** Moneta's margin over model cost. The owner pays cost × (1 + MARGIN) from the operating budget. */
export const MARGIN = 0.3;

export interface Usage {
  seat: Seat;
  model: string;
  inputTokens: number;
  outputTokens: number;
  searches: number;
}

export function costUsd(u: Usage): number {
  if (u.model === "cached") return 0;
  const p = PRICES[u.model as Model] ?? PRICES["claude-opus-5-5"]; // a fallback model is billed at Opus prices, the safe side
  return (u.inputTokens * p.input + u.outputTokens * p.output) / 1e6 + u.searches * WEB_SEARCH_USD;
}

export function receipt(usages: Usage[]) {
  const lines = usages.map((u) => ({ ...u, costUsd: costUsd(u) }));
  const modelCostUsd = lines.reduce((s, l) => s + l.costUsd, 0);
  return { lines, modelCostUsd, chargeUsd: modelCostUsd * (1 + MARGIN) };
}
