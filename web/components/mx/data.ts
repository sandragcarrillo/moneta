import type { AdvisorRole, Answers, Network, ProfileName } from "@/lib/api";

/** Avatar tints per advisor, in the mockup's order. */
const TINTS: Record<AdvisorRole, [string, string]> = {
  steady: ["#2A2548", "#C9C2FF"],
  trend: ["#16304A", "#A9D3FF"],
  opportunities: ["#123A33", "#8BE3D0"],
  yield: ["#3A2E14", "#F5D08A"],
  news: ["#3A1E2A", "#F7B3CB"],
  flows: ["#22332A", "#B7E4A8"],
};

/** The two seats that are not advisors: the Director decides, Risk can veto. */
const SEAT_TINTS: Record<string, [string, string]> = {
  director: ["#2E2B1E", "#EDE3B5"],
  risk: ["#3A1D1D", "#F5A8A0"],
};

export const ADV: Record<AdvisorRole, { name: string; what: string }> = {
  steady: { name: "Steady", what: "Protects capital and the cash buffer" },
  trend: { name: "Trend", what: "Price trend from 1 hour to 7 days" },
  opportunities: { name: "Opportunities", what: "Pool vs market gaps, sharp drops" },
  yield: { name: "Yield", what: "When profit should go to the pool" },
  news: { name: "News", what: "Listings, outages and regulation, last 72 hours" },
  flows: { name: "Flows", what: "Activity on the asset's main network" },
};

export const advisorEns = (role: string) => `${role}.advisors.moneta.eth`;

export function avatarStyle(role: string, size = 38) {
  const [bg, fg] = TINTS[role as AdvisorRole] ?? SEAT_TINTS[role] ?? ["#262A31", "#C9CDD2"];
  return { width: size, height: size, background: bg, color: fg, fontSize: size > 32 ? 13 : 11 } as const;
}

export type TeamId = "guardian" | "balanced" | "momentum" | "income" | "contrarian" | "full";
export interface Team {
  id: TeamId;
  name: string;
  members: AdvisorRole[];
  why: string;
  fit: string;
}

export const TEAMS: Team[] = [
  { id: "guardian", name: "Guardian", members: ["steady", "yield", "news"], why: "Protects first. Buys slowly and keeps a big cash buffer.", fit: "Best for Conservative" },
  { id: "balanced", name: "Balanced", members: ["steady", "trend", "opportunities", "yield"], why: "Follows the trend but never leaves the band. Moves profit to the pool.", fit: "Best for Moderate" },
  { id: "momentum", name: "Momentum", members: ["trend", "opportunities", "flows", "news"], why: "Chases strong moves and reacts fast to news and to activity on the network.", fit: "Best for Aggressive" },
  { id: "income", name: "Income", members: ["steady", "yield", "flows"], why: "Focuses on pool fees and steady profit over price moves.", fit: "Good for Conservative or Moderate" },
  { id: "contrarian", name: "Contrarian", members: ["opportunities", "steady", "news"], why: "Buys sharp drops when the news does not justify them.", fit: "Good for Moderate" },
  { id: "full", name: "Full committee", members: ["steady", "trend", "opportunities", "yield", "news", "flows"], why: "All six advisors. Most complete view, highest cost.", fit: "Good for any profile" },
];

export const TEAM_FOR: Record<ProfileName, TeamId> = { conservative: "guardian", moderate: "balanced", aggressive: "momentum" };

/** The preset a set of advisors matches, if any. */
export function teamOf(members: string[]): Team | null {
  const key = [...members].sort().join(",");
  return TEAMS.find((t) => [...t.members].sort().join(",") === key) ?? null;
}

export const QUESTIONS: { key: keyof Answers; q: string; options: { value: string; label: string }[] }[] = [
  {
    key: "horizon",
    q: "When will you need this money?",
    options: [
      { value: "under_6_months", label: "Within 6 months" },
      { value: "6_to_24_months", label: "In 6 to 24 months" },
      { value: "over_2_years", label: "Not for 2 years or more" },
    ],
  },
  {
    key: "drop20",
    q: "If your portfolio drops 20% in a week, you…",
    options: [
      { value: "sell_everything", label: "Sell" },
      { value: "wait", label: "Wait" },
      { value: "buy_more", label: "Buy more" },
    ],
  },
  {
    key: "experience",
    q: "Your experience investing in crypto",
    options: [
      { value: "none", label: "None" },
      { value: "some", label: "Some" },
      { value: "a_lot", label: "Experienced" },
    ],
  },
  {
    key: "goal",
    q: "Your main goal",
    options: [
      { value: "protect_what_i_have", label: "Protect" },
      { value: "grow_steadily", label: "Grow steadily" },
      { value: "grow_fast", label: "Maximize" },
    ],
  },
  {
    key: "shareOfSavings",
    q: "What part of your savings is this?",
    options: [
      { value: "small", label: "A small part" },
      { value: "about_half", label: "About half" },
      { value: "almost_all", label: "Almost all of it" },
    ],
  },
];

/** Question 6. One asset per agent today: the vault trades it against test dollars in the Moneta pool. */
export const ASSETS: { id: string; label: string; network: Network | null; where: string }[] = [
  { id: "hbar", label: "HBAR", network: "hedera-testnet", where: "Hedera testnet" },
  { id: "eth", label: "ETH", network: "sepolia", where: "Ethereum Sepolia" },
  { id: "btc", label: "BTC", network: null, where: "" },
  { id: "stable", label: "Stablecoins", network: null, where: "" },
  { id: "sol", label: "SOL", network: null, where: "" },
  { id: "gold", label: "Tokenized gold", network: null, where: "" },
];

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const money = (x: number, d = 0) => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const pctOf = (x: number) => `${Math.round(x * 100)}%`;
export const band = (b: [number, number]) => `${Math.round(b[0] * 100)}–${Math.round(b[1] * 100)}%`;
/** Price of one cycle in cents, readable down to a tenth of a cent. */
export const cents = (usd: number) => {
  const c = usd * 100;
  return c >= 10 ? `${c.toFixed(0)}¢` : c >= 1 ? `${c.toFixed(1)}¢` : `${c.toFixed(2)}¢`;
};

export type Tone = "ok" | "warn" | "bad" | "mute";
/** Status words in a tone color: plain text, never a filled pill. */
const PILL: Record<Tone, string> = {
  ok: "text-mx-lime",
  warn: "text-mx-warn",
  bad: "text-mx-bad",
  mute: "text-mx-muted",
};
export const pillClass = (t: Tone) => `${PILL[t]} shrink-0 whitespace-nowrap text-[12.5px] font-medium`;
