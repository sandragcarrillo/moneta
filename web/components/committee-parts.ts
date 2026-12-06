import { Compass, Crosshair, Newspaper, Plant, ShieldCheck, ShieldWarning, TrendUp, Waves, type Icon } from "@phosphor-icons/react";
import { avatarStyle } from "./mx/data";

/** Same icons as the app's advisor avatars (mx/setup.tsx). */
export const ICON: Record<string, Icon> = {
  steady: ShieldCheck,
  trend: TrendUp,
  opportunities: Crosshair,
  yield: Plant,
  news: Newspaper,
  flows: Waves,
  director: Compass,
  risk: ShieldWarning,
};

export const TEAL = "#6fd8c4";
export const LIME = "#b6f25a";

type Kind = "rest" | "guard" | "out" | "pool" | "in" | "other";

/** What an action does to the money: in, out, into a pool, a guard, or nothing. Works for actions added later. */
const kind = (action: string): Kind => {
  const a = action.toLowerCase();
  if (/^(hold|wait|none|skip)/.test(a)) return "rest";
  if (/stop|limit|guard|cap/.test(a)) return "guard";
  if (/sell|remove|exit|withdraw|close|reduce/.test(a)) return "out";
  if (/liquidity|^add|provide|rebalance/.test(a)) return "pool";
  if (/buy|dca|accumulate|start/.test(a)) return "in";
  return "other";
};

const TONE_VAR: Record<Kind, string> = { rest: "var(--ink-3)", guard: "var(--bronze)", out: "var(--rust)", pool: TEAL, in: "var(--verdigris)", other: "var(--ink-2)" };
/** The same tones as literal colors, for WebGL materials (the landing always wears the dark app skin). */
const TONE_HEX: Record<Kind, string> = { rest: "#9aa0a6", guard: "#f2b45a", out: "#ff8a7a", pool: TEAL, in: LIME, other: "#c9cdd2" };

/** The color of an action, as a CSS value. */
export const tone = (action: string) => TONE_VAR[kind(action)];
/** The color of an action, as a hex for three.js. */
export const toneHex = (action: string) => TONE_HEX[kind(action)];

const UPPER = new Set(["dca", "lp", "usd", "eth", "btc", "hbar", "tp", "sl"]);
/** start_dca reads "start DCA", set_stop "set stop", add_liquidity "add liquidity". */
export const verb = (action: string) =>
  action
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => (UPPER.has(w.toLowerCase()) ? w.toUpperCase() : w.toLowerCase()))
    .join(" ");

/** An advisor's avatar tint: dark body and light ink. */
export const seatColors = (role: string) => {
  const { background, color } = avatarStyle(role);
  return { bg: background as string, fg: color as string };
};
