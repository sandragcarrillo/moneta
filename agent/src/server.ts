// Moneta's server: runs every agent, serves the web app's API and an MCP endpoint for any MCP client.
//   Runner: every MONETA_INTERVAL_MIN minutes, finds new vaults (factory events), names them in ENS and runs one tick
//           per vault. Everything that writes to chain goes through one queue, released between vaults, so a new
//           agent never waits for a whole round.
//   API:    /api/... (read-only, plus /api/agents/sync after a createVault, and the owner's signed requests:
//           instruct the committee, create an MCP key)
//   MCP:    /mcp (Streamable HTTP, stateless). An owner key (Authorization: Bearer) unlocks instruct_committee.
// Usage: npm run server   (MONETA_RUNNER=off serves without running agents)
import { spawn } from "node:child_process";
import { readFileSync, existsSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { Hex } from "viem";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { AGENT_DIR, type Network } from "./config.js";
import { NETWORKS } from "./nets.js";
import { listAgents, policyOf, sync, type AgentRecord } from "./agents.js";
import { agentByName, listAgentViews, prepareCreate, nameCheck, profileFor, toJson, cyclesOf, cycleFromFile, ADVISORS, type CreateRequest } from "./api.js";
import {
  bearer, checkOwnerSignature, createKey, keyFor, ownerOf, parseInstruction, parseKeyMessage, prepareOwnerAction, touchKey, oneLine,
  MAX_INSTRUCTION, OWNER_ACTIONS, type OwnerAction,
} from "./owner.js";
import { estimateMonth } from "./estimate.js";
import { restoreSeed } from "./seed.js";
import { PACES } from "./triggers.js";
import type { AdvisorRole, Answers } from "./profile.js";
import type { Tier } from "./pricing.js";
import type { Pace } from "./team.js";
import { paymentMiddleware } from "@x402/hono";
import { x402ResourceServer, HTTPFacilitatorClient } from "@x402/core/server";
import { ExactHederaScheme as ExactHederaServer } from "@x402/hedera/exact/server";
import { answerSeat, type SeatRequest } from "./committee.js";
import { ExactEvmScheme as ExactEvmServer } from "@x402/evm/exact/server";
import { readReputation, standing, breakdown, judged, MARKED, HORIZON_H, FIRE_BELOW, FIRE_WINDOW, REPUTATION_REGISTRY } from "./reputation.js";
import { ADVISORS_NAME, ROOT_NAME } from "./ens/ens.js";
import { FACILITATOR_URL, HBAR, SEATS, SEPOLIA_MUSD, SEPOLIA_X402, TIERS, X402_NETWORK, hbarUsd, seatPriceMusd, seatPriceTinybars, seatPriceUsd, sepoliaFacilitator, teamAccounts } from "./x402.js";

restoreSeed();
const PORT = Number(process.env.PORT ?? 8790);
const INTERVAL_MIN = Number(process.env.MONETA_INTERVAL_MIN ?? 15);

// ---------------------------------------------------------------- chain queue and runner
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

/** The env a child process needs to act as one agent (the first agent keeps the network's defaults). */
function agentEnv(a: AgentRecord, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, MONETA_NETWORK: a.network, ...extra };
  if (!a.first) Object.assign(env, { MONETA_VAULT: a.vault, MONETA_AGENT_ID: String(a.agentId), MONETA_ENS_NAME: a.name ?? "" });
  return env;
}

/** Runs a script as one agent. Output goes to the server log; the last lines are kept to explain a failure. */
function runAs(a: AgentRecord, script: string, args: string[] = [], extra: Record<string, string> = {}): Promise<{ code: number; tail: string }> {
  return new Promise((resolve) => {
    const p = spawn("npx", ["tsx", script, ...args], { cwd: AGENT_DIR, env: agentEnv(a, extra), stdio: ["ignore", "pipe", "pipe"] });
    let tail = "";
    const keep = (chunk: Buffer, out: NodeJS.WriteStream) => {
      out.write(chunk);
      tail = (tail + chunk.toString()).slice(-4000);
    };
    p.stdout.on("data", (c: Buffer) => keep(c, process.stdout));
    p.stderr.on("data", (c: Buffer) => keep(c, process.stderr));
    p.on("close", (code) => resolve({ code: code ?? 1, tail }));
  });
}

function tickAgent(a: AgentRecord): Promise<number> {
  return runAs(a, "src/agent.ts", ["--once"]).then((r) => r.code);
}

let syncing: Promise<AgentRecord[]> | null = null;
function syncOnce() {
  syncing ??= enqueue(sync).finally(() => (syncing = null));
  return syncing;
}

let round = false;
async function runRound() {
  if (round) return;
  round = true;
  try {
    await syncOnce().catch((e) => console.error(`sync: ${String(e).slice(0, 300)}`));
    for (const a of listAgents()) {
      if (!policyOf(a)) continue; // a vault created without the app's config has no profile to run
      const code = await enqueue(() => tickAgent(a));
      if (code !== 0) console.error(`${a.name ?? a.vault} on ${a.network}: tick exited with ${code}`);
    }
    console.log(`round done: ${listAgents().length} agents`);
  } finally {
    round = false;
  }
}

// ---------------------------------------------------------------- talking to the committee
/** Agents matching an ENS name, label or vault, optionally on one network. */
function matchAgents(q: string, network?: string) {
  const n = q.toLowerCase().trim();
  const label = n.replace(new RegExp(`\\.${ROOT_NAME.replace(".", "\\.")}$`), "");
  return listAgents().filter(
    (a) => (a.name === n || a.name === `${label}.${ROOT_NAME}` || a.label === label || a.vault.toLowerCase() === n) && (!network || a.network === network),
  );
}
function oneAgent(q: string, network?: string): AgentRecord {
  const found = matchAgents(q, network);
  if (!found.length) throw new Error(`No agent called ${q}${network ? ` on ${network}` : ""}`);
  if (found.length > 1) throw new Error(`${q} runs on ${found.map((a) => a.network).join(" and ")}: say which network`);
  if (!policyOf(found[0])) throw new Error(`${q} has no profile yet, so it has no committee`);
  return found[0];
}

const tmpFile = () => path.join(os.tmpdir(), `moneta-${randomUUID()}.json`);
function takeResult<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } finally {
    rmSync(file, { force: true });
  }
}
const lastLines = (tail: string) => tail.trim().split("\n").slice(-6).join("\n");

// Owner instructions: one at a time per agent, a few per hour. Each one is a full cycle paid from the agent's budget.
const INSTRUCT_PER_HOUR = 6;
const instructing = new Set<string>();
const instructed = new Map<string, number[]>();
const agentKey = (a: AgentRecord) => `${a.network}:${a.vault.toLowerCase()}`;
const lastHour = (xs: number[] = []) => xs.filter((t) => Date.now() - t < 3_600_000);

/** The owner's instruction as a forced committee cycle, through the chain queue like any tick. */
async function instructAgent(a: AgentRecord, instruction: string) {
  const k = agentKey(a);
  if (instructing.has(k)) throw new Error("The committee is already working on an instruction for this agent; wait for it to finish");
  const recent = lastHour(instructed.get(k));
  if (recent.length >= INSTRUCT_PER_HOUR) throw new Error(`At most ${INSTRUCT_PER_HOUR} instructions an hour per agent; try again later`);
  instructed.set(k, [...recent, Date.now()]);
  instructing.add(k);
  const file = tmpFile();
  try {
    const run = await enqueue(() => runAs(a, "src/agent.ts", ["--once"], { MONETA_INSTRUCTION: instruction, MONETA_RESULT_FILE: file }));
    const r = takeResult<{ file: string } | { skipped: string }>(file);
    const base = { agent: a.name ?? a.label, network: a.network, instruction };
    if (r && "file" in r) {
      const cycle = cycleFromFile(a, r.file);
      const next =
        cycle.outcome === "queued"
          ? `The trade waits for the owner's signature: prepare_owner_action with action approve_trade${cycle.pendingId != null ? ` and pendingId ${cycle.pendingId}` : ""}, or approve it on the dashboard.`
          : null;
      return { ...base, ran: true, cycle, next };
    }
    if (r && "skipped" in r) return { ...base, ran: false, reason: r.skipped };
    return { ...base, ran: false, reason: run.code === 0 ? "The committee did not meet." : `The cycle failed: ${lastLines(run.tail)}` };
  } finally {
    instructing.delete(k);
    rmSync(file, { force: true });
  }
}

// Advice-only questions are free for the asker and paid by Moneta: one per agent per minute, 30 an hour in total.
const ASK_PER_HOUR = 30;
const asked: number[] = [];
const askedAgent = new Map<string, number>();
let asking = 0;
async function askCommittee(a: AgentRecord, question: string) {
  const k = agentKey(a);
  const since = Date.now() - (askedAgent.get(k) ?? 0);
  if (since < 60_000) throw new Error(`One question per agent per minute; try again in ${Math.ceil((60_000 - since) / 1000)} s`);
  const hour = lastHour(asked);
  if (hour.length >= ASK_PER_HOUR) throw new Error("Moneta answers 30 questions an hour across all agents; try again later");
  if (asking >= 3) throw new Error("The committees are busy answering other questions; try again in a minute");
  askedAgent.set(k, Date.now());
  asked.splice(0, asked.length, ...hour, Date.now());
  asking++;
  const file = tmpFile();
  try {
    const run = await runAs(a, "src/ask.ts", [], { MONETA_QUESTION: question, MONETA_RESULT_FILE: file });
    const r = takeResult<Record<string, unknown>>(file);
    if (!r) throw new Error(`The committee could not answer: ${lastLines(run.tail)}`);
    return { agent: a.name ?? a.label, ...r };
  } finally {
    asking--;
    rmSync(file, { force: true });
  }
}

/** The agent an MCP owner key may instruct: the key's agent, still owned by the wallet that created the key. */
async function keyedAgent(token: string | undefined, name: string, network?: string) {
  const key = keyFor(token);
  if (!key) throw new Error("instruct_committee needs the owner's key. On the agent's page, connect the owner's wallet and choose Connect to Claude, then add the server with the Authorization header it shows.");
  const a = oneAgent(name, network);
  if (!matchAgents(key.name).some((x) => agentKey(x) === agentKey(a)))
    throw new Error(`This key belongs to ${key.name}, not ${a.name ?? a.label}`);
  const owner = await ownerOf(a);
  if (owner.wallet.toLowerCase() !== key.owner.toLowerCase()) throw new Error("The wallet that created this key no longer owns the vault");
  touchKey(key.hash);
  return a;
}

// ---------------------------------------------------------------- MCP
const answersShape = z.object({
  horizon: z.enum(["under_6_months", "6_to_24_months", "over_2_years"]).describe("When will you need this money?"),
  drop20: z.enum(["sell_everything", "wait", "buy_more"]).describe("If your investment drops 20% in a week, what do you do?"),
  experience: z.enum(["none", "some", "a_lot"]).describe("How much experience do you have investing in crypto?"),
  goal: z.enum(["protect_what_i_have", "grow_steadily", "grow_fast"]).describe("What are you after?"),
  shareOfSavings: z.enum(["small", "about_half", "almost_all"]).describe("What part of your savings is this?"),
});
const networkShape = z.enum(NETWORKS as [Network, ...Network[]]);
const teamShape = z.array(z.enum(ADVISORS as [AdvisorRole, ...AdvisorRole[]]));
const text = (x: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(toJson(x), null, 2) }] });

const failed = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: (e as Error).message ?? String(e) }] });

function mcpServer(token?: string) {
  const s = new McpServer({ name: "moneta", version: "1.1.0" });
  s.registerTool(
    "ask_committee",
    {
      description:
        "Ask an agent's investment committee a question and get advice only. Its hired advisors and its Director read a fresh snapshot of the vault and the market, plus the agent's last decisions, then each advisor answers and the Director says what it would do. Nothing is executed and no transaction is sent. Anyone can ask; one question per agent per minute. Takes 20 to 60 seconds. To make the committee act, the owner uses instruct_committee.",
      inputSchema: {
        name: z.string().describe("ENS name (alice.moneta.eth), label (alice) or vault address"),
        question: z.string().min(3).max(MAX_INSTRUCTION).describe("The question, in plain words. Example: should I add more ETH this week?"),
        network: networkShape.optional().describe("Only needed when the agent runs on both networks"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ name, question, network }) => {
      try {
        return text(await askCommittee(oneAgent(name, network), oneLine(question)));
      } catch (e) {
        return failed(e);
      }
    },
  );
  s.registerTool(
    "instruct_committee",
    {
      description:
        "Owner only: tell your agent's committee what you want, for example \"put 100 USD more into ETH\", \"set a stop loss at 1,900\", \"stop the DCA\" or \"why did you sell yesterday?\". It runs a full committee cycle now: the advisors and the Director read your request and follow it when it fits your profile, bands and limits, or say plainly why not; Risk reviews; code checks the limits; the vault executes; the agent pays for the cycle from its operating budget and logs it. Trades above your approval threshold still wait for your signature (see prepare_owner_action approve_trade). Needs the owner key from the agent's page (Connect to Claude), sent as Authorization: Bearer. Takes 30 to 90 seconds, longer if the runner is busy.",
      inputSchema: {
        name: z.string().describe("ENS name (alice.moneta.eth), label (alice) or vault address"),
        instruction: z.string().min(3).max(MAX_INSTRUCTION).describe("What you want, in plain words"),
        network: networkShape.optional().describe("Only needed when the agent runs on both networks"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ name, instruction, network }) => {
      try {
        const a = await keyedAgent(token, name, network);
        return text(await instructAgent(a, oneLine(instruction)));
      } catch (e) {
        return failed(e);
      }
    },
  );
  s.registerTool(
    "prepare_owner_action",
    {
      description:
        "Prepare an owner transaction for the owner to send from their own wallet; this tool sends nothing. Actions: approve_trade or reject_trade (a trade waiting for approval, needs pendingId; get_agent lists them under live.pendingTrades), to_budget (move USD of capital into the operating budget that pays the advisors), from_budget (move unused budget back to capital), withdraw (send USD from the vault to the owner), deposit (add USD to the vault; mints test mUSD first if the wallet has too little). Returns the transactions (to, data, chainId) in order, the wallet that must send them and a plain explanation.",
      inputSchema: {
        name: z.string().describe("ENS name (alice.moneta.eth), label (alice) or vault address"),
        action: z.enum(OWNER_ACTIONS),
        amountUsd: z.number().positive().optional().describe("USD amount, for to_budget, from_budget, withdraw and deposit"),
        pendingId: z.number().int().min(0).optional().describe("The waiting trade's id, for approve_trade and reject_trade"),
        network: networkShape.optional().describe("Only needed when the agent runs on both networks"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ name, action, amountUsd, pendingId, network }) => {
      try {
        return text(await prepareOwnerAction(oneAgent(name, network), action as OwnerAction, amountUsd, pendingId));
      } catch (e) {
        return failed(e);
      }
    },
  );
  s.registerTool(
    "list_agents",
    {
      description: "List Moneta investor agents with their live vault (USD, asset, total), profile, team and last decision. Filter by owner address or network.",
      inputSchema: { owner: z.string().optional().describe("Owner wallet address"), network: networkShape.optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ owner, network }) => text(await listAgentViews({ owner, network })),
  );
  s.registerTool(
    "get_agent",
    {
      description: "One agent by ENS name (alice.moneta.eth), label (alice) or vault address: live vault, policy, team, operating budget, its standing strategies (DCA plan with installments done and next, stop loss and take profit orders, and the trades code made for them) and its recent cycles with every advisor's opinion, the director's decision and the risk review.",
      inputSchema: { name: z.string(), cycles: z.number().int().min(1).max(50).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ name, cycles }) => text(await agentByName(name, cycles ?? 5)),
  );
  s.registerTool(
    "last_decision",
    {
      description: "The latest committee decision of an agent, with the reasoning of each advisor, the director and risk, what it cost and the transactions.",
      inputSchema: { name: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => {
      const s = name.toLowerCase().replace(/\.moneta\.eth$/, "");
      const found = listAgents().filter((a) => a.label === s || a.vault.toLowerCase() === s);
      return text(found.map((a) => ({ name: a.name, network: a.network, cycle: cyclesOf(a, 1)[0] ?? null })));
    },
  );
  s.registerTool(
    "profile_from_answers",
    {
      description: "Turn the five investor questions into a risk profile: asset band, trade limits, approval threshold and suggested advisors. Pure code, no model.",
      inputSchema: answersShape.shape,
      annotations: { readOnlyHint: true },
    },
    async (answers) => text(profileFor(answers as Answers)),
  );
  s.registerTool(
    "estimate_cost",
    {
      description: "Estimate what an agent costs per month from its operating budget: replays the pace's triggers over the last 7 days of real prices and prices each seat from measured receipts.",
      inputSchema: { network: networkShape, team: teamShape, tier: z.enum(["standard", "pro"]), pace: z.enum(["calm", "normal", "active"]) },
      annotations: { readOnlyHint: true },
    },
    async ({ network, team, tier, pace }) => text(await estimateMonth(network, team, tier as Tier, pace as Pace)),
  );
  s.registerTool(
    "check_name",
    {
      description: "Check whether <label>.moneta.eth is free. Suggests the name the agent would get if it is taken.",
      inputSchema: { label: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ label }) => text(await nameCheck(label)),
  );
  s.registerTool(
    "prepare_agent",
    {
      description:
        "Prepare a new investor agent: profile, team, monthly estimate and the exact MonetaFactory.createVault call (terms, amounts, agentURI, config). The owner sends it from their own wallet after approving the USD token for the factory; Moneta never holds the owner's keys. After the transaction, call sync_agents.",
      inputSchema: {
        network: networkShape,
        label: z.string().describe("ENS label: the agent becomes <label>.moneta.eth"),
        answers: answersShape,
        team: teamShape.optional().describe("Advisors to hire; defaults to the profile's suggestion"),
        tier: z.enum(["standard", "pro"]).optional(),
        pace: z.enum(["calm", "normal", "active"]).optional(),
        capitalUsd: z.number().positive(),
        budgetUsd: z.number().positive().max(50).describe("Operating budget that pays the advisors, up to 50 USD"),
      },
      annotations: { readOnlyHint: true },
    },
    async (r) => text(await prepareCreate(r as CreateRequest)),
  );
  s.registerTool(
    "sync_agents",
    {
      description: "Pick up vaults created through the factory since the last scan, name them in ENS and hand them to the runner. Returns the new agents.",
      inputSchema: {},
    },
    async () => text(await syncOnce()),
  );
  return s;
}

// ---------------------------------------------------------------- HTTP
const app = new Hono();
app.use("*", cors({ origin: "*", allowHeaders: ["content-type", "authorization", "mcp-session-id", "mcp-protocol-version", "last-event-id"], exposeHeaders: ["mcp-session-id"] }));
app.onError((e, c) => c.json({ error: e.message }, 400));

app.get("/", (c) =>
  c.json({ service: "moneta", networks: NETWORKS, agents: listAgents().length, api: ["/api/agents", "/api/agents/:name", "/api/agents/:name/instruct", "/api/agents/:name/keys", "/api/names/:label", "/api/estimate", "/api/prepare"], mcp: "/mcp" }),
);
app.get("/api/agents", async (c) => c.json(toJson(await listAgentViews({ owner: c.req.query("owner"), network: c.req.query("network") as Network | undefined }))));
app.get("/api/agents/:name", async (c) => {
  const found = await agentByName(c.req.param("name"), Number(c.req.query("cycles") ?? 10));
  return found.length ? c.json(toJson(found)) : c.json({ error: "no such agent" }, 404);
});
app.get("/api/names/:label", async (c) => c.json(await nameCheck(c.req.param("label"))));
app.get("/api/estimate", async (c) => {
  const q = c.req.query();
  const team = (q.team === "all" ? ADVISORS : (q.team ?? "steady,trend,yield,news").split(",")) as AdvisorRole[];
  return c.json(await estimateMonth((q.network ?? "sepolia") as Network, team, (q.tier ?? "standard") as Tier, (q.pace ?? "normal") as Pace));
});
app.post("/api/profile", async (c) => c.json(profileFor((await c.req.json()) as Answers)));
app.post("/api/prepare", async (c) => c.json(await prepareCreate((await c.req.json()) as CreateRequest)));
app.post("/api/agents/sync", async (c) => c.json(toJson(await syncOnce())));

// The owner's wallet signs each request (personal_sign); the server checks it against the vault's owner on chain,
// accepts it within 5 minutes and only once.
type Signed = { message?: string; signature?: string };
async function signedBody(c: { req: { json: () => Promise<unknown> } }) {
  const b = (await c.req.json().catch(() => ({}))) as Signed;
  if (typeof b.message !== "string" || typeof b.signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(b.signature)) throw new Error("Send {message, signature}");
  return { message: b.message, signature: b.signature as Hex };
}
const sameAgent = (param: string, signed: string) => matchAgents(param).some((a) => matchAgents(signed).some((b) => agentKey(a) === agentKey(b)));

// Instruct the committee: a forced cycle with the owner's request. Answers when the cycle is done (30 to 90 s).
app.post("/api/agents/:name/instruct", async (c) => {
  const { message, signature } = await signedBody(c);
  const m = parseInstruction(message);
  if (!sameAgent(c.req.param("name"), m.name)) throw new Error("The signed message names another agent");
  const a = oneAgent(m.name, m.network);
  await checkOwnerSignature(a, message, signature, m.at);
  return c.json(toJson(await instructAgent(a, m.instruction)));
});

// An MCP key for the owner: returned once, only its sha256 is kept. A new key replaces the owner's earlier one.
app.post("/api/agents/:name/keys", async (c) => {
  const { message, signature } = await signedBody(c);
  const m = parseKeyMessage(message);
  if (!sameAgent(c.req.param("name"), m.name)) throw new Error("The signed message names another agent");
  const agents = matchAgents(m.name);
  if (!agents.length) throw new Error(`No agent called ${m.name}`);
  // The same name can run on both networks; the signer must own at least one of the vaults.
  let owner: Awaited<ReturnType<typeof checkOwnerSignature>> | null = null;
  let last: unknown = null;
  for (const a of agents) {
    try {
      owner = await checkOwnerSignature(a, message, signature, m.at);
      break;
    } catch (e) {
      last = e;
    }
  }
  if (!owner) throw last as Error;
  const name = agents[0].name ?? agents[0].label;
  const token = createKey(name, owner.wallet);
  const base = `${new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https" ? "https" : "http"}://${c.req.header("x-forwarded-host") ?? c.req.header("host")}`;
  return c.json({
    name,
    token,
    mcp: `${base}/mcp`,
    command: `claude mcp add --transport http moneta ${base}/mcp --header "Authorization: Bearer ${token}"`,
    note: "Shown once. Creating a new key replaces this one.",
  });
});
app.get("/api/paces", (c) => c.json(PACES));
// Each seat's track record: opinions marked against the market 6 hours later (ERC-8004 feedback on Sepolia), its
// current version and every version fired before it, with the post-mortem.
app.get("/api/advisors", (c) => {
  const r = readReputation();
  return c.json({
    horizonHours: HORIZON_H,
    fireBelow: FIRE_BELOW,
    window: FIRE_WINDOW,
    reputationRegistry: REPUTATION_REGISTRY,
    seats: MARKED.map((seat) => {
      const rec = r.seats[seat];
      const st = standing(rec);
      return {
        seat,
        ens: `${seat}.${ADVISORS_NAME}`,
        version: st.version,
        agentId: rec?.identities[String(st.version)] ?? null,
        average: st.average,
        opinions: st.opinions,
        judged: breakdown(judged(rec, st.version)),
        recent: (rec?.marks ?? []).slice(-6).reverse().map((m) => ({ at: m.at, net: m.net, version: m.version, action: m.action, movePct: m.movePct, score: m.score, tx: m.tx ?? null })),
        fired: (rec?.fired ?? []).map((f) => ({ version: f.version, agentId: f.agentId, at: f.at, average: f.average, opinions: f.opinions, judged: breakdown(judged(rec, f.version)), postMortem: f.postMortem, lessons: f.lessons, successorAgentId: f.successorAgentId, ens: f.ens ?? null })),
      };
    }),
  });
});

// ---------------------------------------------------------------- the investment team, sold per opinion over x402
// POST /team/<tier>/<seat> answers one seat for one cycle. Unpaid requests get 402 with two ways to pay: HBAR on
// Hedera testnet (Blocky402 settles) or mUSD on Sepolia with a Permit2 signature (Moneta's facilitator settles, paying
// only gas). Settlement runs after the seat answers, so a seat that fails is not charged.
const seatAccounts = teamAccounts();
const evmFacilitator = sepoliaFacilitator();
const teamRoutes = Object.fromEntries(
  TIERS.flatMap((tier) =>
    SEATS.filter((seat) => seatAccounts[seat]).map((seat) => [
      `POST /team/${tier}/${seat}`,
      {
        accepts: [
          {
            scheme: "exact",
            network: X402_NETWORK,
            payTo: seatAccounts[seat]!.accountId,
            price: async () => ({ amount: (await seatPriceTinybars(seat, tier)).toString(), asset: HBAR }),
            maxTimeoutSeconds: 300,
          },
          ...(evmFacilitator
            ? [
                {
                  scheme: "exact",
                  network: SEPOLIA_X402,
                  payTo: seatAccounts[seat]!.evm,
                  price: { amount: seatPriceMusd(seat, tier).toString(), asset: SEPOLIA_MUSD, extra: { assetTransferMethod: "permit2" } },
                  maxTimeoutSeconds: 300,
                },
              ]
            : []),
        ],
        description: `Moneta ${seat}: one opinion for one cycle (${tier} team)`,
        mimeType: "application/json",
      },
    ]),
  ),
);
if (Object.keys(teamRoutes).length) {
  const x402 = new x402ResourceServer([new HTTPFacilitatorClient({ url: FACILITATOR_URL }), ...(evmFacilitator ? [evmFacilitator] : [])])
    .register("hedera:*", new ExactHederaServer())
    .register(SEPOLIA_X402, new ExactEvmServer());
  app.use("/team/*", paymentMiddleware(teamRoutes as Parameters<typeof paymentMiddleware>[0], x402));
}
app.get("/team", async (c) => {
  const usd = await hbarUsd();
  return c.json({
    networks: [
      { network: X402_NETWORK, asset: "HBAR", facilitator: FACILITATOR_URL },
      ...(evmFacilitator ? [{ network: SEPOLIA_X402, asset: SEPOLIA_MUSD, transfer: "permit2", facilitator: "moneta (in process)" }] : []),
    ],
    hbarUsd: usd,
    seats: SEATS.map((seat) => ({
      seat,
      payTo: { [X402_NETWORK]: seatAccounts[seat]?.accountId ?? null, [SEPOLIA_X402]: seatAccounts[seat]?.evm ?? null },
      price: Object.fromEntries(
        TIERS.map((tier) => [tier, { usd: seatPriceUsd(seat, tier), hbar: seatPriceUsd(seat, tier) / usd, musd: Number(seatPriceMusd(seat, tier)) / 1e6 }]),
      ),
    })),
  });
});
app.post("/team/:tier/:seat", async (c) => {
  const tier = c.req.param("tier") as (typeof TIERS)[number];
  const seat = c.req.param("seat") as (typeof SEATS)[number];
  if (!TIERS.includes(tier) || !SEATS.includes(seat)) return c.json({ error: "unknown seat" }, 404);
  const req = (await c.req.json()) as SeatRequest;
  if (!NETWORKS.includes(req.network) || typeof req.state !== "string" || typeof req.limits !== "string") return c.json({ error: "bad request" }, 400);
  const answer = await answerSeat(seat, tier, req);
  // No answer, no charge: a 5xx keeps the facilitator from settling.
  if (!answer.data) return c.json({ error: "the seat did not answer", usage: answer.usage }, 502);
  return c.json(answer);
});

app.all("/mcp", async (c) => {
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = mcpServer(bearer(c.req.header("authorization")));
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});

serve({ fetch: app.fetch, port: PORT }, () => console.log(`Moneta server on :${PORT} (runner ${process.env.MONETA_RUNNER === "off" ? "off" : `every ${INTERVAL_MIN} min`})`));

if (process.env.MONETA_RUNNER !== "off") {
  runRound().catch((e) => console.error(String(e).slice(0, 300)));
  setInterval(() => runRound().catch((e) => console.error(String(e).slice(0, 300))), INTERVAL_MIN * 60_000);
}
