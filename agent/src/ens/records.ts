// What each Moneta name publishes, built from live deployments and saved state (nothing typed by hand).
//   ENSIP-25 agent-registration: links the name to its ERC-8004 entries.
//   ENSIP-26 agent-context / agent-endpoint: what the agent does and how to reach it.
//   ENSIP-28 accounts: the keys the agent operates, each with its EIP-712 consent.
//   ENSIP-31 payment-preference: the assets and chains it wants to be paid in.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { encodeAbiParameters, encodeFunctionData, concat, namehash, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { vaultStateDir, env } from "../config.js";
import { ALL_ADVISORS, type AdvisorRole, type Policy } from "../profile.js";
import { PRICES, MARGIN, MEASURED_SEAT_USD, seatModel, type Seat } from "../pricing.js";
import type { Team } from "../team.js";
import { SEPOLIA_X402, teamAccounts, X402_NETWORK } from "../x402.js";
import { abi, dns, interop, coinType, readDeployment, IDENTITY_REGISTRY, CHAIN_IDS, ROOT_NAME, ADVISORS_NAME, CYCLE_KEY, type Net } from "./ens.js";

const NETS: Net[] = ["sepolia", "hedera-testnet"];
const REPO = "https://github.com/sandragcarrillo/moneta";
export const SEATS: Seat[] = [...ALL_ADVISORS, "director", "risk"];

const ABOUT: Record<Seat, { does: string; reads: string }> = {
  steady: { does: "Capital preservation: keeps the owner inside their allocation bands and checks that fees and price impact do not eat the expected gain.", reads: "Vault balances, the owner's profile, pool depth" },
  trend: { does: "Reads price momentum and leans with clear trends, against noise.", reads: "Price history at 1h, 6h, 24h, 3d and 7d (Hedera mirror node or Chainlink)" },
  opportunities: { does: "Looks for asymmetric chances: the pool drifting from the market, sharp drops inside longer uptrends, profit ready to sweep. Sizes small.", reads: "PoolManager storage, live price and history" },
  yield: { does: "Decides when realized profit should become full-range liquidity, weighing pool fees and the hook's discounts.", reads: "MonetaHook stats and config, fee growth from PoolManager storage" },
  flows: { does: "Reads activity on the asset's main network. Slow signal, rarely enough alone.", reads: "Hedera mainnet mirror node (tx per block, staking) or Ethereum mainnet eth_feeHistory" },
  news: { does: "Searches the last 72 hours for listings, outages, regulation and unlocks that could move the asset.", reads: "Claude web search, cached 12 hours" },
  director: { does: "Weighs the hired advisors and decides one move: buy, sell, add liquidity or hold.", reads: "Every advisor's opinion plus the full portfolio state" },
  risk: { does: "Approves or vetoes the Director's move against the owner's limits.", reads: "The decision, limits, pool depth and fees" },
};

const pct = (x: number) => `${Math.round(x * 100)}%`;
const title = (s: string) => s[0].toUpperCase() + s.slice(1);
export const advisorName = (seat: Seat) => `${seat}.${ADVISORS_NAME}`;

function seatPrice(seat: Seat, tier: "standard" | "pro") {
  const model = seatModel(seat, tier);
  const key = ["news", "director", "risk"].includes(seat) ? seat : model;
  const usd = MEASURED_SEAT_USD[key] * (1 + MARGIN);
  return { model, usd, list: PRICES[model] };
}

function advisorContext(seat: Seat) {
  const std = seatPrice(seat, "standard");
  const pro = seatPrice(seat, "pro");
  const tiers = std.model === pro.model
    ? `- Model: ${std.model} on every tier\n- Price: about ${std.usd.toFixed(4)} USD per cycle`
    : `- Standard: ${std.model}, about ${std.usd.toFixed(4)} USD per cycle\n- Pro: ${pro.model}, about ${pro.usd.toFixed(4)} USD per cycle`;
  return `# ${title(seat)}, Moneta ${["director", "risk"].includes(seat) ? "committee seat" : "advisor"}

${ABOUT[seat].does}

- Reads: ${ABOUT[seat].reads}
${tiers}
- Billing: model list price plus ${MARGIN * 100}%, paid per cycle by the investor agent from its vault's operating budget to ${ROOT_NAME}. Each payment commits to an itemized receipt hash (MonetaVault.payCycle).
- Opinions are advice; the Director decides and code enforces the owner's limits.`;
}

function rootContext() {
  return `# Moneta

Investor agents that work for their owner inside limits set on-chain, advised by a team of AI agents.

- Every investor agent is a subname of ${ROOT_NAME} and owns its own resolver.
- The advisor team lives under ${ADVISORS_NAME}: ${SEATS.map(advisorName).join(", ")}.
- Agents trade on a Uniswap v4 pool whose hook (MonetaHook) prices swaps by conduct: ERC-8004 identity, volume and committed liquidity lower the fee.
- Every seat sells its opinion per call over x402 into the seat's own account (the address its name resolves to), on the buyer's network: HBAR on Hedera testnet, or Sepolia mUSD through a Permit2 signature that Moneta's facilitator relays. The vault's operating budget reimburses the agent after each cycle.
- Code: ${REPO}`;
}

const readJson = <T>(p: string): T | null => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);

/** One vault of an agent: an agent may run on several chains under the same name. */
export interface AgentDeployment {
  net: Net;
  vault: Address;
  agentId: number;
  assetSymbol: string;
  policy?: Policy;
  team?: Partial<Team>;
}

/** The first agent (san.moneta.eth) runs on both chains with the deployment vaults and its saved profile and team. */
export function firstAgentDeployments(): AgentDeployment[] {
  return NETS.map((net) => {
    const d = readDeployment(net);
    const prof = readJson<{ policy: Policy }>(path.join(vaultStateDir(net), "profile.json"));
    const team = readJson<Partial<Team>>(path.join(vaultStateDir(net), "team.json")) ?? undefined;
    return { net, vault: d.vault, agentId: d.agentId, assetSymbol: d.assetSymbol, policy: prof?.policy, team };
  });
}

/** Public endpoints, once the server and web app are deployed (MONETA_API_URL, MONETA_WEB_URL). */
export function endpointsFor(name: string) {
  const api = process.env.MONETA_API_URL?.replace(/\/$/, "");
  const web = process.env.MONETA_WEB_URL?.replace(/\/$/, "");
  return { mcp: api ? `${api}/mcp` : undefined, web: web ? `${web}/agents/${name}` : undefined };
}

function agentContext(name: string, deps: AgentDeployment[]) {
  const lines: string[] = [];
  for (const x of deps) {
    const advisors = x.team?.advisors ?? x.policy?.advisors ?? [];
    const p = x.policy;
    lines.push(
      `## ${x.net === "sepolia" ? "Ethereum Sepolia" : "Hedera testnet"} (chain ${CHAIN_IDS[x.net]})`,
      `- Vault: ${x.vault} (ERC-8004 agent #${x.agentId}), trades USD/${x.assetSymbol}`,
      p ? `- Profile: ${p.profile}. ${x.assetSymbol} between ${pct(p.assetBand[0])} and ${pct(p.assetBand[1])}, liquidity between ${pct(p.lpBand[0])} and ${pct(p.lpBand[1])}, max ${p.maxTradeUsd} USD per trade, ${p.dailyCapUsd} USD a day, owner approval above ${p.approvalAboveUsd} USD` : "- Profile: not set",
      `- Team (${x.team?.tier ?? "standard"} tier, ${x.team?.pace ?? "normal"} pace): ${advisors.map((a) => advisorName(a as AdvisorRole)).join(", ")}, with ${advisorName("director")} deciding and ${advisorName("risk")} reviewing`,
    );
  }
  const ep = endpointsFor(name);
  return `# ${name}

An investor agent run by Moneta. It invests its owner's vault by the owner's profile and pays its advisors per use.

${lines.join("\n")}

- Deposits: send USD (mUSD) to this name; it resolves to the vault${deps.length > 1 ? " on each chain" : ""}.
- Last cycle: the "${CYCLE_KEY}" text record, written by the agent's own key (the only record it may edit).
- Decision log (Hedera): HCS topic ${process.env.HCS_TOPIC_ID ?? "not set"}${ep.mcp ? `\n- MCP: ${ep.mcp} (see agent-endpoint[mcp])` : ""}`;
}

const enc = (fn: string, args: readonly unknown[]) => encodeFunctionData({ abi: abi.resolver, functionName: fn as never, args: args as never });

export function rootCalls(): Hex[] {
  const n = dns(ROOT_NAME);
  const treasury = readDeployment("sepolia").treasury ?? readDeployment("hedera-testnet").treasury;
  const calls: Hex[] = [enc("setText", [n, "agent-context", rootContext()]), enc("setText", [n, "url", REPO]), enc("setText", [n, "description", "Investor agents with an AI advisor team, paid per use"])];
  if (treasury) {
    calls.push(enc("setAddress", [n, 60n, treasury]));
    for (const net of NETS) calls.push(enc("setAddress", [n, coinType(CHAIN_IDS[net]), treasury]));
  }
  calls.push(enc("setData", [n, "payment-preference", paymentPreference()]));
  return calls;
}

export function advisorsCalls(): Hex[] {
  const calls: Hex[] = [enc("setText", [dns(ADVISORS_NAME), "agent-context", `# Moneta advisors\n\nThe committee every Moneta investor agent can hire, each paid per opinion over x402 into its own account, in HBAR on Hedera or mUSD on Sepolia.\n\n${SEATS.map((s) => `- ${advisorName(s)}: ${ABOUT[s].does}`).join("\n")}`])];
  // Each seat sells its opinions over x402 and is paid into its own account (one key: a Hedera account and the same EVM
  // address on Sepolia); its name resolves to that address.
  const accounts = teamAccounts();
  const api = process.env.MONETA_API_URL?.replace(/\/$/, "");
  for (const seat of SEATS) {
    const n = dns(advisorName(seat));
    calls.push(enc("setText", [n, "agent-context", advisorContext(seat)]), enc("setText", [n, "description", ABOUT[seat].does]));
    const acct = accounts[seat];
    if (acct) {
      calls.push(enc("setAddress", [n, coinType(CHAIN_IDS["hedera-testnet"]), acct.evm]), enc("setAddress", [n, 60n, acct.evm]));
      calls.push(enc("setText", [n, "x402-pay-to", `${X402_NETWORK}:${acct.accountId} ${SEPOLIA_X402}:${acct.evm}`]));
    }
    if (api) calls.push(enc("setText", [n, "agent-endpoint[x402]", `${api}/team/standard/${seat}`]));
  }
  return calls;
}

/** ENSIP-31: mUSD on each chain, in the order given (Sepolia first by default). */
export function paymentPreference(nets: Net[] = NETS): Hex {
  return concat(nets.map((net) => interop(CHAIN_IDS[net], readDeployment(net).mUSD)));
}

/** ENSIP-28 consent: the runner key that operates the vaults signs that it is operated under this name, per chain. */
export async function accountProofs(name: string, expiresAt: bigint, nets: Net[] = NETS) {
  const agent = privateKeyToAccount(env("AGENT_PRIVATE_KEY") as Hex);
  const node = namehash(name);
  const proofs: { chainId: number; account: Address; value: Hex }[] = [];
  for (const net of nets) {
    const accountChainId = BigInt(CHAIN_IDS[net]);
    const signature = await agent.signTypedData({
      domain: { name: "ENS Name Owned Accounts", version: "1", chainId: CHAIN_IDS.sepolia },
      types: { Consent: [{ name: "node", type: "bytes32" }, { name: "accountChainId", type: "uint256" }, { name: "account", type: "address" }, { name: "expiresAt", type: "uint256" }] },
      primaryType: "Consent",
      message: { node, accountChainId, account: agent.address, expiresAt },
    });
    proofs.push({ chainId: CHAIN_IDS[net], account: agent.address, value: encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]) });
  }
  return proofs;
}

export const agentCalls = (label: string) => agentCallsFor(`${label}.${ROOT_NAME}`, firstAgentDeployments());

export async function agentCallsFor(name: string, deps: AgentDeployment[]): Promise<Hex[]> {
  const n = dns(name);
  const nets = deps.map((x) => x.net);
  const calls: Hex[] = [enc("setText", [n, "agent-context", agentContext(name, deps)]), enc("setText", [n, "description", "Moneta investor agent"]), enc("setText", [n, "url", REPO])];
  calls.push(enc("setAddress", [n, 60n, deps[0].vault]));
  for (const x of deps) {
    calls.push(enc("setAddress", [n, coinType(CHAIN_IDS[x.net]), x.vault]));
    // ENSIP-25: agent-registration[<ERC-7930 registry>][<agentId>]
    calls.push(enc("setText", [n, `agent-registration[${interop(CHAIN_IDS[x.net], IDENTITY_REGISTRY)}][${x.agentId}]`, "1"]));
  }
  const ep = endpointsFor(name);
  if (ep.mcp) calls.push(enc("setText", [n, "agent-endpoint[mcp]", ep.mcp]));
  if (ep.web) calls.push(enc("setText", [n, "agent-endpoint[web]", ep.web]));
  // ENSIP-28: list the runner key per chain, each with its signed consent (one year).
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 86_400);
  for (const p of await accountProofs(name, expiresAt, nets)) {
    calls.push(enc("setData", [n, `accounts[${p.chainId}]`, encodeAbiParameters([{ type: "address" }], [p.account])]));
    calls.push(enc("setData", [n, `accounts[${p.chainId}][${p.account.toLowerCase()}]`, p.value]));
  }
  calls.push(enc("setData", [n, "accounts-chains", encodeAbiParameters(nets.map(() => ({ type: "uint256" })), nets.map((x) => BigInt(CHAIN_IDS[x])))]));
  calls.push(enc("setData", [n, "payment-preference", paymentPreference(nets)]));
  return calls;
}

/** ERC-8004 registration file for the vault's identity, declaring the ENS name (the registry side of ENSIP-25). */
export function registrationFile(label: string) {
  const name = `${label}.${ROOT_NAME}`;
  const json = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name,
    description: "Moneta investor agent: invests its owner's vault by profile, advised by a team of AI agents paid per use.",
    services: [
      { name: "ENS", endpoint: name, version: "v1" },
      { name: "web", endpoint: REPO },
    ],
    x402Support: false,
    active: true,
    registrations: NETS.map((x) => {
      const d = readDeployment(x);
      return { agentId: d.agentId, agentRegistry: `eip155:${d.chainId}:${IDENTITY_REGISTRY}` };
    }),
    supportedTrust: [],
  };
  return `data:application/json;base64,${Buffer.from(JSON.stringify(json)).toString("base64")}`;
}

/** The setText calldata whose key the agent is allowed to write (grantSetterRoles takes a setter call). */
export const cycleSetter = (label: string) => cycleSetterFor(`${label}.${ROOT_NAME}`);
export const cycleSetterFor = (name: string) => enc("setText", [dns(name), CYCLE_KEY, ""]);
