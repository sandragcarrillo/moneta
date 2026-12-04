// The finance team: advisors give opinions in parallel, the Directora decides, Riesgo can veto.
// All three run on Claude with structured output; code (guard.ts) has the last word.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { env, ASSET } from "./config.js";
import type { AdvisorRole, Policy } from "./profile.js";
import type { Snapshot } from "./snapshot.js";
import { forModel } from "./snapshot.js";

const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
const MODEL = "claude-opus-5-5";

export const ACTIONS = ["buy", "sell", "add_liquidity", "hold"] as const;
export type Action = (typeof ACTIONS)[number];

const Opinion = z.object({
  action: z.enum(ACTIONS),
  amountUsd: z.number().describe("USD amount of the move, 0 for hold"),
  confidence: z.number().describe("0 to 1"),
  reasoning: z.string().describe("Two or three sentences in English, plain words, no hype"),
});
export type Opinion = z.infer<typeof Opinion>;

const Decision = Opinion.extend({
  followed: z.array(z.string()).describe("Advisor roles (steady, trend, opportunities) whose opinion the decision follows, fully or partly"),
});
export type Decision = z.infer<typeof Decision>;

const Review = z.object({
  approve: z.boolean(),
  reasoning: z.string().describe("Two sentences in English"),
});
export type Review = z.infer<typeof Review>;

const SYM = ASSET.symbol;
const SHARED = `You work inside Moneta, an investment agent that manages one owner's portfolio on ${ASSET.chainName}.
The portfolio holds three things: USD (stable), ${SYM}, and committed liquidity in the Moneta USD/${SYM} Uniswap v4 pool. In the state, "asset" means ${SYM}.
The owner's risk profile and allocation bands were set by code from a questionnaire; you decide inside them, never outside.
Possible moves: buy (spend USD on ${SYM}), sell (sell ${SYM} for USD), add_liquidity (move realized profit into the pool as full-range liquidity, which earns fees and lowers the agent's swap fee), hold (do nothing).
Rules that always hold: profit goes to the pool, not to new bets; doing nothing is a valid and often correct answer; never chase a move to look busy.
Amounts are in USD. Write reasoning in English, plain words, no hype, no exclamation marks.`;

const ROLES: Record<AdvisorRole, string> = {
  steady:
    "You are Steady, the capital-preservation advisor. You care about staying inside the bands, keeping a USD buffer, and avoiding trades whose fee and price impact eat the expected gain. You rebalance only when a share is outside its band.",
  trend:
    `You are Trend, the trend advisor. You read the ${SYM}/USD history (1h to 7 days) and lean with clear trends, against noise. A move under 2% over a day is noise.`,
  opportunities:
    "You are Opportunities, the opportunities advisor. You look for asymmetric chances: the pool price drifting from the market price, a sharp drop inside a longer uptrend, profit ready to sweep into the pool. You size small.",
};

async function ask<T extends z.ZodType>(system: string, user: string, schema: T, maxTokens = 4000): Promise<z.infer<T> | null> {
  const res = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  } as any);
  if (res.stop_reason === "refusal" || !res.parsed_output) return null;
  return res.parsed_output as z.infer<T>;
}

export interface CommitteeResult {
  opinions: { role: AdvisorRole; opinion: Opinion | null }[];
  decision: Decision | null;
  review: Review | null;
}

export async function runCommittee(policy: Policy, snap: Snapshot): Promise<CommitteeResult> {
  const state = JSON.stringify(forModel(snap), null, 2);
  const limits = `Hard limits: max ${policy.maxTradeUsd} USD per trade, ${policy.dailyCapUsd} USD per day, trades over ${policy.approvalAboveUsd} USD wait for the owner's approval. The pool is thin: a trade above pool.maxTradeForImpactUsd (${snap.pool.maxTradeForImpactUsd.toFixed(0)} USD now) moves the price more than ${policy.maxImpactBps / 100}% and the Moneta hook reverts it.`;

  const opinions = await Promise.all(
    policy.advisors.map(async (role) => ({
      role,
      opinion: await ask(`${SHARED}\n\n${ROLES[role]}`, `Current state:\n${state}\n\n${limits}\n\nGive your opinion for this cycle.`, Opinion),
    })),
  );

  const decision = await ask(
    `${SHARED}\n\nYou are the Director. You hired the advisors below for this owner. Weigh their opinions against the state and the profile, then decide one move. You may overrule them; say why.`,
    `Current state:\n${state}\n\n${limits}\n\nAdvisors:\n${JSON.stringify(opinions, null, 2)}\n\nDecide this cycle's move.`,
    Decision,
  );
  if (!decision || decision.action === "hold") return { opinions, decision, review: null };

  const review = await ask(
    `${SHARED}\n\nYou are Risk. You do not propose moves; you only approve or veto the Director's decision. Veto when the move breaks a band, fights the owner's profile, costs more in fees and impact than it can reasonably earn, or rests on weak reasoning. Approve otherwise.`,
    `Current state:\n${state}\n\n${limits}\n\nDecision to review:\n${JSON.stringify(decision, null, 2)}`,
    Review,
  );
  return { opinions, decision, review };
}
