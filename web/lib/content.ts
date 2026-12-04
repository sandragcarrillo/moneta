import type { AdvisorRole, Answers, Pace, ProfileName } from "./api";

export const ADVISORS: { role: AdvisorRole; name: string; does: string; reads: string }[] = [
  { role: "steady", name: "Steady", does: "Keeps you inside your allocation bands and checks that fees and price impact do not eat the expected gain.", reads: "Vault balances, your profile, pool depth" },
  { role: "trend", name: "Trend", does: "Reads price momentum and leans with clear trends, against noise.", reads: "Price history from 1 hour to 7 days" },
  { role: "opportunities", name: "Opportunities", does: "Looks for asymmetric chances: the pool drifting from the market, sharp drops inside longer uptrends. Sizes small.", reads: "Pool state, live price and history" },
  { role: "yield", name: "Yield", does: "Decides when realized profit should become liquidity in the pool, weighing fees and the hook's discounts.", reads: "Hook stats, pool fee growth" },
  { role: "news", name: "News", does: "Searches the last 72 hours for listings, outages, regulation and unlocks that could move the asset.", reads: "Web search, at most twice a day" },
  { role: "flows", name: "Flows", does: "Reads activity on the asset's main network. A slow signal, rarely enough alone.", reads: "Mainnet blocks, fees and staking" },
];
export const ADVISOR_NAME: Record<string, string> = Object.fromEntries(ADVISORS.map((a) => [a.role, a.name]));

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
    q: "If it drops 20% in a week, what do you do?",
    options: [
      { value: "sell_everything", label: "Sell everything" },
      { value: "wait", label: "Wait it out" },
      { value: "buy_more", label: "Buy more" },
    ],
  },
  {
    key: "experience",
    q: "How much have you invested in crypto?",
    options: [
      { value: "none", label: "Never" },
      { value: "some", label: "A little" },
      { value: "a_lot", label: "A lot" },
    ],
  },
  {
    key: "goal",
    q: "What are you after?",
    options: [
      { value: "protect_what_i_have", label: "Protect what I have" },
      { value: "grow_steadily", label: "Grow steadily" },
      { value: "grow_fast", label: "Grow fast" },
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

export const PROFILE_LINE: Record<ProfileName, string> = {
  conservative: "Mostly dollars, small positions, the owner signs off early.",
  moderate: "A balanced mix, room to buy dips, approval on larger trades.",
  aggressive: "Mostly the asset, bigger trades, approval only on the largest.",
};

export const PACES: { pace: Pace; name: string; line: string }[] = [
  { pace: "calm", name: "Calm", line: "Wakes on 3% moves, otherwise every 2 days" },
  { pace: "normal", name: "Normal", line: "Wakes on 1.5% moves, otherwise daily" },
  { pace: "active", name: "Active", line: "Wakes on 0.75% moves, otherwise every 6 hours" },
];

export const usd = (x: number, digits = 2) => x.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
