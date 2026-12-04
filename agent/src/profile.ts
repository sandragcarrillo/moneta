// The owner's risk profile is computed by code, never by an LLM. The LLM agents decide inside these bands.

export type ProfileName = "conservative" | "moderate" | "aggressive";
export type AdvisorRole = "steady" | "trend" | "opportunities" | "yield" | "news" | "flows";
export const ALL_ADVISORS: AdvisorRole[] = ["steady", "trend", "opportunities", "yield", "news", "flows"];

export interface Answers {
  /** When will you need this money? */
  horizon: "under_6_months" | "6_to_24_months" | "over_2_years";
  /** If your investment drops 20% in a week, what do you do? */
  drop20: "sell_everything" | "wait" | "buy_more";
  /** How much experience do you have investing in crypto? */
  experience: "none" | "some" | "a_lot";
  /** What are you after? */
  goal: "protect_what_i_have" | "grow_steadily" | "grow_fast";
  /** What part of your savings is this? */
  shareOfSavings: "small" | "about_half" | "almost_all";
}

export interface Policy {
  profile: ProfileName;
  score: number;
  /** Share of the portfolio (USD value) that may sit in the volatile asset (HBAR or ETH), min and max. */
  assetBand: [number, number];
  /** Share of the portfolio that should sit as committed liquidity in the Moneta pool. */
  lpBand: [number, number];
  maxTradeUsd: number;
  dailyCapUsd: number;
  approvalAboveUsd: number;
  maxImpactBps: number;
  /** Suggested team. The owner can add or remove advisors (usage-billed). */
  advisors: AdvisorRole[];
}

const POINTS: { [K in keyof Answers]: Record<Answers[K], number> } = {
  horizon: { under_6_months: 0, "6_to_24_months": 1, over_2_years: 2 },
  drop20: { sell_everything: 0, wait: 1, buy_more: 2 },
  experience: { none: 0, some: 1, a_lot: 2 },
  goal: { protect_what_i_have: 0, grow_steadily: 1, grow_fast: 2 },
  shareOfSavings: { almost_all: 0, about_half: 1, small: 2 },
};

export const POLICIES: Record<ProfileName, Omit<Policy, "profile" | "score">> = {
  conservative: {
    assetBand: [0.1, 0.3],
    lpBand: [0.2, 0.5],
    maxTradeUsd: 100,
    dailyCapUsd: 300,
    approvalAboveUsd: 50,
    maxImpactBps: 30,
    advisors: ["steady", "yield"],
  },
  moderate: {
    assetBand: [0.25, 0.55],
    lpBand: [0.1, 0.4],
    maxTradeUsd: 250,
    dailyCapUsd: 800,
    approvalAboveUsd: 150,
    maxImpactBps: 60,
    advisors: ["steady", "trend", "yield", "news"],
  },
  aggressive: {
    assetBand: [0.45, 0.8],
    lpBand: [0, 0.3],
    maxTradeUsd: 500,
    dailyCapUsd: 2000,
    approvalAboveUsd: 300,
    maxImpactBps: 100,
    advisors: ["steady", "trend", "opportunities", "yield", "news", "flows"],
  },
};

export function scoreProfile(a: Answers): Policy {
  const score = (Object.keys(POINTS) as (keyof Answers)[]).reduce(
    (sum, k) => sum + (POINTS[k] as Record<string, number>)[a[k]],
    0,
  );
  let profile: ProfileName = score <= 3 ? "conservative" : score <= 6 ? "moderate" : "aggressive";
  // Hard rules that override the score.
  if (a.horizon === "under_6_months" || a.drop20 === "sell_everything") profile = "conservative";
  if (a.shareOfSavings === "almost_all" && profile === "aggressive") profile = "moderate";
  return { profile, score, ...POLICIES[profile] };
}
