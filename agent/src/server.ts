// Moneta's server: runs every agent, serves the web app's API and an MCP endpoint for any MCP client.
//   Runner: every MONETA_INTERVAL_MIN minutes, finds new vaults (factory events), names them in ENS and runs one tick
//           per vault. Everything that writes to chain goes through one queue, released between vaults, so a new
//           agent never waits for a whole round.
//   API:    /api/... (read-only, plus /api/agents/sync after a createVault)
//   MCP:    /mcp (Streamable HTTP, stateless)
// Usage: npm run server   (MONETA_RUNNER=off serves without running agents)
import { spawn } from "node:child_process";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { AGENT_DIR, type Network } from "./config.js";
import { NETWORKS } from "./nets.js";
import { listAgents, policyOf, sync, type AgentRecord } from "./agents.js";
import { agentByName, listAgentViews, prepareCreate, nameCheck, profileFor, toJson, cyclesOf, ADVISORS, type CreateRequest } from "./api.js";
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
import { ADVISORS_NAME } from "./ens/ens.js";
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

function tickAgent(a: AgentRecord): Promise<number> {
  const env: NodeJS.ProcessEnv = { ...process.env, MONETA_NETWORK: a.network };
  if (!a.first) Object.assign(env, { MONETA_VAULT: a.vault, MONETA_AGENT_ID: String(a.agentId), MONETA_ENS_NAME: a.name ?? "" });
  return new Promise((resolve) => {
    const p = spawn("npx", ["tsx", "src/agent.ts", "--once"], { cwd: AGENT_DIR, env, stdio: "inherit" });
    p.on("close", (code) => resolve(code ?? 1));
  });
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

function mcpServer() {
  const s = new McpServer({ name: "moneta", version: "1.0.0" });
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
      description: "One agent by ENS name (alice.moneta.eth), label (alice) or vault address: live vault, policy, team, operating budget and its recent cycles with every advisor's opinion, the director's decision and the risk review.",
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
app.use("*", cors({ origin: "*", allowHeaders: ["content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id"], exposeHeaders: ["mcp-session-id"] }));
app.onError((e, c) => c.json({ error: e.message }, 400));

app.get("/", (c) =>
  c.json({ service: "moneta", networks: NETWORKS, agents: listAgents().length, api: ["/api/agents", "/api/agents/:name", "/api/names/:label", "/api/estimate", "/api/prepare"], mcp: "/mcp" }),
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
  const server = mcpServer();
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});

serve({ fetch: app.fetch, port: PORT }, () => console.log(`Moneta server on :${PORT} (runner ${process.env.MONETA_RUNNER === "off" ? "off" : `every ${INTERVAL_MIN} min`})`));

if (process.env.MONETA_RUNNER !== "off") {
  runRound().catch((e) => console.error(String(e).slice(0, 300)));
  setInterval(() => runRound().catch((e) => console.error(String(e).slice(0, 300))), INTERVAL_MIN * 60_000);
}
