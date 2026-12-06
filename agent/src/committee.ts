// The finance team: advisors give opinions in parallel, the Director decides, Risk can veto.
// All run on Claude with structured output; code (guard.ts) has the last word. Every call is metered for billing.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { env, NETWORK, STATE_DIR, type Network } from "./config.js";
import { STRATEGY_MIX, type AdvisorRole, type Policy } from "./profile.js";
import type { Snapshot } from "./snapshot.js";
import { forModel } from "./snapshot.js";
import { yieldDesk, flowsDesk } from "./desks.js";
import { seatModel, type Seat, type Tier, type Usage } from "./pricing.js";
import { buyOpinion, teamUrl, type Purchase } from "./x402.js";
import { lessonsFor, trackRecord, HORIZON_H } from "./reputation.js";
import { ACTIONS, type Action } from "./actions.js";
import { readStrategies, describeStrategies } from "./strategy-state.js";

const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });

export { ACTIONS, type Action };

const Opinion = z.object({
  action: z.enum(ACTIONS),
  amountUsd: z.number().describe("USD amount of the move; for start_dca the USD of each installment; 0 for hold, stop_dca, set_stop and clear_stop"),
  plan: z
    .object({
      everyHours: z.number().describe("Hours between installments"),
      installments: z.number().describe("How many installments in the plan"),
    })
    .nullable()
    .describe("start_dca only; null for every other move"),
  stop: z
    .object({
      kind: z.enum(["stop_loss", "take_profit"]),
      triggerPrice: z.number().describe("Market USD per asset that fires the order"),
      sellPct: z.number().describe("Share of the asset position to sell when it fires, 1 to 100"),
    })
    .nullable()
    .describe("set_stop: the order to set. clear_stop: the kind to clear (triggerPrice and sellPct ignored), or null to clear every stop. null for every other move"),
  confidence: z.number().describe("0 to 1"),
  reasoning: z.string().describe("Two or three sentences in English, plain words, no hype"),
});
export type Opinion = z.infer<typeof Opinion>;

const Decision = Opinion.extend({
  followed: z.array(z.string()).describe("Advisor roles (steady, trend, opportunities, yield, news, flows) whose opinion the decision follows, fully or partly"),
});
export type Decision = z.infer<typeof Decision>;

const Review = z.object({
  approve: z.boolean(),
  reasoning: z.string().describe("Two sentences in English"),
});
export type Review = z.infer<typeof Review>;

const NET_ASSET: Record<Network, { symbol: string; chainName: string }> = {
  "hedera-testnet": { symbol: "HBAR", chainName: "Hedera" },
  sepolia: { symbol: "ETH", chainName: "Ethereum Sepolia" },
};

function prompts(network: Network) {
  const { symbol: SYM, chainName } = NET_ASSET[network];
  const SHARED = `You work inside Moneta, an investment agent that manages one owner's portfolio on ${chainName}.
The portfolio holds three things: USD (stable), ${SYM}, and committed liquidity in the Moneta USD/${SYM} Uniswap v4 pool. In the state, "asset" means ${SYM}.
The owner's risk profile and allocation bands were set by code from a questionnaire; you decide inside them, never outside.
Possible moves come in two kinds.
Trades, done once this cycle: buy (spend USD on ${SYM}), sell (sell ${SYM} for USD), add_liquidity (move realized profit into the pool as full-range liquidity, which earns fees and lowers the agent's swap fee), remove_liquidity (take that amount of liquidity out of the pool; it comes back to the vault as USD and ${SYM} in the pool's current proportions).
Strategies, standing orders that code runs every 15 minutes afterwards with no model call, each trade through the same limits: start_dca (buy ${SYM} in equal installments on a schedule; amountUsd is each installment, plan gives everyHours and installments; the first installment buys right away; a new plan replaces the running one), stop_dca (cancel the running plan), set_stop (stop_loss sells sellPct of the ${SYM} position if the market price falls to triggerPrice; take_profit sells it if the price rises to triggerPrice; one of each kind at a time, a new one replaces the old), clear_stop (cancel a stop order).
And hold (do nothing).
A good manager uses all of them: a position can be built over days with DCA instead of one buy, protected with a stop loss, and partly cashed with a take profit, while profit goes to the pool. The state's "strategies" field shows the running plan and stop orders: do not restart what is already running; replace or cancel it only for a reason.
Rebalancing the pool position: liquidity has its own band (bands.lp). Remove liquidity when it sits above that band, when the portfolio needs the USD or ${SYM} locked in the pool to get back inside the asset band, or when the pool no longer earns enough fees to justify the exposure. Removing liquidity younger than the hook's minimum age resets the clock on its fee discount, so do not churn it. One move per cycle: a rebalance that needs a removal and then a trade takes two cycles.
Rules that always hold: profit goes to the pool, not to new bets; doing nothing is a valid and often correct answer; never chase a move to look busy.
Amounts are in USD. Write reasoning in English, plain words, no hype, no exclamation marks.`;

const ROLES: Record<AdvisorRole, string> = {
  steady:
    `You are Steady, the capital-preservation advisor. You care about staying inside the bands, keeping a USD buffer, and avoiding trades whose fee and price impact eat the expected gain. You rebalance only when a share is outside its band, including the pool position: liquidity above its band should come out. You are the seat that proposes standing protection: a stop_loss when the portfolio holds ${SYM} and has none, and start_dca instead of one large buy when ${SYM} sits below its band.`,
  trend: `You are Trend, the trend advisor. You read the ${SYM}/USD history (1h to 7 days) and lean with clear trends, against noise. A move under 2% over a day is noise. In a clear uptrend you may propose start_dca to build into it, or set_stop take_profit above the market to lock part of a run; in a clear downtrend, stop_dca on a plan that keeps buying into it.`,
  opportunities:
    "You are Opportunities, the opportunities advisor. You look for asymmetric chances: the pool price drifting from the market price, a sharp drop inside a longer uptrend, profit ready to sweep into the pool. A sharp drop can be bought at once or averaged into with start_dca at a short cadence. You size small.",
  yield:
    `You are Yield, the liquidity advisor. You decide whether realized profit should go into the pool now or wait, using what the pool pays in fees, how much more committed liquidity unlocks the hook's fee discount, and how long liquidity must age to count. You favor add_liquidity when there is profit to sweep or liquidity sits below its band, remove_liquidity when it sits above its band or the fees it earns no longer cover the risk of holding ${SYM} inside the pool, and hold otherwise. You weigh the hook's liquidity age before pulling: removing young liquidity costs the discount for another period. You never recommend buying or selling for yield's sake.`,
  news: `You are News, the news advisor. Always run at least one web search before you answer; an opinion without a search is worthless to the team. Search for news from the last 72 hours that could move ${SYM}: network upgrades or outages, listings or delistings, regulation, large unlocks, macro shocks that hit crypto. Weigh source quality; ignore price predictions and promotional posts. Material bad news can justify set_stop stop_loss closer to the market, or stop_dca; good news rarely justifies more than what is already running. If nothing material happened, say so and recommend hold. Name your sources briefly in the reasoning.`,
  flows: `You are Flows, the network-activity advisor. You read activity on ${SYM}'s main network (transactions per block or gas usage and fees, staking) now versus a day and a week ago. Rising real usage is mildly supportive, collapsing usage is a warning. These signals are slow; on their own they rarely justify a trade.`,
};
  return { SHARED, ROLES };
}

// News changes slowly and searching is the most expensive seat: reuse its opinion for NEWS_TTL_HOURS.
const NEWS_TTL_HOURS = 12;
const newsFile = () => path.join(STATE_DIR, "news.json");
function readNewsCache(): Opinion | null {
  if (!existsSync(newsFile())) return null;
  const c = JSON.parse(readFileSync(newsFile(), "utf8")) as { at: number; opinion: Opinion };
  return Date.now() - c.at < NEWS_TTL_HOURS * 3_600_000 ? { ...c.opinion, reasoning: `[from ${new Date(c.at).toISOString()}] ${c.opinion.reasoning}` } : null;
}
function writeNewsCache(opinion: Opinion) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(newsFile(), JSON.stringify({ at: Date.now(), opinion }));
}

type Ask<T> = { data: T | null; usage: Usage };

export async function ask<T extends z.ZodType>(seat: Seat, model: string, system: string, user: string, schema: T, opts: { webSearch?: boolean } = {}): Promise<Ask<z.infer<T>>> {
  const params: Record<string, unknown> = {
    model,
    max_tokens: opts.webSearch ? 12000 : 6000,
    thinking: { type: "adaptive" },
    output_config: { effort: model === "claude-opus-5-5" ? "medium" : "low", format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  };
  if (model !== "claude-haiku-5-5") Object.assign(params, { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
  if (opts.webSearch) params.tools = [{ type: "web_search_20260209", name: "web_search", max_uses: 3 }];

  const usage: Usage = { seat, model, inputTokens: 0, outputTokens: 0, searches: 0 };
  let res: any;
  for (let turn = 0; turn < 4; turn++) {
    res = await client.beta.messages.parse(params as any);
    usage.model = res.model ?? model;
    usage.inputTokens += res.usage?.input_tokens ?? 0;
    usage.outputTokens += res.usage?.output_tokens ?? 0;
    usage.searches += res.usage?.server_tool_use?.web_search_requests ?? 0;
    if (res.stop_reason !== "pause_turn") break;
    // A long server-tool turn paused: send it back so the server continues it.
    params.messages = [...(params.messages as unknown[]), { role: "assistant", content: res.content }];
  }
  if (res.stop_reason === "refusal" || !res.parsed_output) return { data: null, usage };
  return { data: res.parsed_output as z.infer<T>, usage };
}

export interface CommitteeResult {
  opinions: { role: AdvisorRole; opinion: Opinion | null }[];
  decision: Decision | null;
  review: Review | null;
  usage: Usage[];
  /** Opinions bought over x402, one per seat called. Empty when the team runs in process. */
  purchases: Purchase[];
}

function context(policy: Policy, snap: Snapshot) {
  const state = JSON.stringify({ ...forModel(snap), strategies: describeStrategies(readStrategies(STATE_DIR)) }, null, 2);
  const limits = `How this owner's profile (${policy.profile}) mixes the moves: ${STRATEGY_MIX[policy.profile].lean}\n\nHard limits: max ${policy.maxTradeUsd} USD per trade, ${policy.dailyCapUsd} USD per day, trades over ${policy.approvalAboveUsd} USD wait for the owner's approval, so a DCA installment is kept at or under it. The pool is thin: a trade above pool.maxTradeForImpactUsd (${snap.pool.maxTradeForImpactUsd.toFixed(0)} USD now) moves the price more than ${policy.maxImpactBps / 100}% and the Moneta hook reverts it.`;
  return { state, limits };
}

/** What a seat needs to answer: everything is text the caller already shows the models, so a seat can run anywhere. */
export interface SeatRequest {
  network: Network;
  today: string;
  state: string;
  limits: string;
  desk?: unknown;
  opinions?: unknown;
  decision?: unknown;
  /** Director only: each seat's version and average mark over its recent opinions. */
  trackRecord?: unknown;
  /** What the owner asked the committee for this cycle, in their own words. Absent on cycles the runner started. */
  ownerAsk?: string;
  /** With ownerAsk: the agent's last decisions, so a question about a past move can be answered. */
  recent?: unknown;
}
export interface SeatAnswer {
  data: Opinion | Decision | Review | null;
  usage: Usage;
}

/** The owner's request as the advisors and the Director read it. Empty when the runner started the cycle. */
function ownerBlock(req: SeatRequest, who: "advisor" | "director") {
  if (!req.ownerAsk) return "";
  const recent = req.recent ? `\n\nThe agent's last decisions, newest first:\n${JSON.stringify(req.recent, null, 2)}` : "";
  const how =
    who === "director"
      ? "This cycle runs because the owner asked. Follow the request when it fits the profile, the bands and the hard limits; size it down or reshape it (for example installments instead of one buy) when only part of it fits. When you will not do it, choose the move you think is right and say plainly in the reasoning why you did not follow the request. When the owner asks a question, answer it directly in the reasoning, then decide the move."
      : "This cycle runs because the owner asked. Give your opinion on the request: back it when it fits the profile, the bands and the hard limits, and say plainly why when it does not. When the owner asks a question, answer it directly in your reasoning from your seat's point of view, then give your move.";
  return `\n\nThe owner asks: "${req.ownerAsk}"\n${how}${recent}`;
}

/** Runs one seat on Claude. The x402 endpoint calls this; so does the agent when the team runs in process. */
export async function answerSeat(seat: Seat, tier: Tier, req: SeatRequest): Promise<SeatAnswer> {
  const { SHARED, ROLES } = prompts(req.network);
  // MONETA_ADVISOR_MODEL swaps the model of the desk advisors (not News, Director or Risk), for comparisons.
  const override = process.env.MONETA_ADVISOR_MODEL;
  const model = override && !["news", "director", "risk"].includes(seat) ? override : seatModel(seat, tier);
  if (seat === "director") {
    return ask(
      seat,
      model,
      `${SHARED}\n\nYou are the Director. The owner hired the advisors below. Weigh their opinions against the state and the profile, then decide one move: a trade, a strategy or hold. Fill plan for start_dca and stop for set_stop or clear_stop; leave them null otherwise. You may overrule them; say why.${req.trackRecord ? `\n\nEach advisor has a track record: its average score (0 to 100) over its recent opinions, each marked by code against the market ${HORIZON_H} hours later. Give more weight to advisors with a strong record and less to weak ones; a seat with fewer than 3 marked opinions has no record yet. Mention a record when it changes your call.` : ""}`,
      `Current state:\n${req.state}\n\n${req.limits}\n\nAdvisors:\n${JSON.stringify(req.opinions, null, 2)}${req.trackRecord ? `\n\nTrack record:\n${JSON.stringify(req.trackRecord, null, 2)}` : ""}${ownerBlock(req, "director")}\n\nDecide this cycle's move.`,
      Decision,
    );
  }
  if (seat === "risk") {
    return ask(
      seat,
      model,
      `${SHARED}\n\nYou are Risk. You do not propose moves; you only approve or veto the Director's decision. Veto when the move breaks a band, fights the owner's profile (including a strategy that does not fit how the profile mixes the moves, or a stop placed where normal noise would fire it), costs more in fees and impact than it can reasonably earn, or rests on weak reasoning. Approve otherwise.`,
      `Current state:\n${req.state}\n\n${req.limits}\n\nDecision to review:\n${JSON.stringify(req.decision, null, 2)}`,
      Review,
    );
  }
  const extra = req.desk ? `\n\nYour desk data:\n${JSON.stringify(req.desk, null, 2)}` : "";
  const { version, lessons } = lessonsFor(seat);
  const inherited = lessons.length
    ? `\n\nYou are version ${version} of this seat. Earlier versions were fired because their calls, marked against the market ${HORIZON_H} hours later, scored too low. Lessons from their post-mortems, which you must follow:\n${lessons.map((l) => `- ${l}`).join("\n")}`
    : "";
  return ask(
    seat,
    model,
    `${SHARED}\n\n${ROLES[seat]}${inherited}`,
    `Today is ${req.today}.\n\nCurrent state:\n${req.state}${extra}\n\n${req.limits}${ownerBlock(req, "advisor")}\n\nGive your opinion for this cycle.`,
    Opinion,
    { webSearch: seat === "news" },
  );
}

/** One seat's answer: bought over x402 when the team is configured, otherwise run here. */
async function callSeat(seat: Seat, req: SeatRequest, purchases: Purchase[], direct = false): Promise<SeatAnswer> {
  const tier = (process.env.MONETA_TIER as Tier) ?? "standard";
  if (direct || !teamUrl()) return answerSeat(seat, tier, req);
  const { data, purchase } = await buyOpinion<SeatAnswer>(seat, tier, req);
  if (purchase) purchases.push(purchase);
  return data;
}

/** What the owner asked, for a cycle the owner started or an advice-only question. */
export interface OwnerAsk {
  text: string;
  /** The agent's last decisions, so the committee can answer a question about them. */
  recent?: unknown;
  /** Run every seat here instead of buying it over x402 (advice only: nothing touches the agent key). */
  direct?: boolean;
}

/** The advisors alone, in parallel. Exported so models can be compared on the same snapshot. */
export async function runAdvisors(policy: Policy, snap: Snapshot, team: AdvisorRole[], purchases: Purchase[] = [], owner?: OwnerAsk) {
  const { state, limits } = context(policy, snap);
  const today = new Date().toISOString().slice(0, 10);

  const desk: Partial<Record<AdvisorRole, unknown>> = {};
  // A desk that fails leaves its advisor working from the shared state, never stops the cycle.
  const safe = (p: Promise<unknown>) => p.catch((e: Error) => ({ unavailable: `desk data could not be fetched: ${e.message}` }));
  if (team.includes("yield")) desk.yield = await safe(yieldDesk(snap));
  if (team.includes("flows")) desk.flows = await safe(flowsDesk());

  const asks = await Promise.all(
    team.map(async (role) => {
      if (role === "news") {
        // A cached News opinion is reused, not bought again.
        const cached = readNewsCache();
        if (cached) return { role, opinion: cached, usage: { seat: role, model: "cached", inputTokens: 0, outputTokens: 0, searches: 0 } as Usage };
      }
      try {
        const r = await callSeat(role, { network: NETWORK, today, state, limits, desk: desk[role], ownerAsk: owner?.text, recent: owner?.recent }, purchases, owner?.direct);
        const opinion = r.data as Opinion | null;
        // Only a searched opinion is worth reusing; one without a search is retried next cycle. One shaped by an
        // owner's request is not reused.
        if (role === "news" && opinion && r.usage.searches > 0 && !owner) writeNewsCache(opinion);
        return { role, opinion, usage: r.usage };
      } catch (e) {
        // A seat that cannot be reached or paid sits this cycle out; the Director works with the rest.
        console.error(`[${role}] unavailable: ${String((e as Error).message ?? e).slice(0, 200)}`);
        return { role, opinion: null, usage: { seat: role, model: "unavailable", inputTokens: 0, outputTokens: 0, searches: 0 } as Usage };
      }
    }),
  );
  return { opinions: asks.map(({ role, opinion }) => ({ role, opinion })), usage: asks.map((a) => a.usage) };
}

/** Advisors, Director, then Risk. With `owner`, the owner's request reaches the advisors and the Director; Risk reviews
 *  as usual. `skipRisk` stops after the Director (advice only: nothing will execute). */
export async function runCommittee(policy: Policy, snap: Snapshot, team: AdvisorRole[] = policy.advisors, owner?: OwnerAsk & { skipRisk?: boolean }): Promise<CommitteeResult> {
  const { state, limits } = context(policy, snap);
  const today = new Date().toISOString().slice(0, 10);
  const purchases: Purchase[] = [];
  const { opinions, usage } = await runAdvisors(policy, snap, team, purchases, owner);

  const record = trackRecord([...team, "director"]);
  const dec = await callSeat("director", { network: NETWORK, today, state, limits, opinions, trackRecord: record, ownerAsk: owner?.text, recent: owner?.recent }, purchases, owner?.direct);
  usage.push(dec.usage);
  const decision = dec.data as Decision | null;
  if (!decision || decision.action === "hold" || owner?.skipRisk) return { opinions, decision, review: null, usage, purchases };

  const rev = await callSeat("risk", { network: NETWORK, today, state, limits, decision }, purchases, owner?.direct);
  usage.push(rev.usage);
  return { opinions, decision, review: rev.data as Review | null, usage, purchases };
}

/** The agent's last decisions in a few words each, newest first, for an owner's question about them. */
export function recentDecisions(stateDir: string, n = 6) {
  const dir = path.join(stateDir, "cycles");
  if (!existsSync(dir)) return [];
  const clip = (x: unknown, max = 400) => (typeof x === "string" && x.length > max ? `${x.slice(0, max - 3)}...` : (x ?? null));
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .slice(-n)
    .reverse()
    .flatMap((f) => {
      try {
        const j = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
        const d = j.committee?.decision;
        return [
          {
            at: j.snapshot?.at ?? null,
            ownerAsked: j.ownerAsk?.text ?? null,
            move: d ? { action: d.action, amountUsd: d.amountUsd, plan: d.plan ?? null, stop: d.stop ?? null } : null,
            why: clip(d?.reasoning),
            followed: d?.followed ?? [],
            risk: j.committee?.review ? { approve: j.committee.review.approve, why: clip(j.committee.review.reasoning, 240) } : null,
            outcome: j.outcome?.status ?? null,
            detail: clip(j.outcome?.detail, 240),
            assetUsd: j.snapshot?.price?.marketUsdPerAsset ?? null,
          },
        ];
      } catch {
        return [];
      }
    });
}
