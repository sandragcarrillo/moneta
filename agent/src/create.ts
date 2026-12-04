// Creating an investor agent: the owner's answers become a profile by code, the profile becomes vault limits at
// the pool price, and the factory builds the vault in one transaction. The web app sends the same transaction from
// the owner's wallet; this file also runs it from the command line for tests.
// Usage: npm run create -- --net sepolia --label alice --answers profiles/moderate.json --capital 1000 --budget 10 [--team all --tier standard --pace normal]
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createWalletClient, http, parseEventLogs, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet, sepolia } from "viem/chains";
import { env, type Network } from "./config.js";
import { scoreProfile, ALL_ADVISORS, type Answers, type AdvisorRole, type Policy } from "./profile.js";
import type { Tier } from "./pricing.js";
import type { Pace } from "./team.js";
import { net, factoryAbi, erc20 } from "./nets.js";

/** Budget terms every new vault starts with: refill up to 50 USD, at most 0.50 USD per cycle. */
export const BUDGET_CAP_USD = 50;
export const MAX_CHARGE_PER_CYCLE_USD = 0.5;

export interface AgentConfig {
  v: 1;
  answers: Answers;
  profile: Policy["profile"];
  team: AdvisorRole[];
  tier: Tier;
  pace: Pace;
}

/** ENS label rules for <label>.moneta.eth: lowercase letters, digits and hyphens, 3 to 32 characters. */
export function validLabel(label: string) {
  return /^[a-z0-9](?:[a-z0-9-]{1,30})[a-z0-9]$/.test(label);
}

export function configFor(answers: Answers, team?: AdvisorRole[], tier: Tier = "standard", pace: Pace = "normal"): AgentConfig {
  const policy = scoreProfile(answers);
  const chosen = (team?.length ? team : policy.advisors).filter((r) => ALL_ADVISORS.includes(r));
  return { v: 1, answers, profile: policy.profile, team: chosen, tier, pace };
}

/** Vault terms from a profile, priced at the pool. Asset limits are the USD limits converted at today's price. */
export function termsFor(policy: Policy, usdPerAsset: number, assetDecimals: number) {
  const usd = (x: number) => BigInt(Math.floor(x * 1e6));
  const asset = (x: number) => BigInt(Math.floor((x / usdPerAsset) * 10 ** assetDecimals));
  return {
    usdLimits: { maxPerTrade: usd(policy.maxTradeUsd), dailyCap: usd(policy.dailyCapUsd), approvalAbove: usd(policy.approvalAboveUsd) },
    assetLimits: { maxPerTrade: asset(policy.maxTradeUsd), dailyCap: asset(policy.dailyCapUsd), approvalAbove: asset(policy.approvalAboveUsd) },
    maxImpactBps: policy.maxImpactBps,
    budgetCap: usd(BUDGET_CAP_USD),
    maxChargePerCycle: usd(MAX_CHARGE_PER_CYCLE_USD),
  };
}

/** ERC-8004 registration file for a new agent. The agentId is unknown until the vault exists, so the file names the ENS service. */
export function registrationURI(ensName: string) {
  const file = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: ensName,
    description: "Moneta investor agent: invests its owner's vault by profile, advised by a team of AI agents paid per use.",
    services: [{ name: "ENS", endpoint: ensName, version: "v1" }],
    x402Support: false,
    active: true,
    supportedTrust: [],
  };
  return `data:application/json;base64,${Buffer.from(JSON.stringify(file)).toString("base64")}`;
}

/** Everything the web app needs to send createVault, computed server-side. */
export async function quote(network: Network, label: string, cfg: AgentConfig, capitalUsd: number, budgetUsd: number) {
  const n = net(network);
  const policy = scoreProfile(cfg.answers);
  const price = await n.poolPrice();
  const fee = await n.client.readContract({ address: n.d.factory!, abi: factoryAbi, functionName: "creationFee" });
  const terms = termsFor(policy, price, n.asset.decimals);
  const ensName = `${label}.moneta.eth`;
  return {
    network,
    chainId: n.d.chainId,
    factory: n.d.factory!,
    usd: n.d.mUSD,
    policy,
    price,
    terms,
    capital: BigInt(Math.floor(capitalUsd * 1e6)),
    budget: BigInt(Math.floor(budgetUsd * 1e6)),
    fee,
    label,
    ensName,
    agentURI: registrationURI(ensName),
    config: JSON.stringify(cfg),
  };
}

async function cli() {
  const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
  const network = arg("net", "sepolia") as Network;
  const label = arg("label")!;
  if (!label || !validLabel(label)) throw new Error("--label must be 3 to 32 lowercase letters, digits or hyphens");
  const answers = JSON.parse(readFileSync(arg("answers", "profiles/moderate.json")!, "utf8")) as Answers;
  const teamArg = arg("team");
  const cfg = configFor(answers, teamArg === "all" ? ALL_ADVISORS : (teamArg?.split(",") as AdvisorRole[] | undefined), arg("tier", "standard") as Tier, arg("pace", "normal") as Pace);
  const q = await quote(network, label, cfg, Number(arg("capital", "1000")), Number(arg("budget", "10")));

  const n = net(network);
  const owner = createWalletClient({ account: privateKeyToAccount(env("PRIVATE_KEY") as Hex), chain: network === "sepolia" ? sepolia : hederaTestnet, transport: http(n.rpc) });
  const me = owner.account.address;
  const need = q.capital + q.budget + q.fee;
  const send = async (label: string, req: Parameters<typeof owner.writeContract>[0]) => {
    const hash = await owner.writeContract(req);
    const r = await n.client.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${label} reverted: ${n.tx(hash)}`);
    console.log(`  ${label}: ${n.tx(hash)}`);
    return r;
  };
  console.log(`Creating ${q.ensName} on ${n.label}: ${cfg.profile}, team ${cfg.team.join(", ")} (${cfg.tier}, ${cfg.pace})`);
  if ((await n.client.readContract({ address: q.usd, abi: erc20, functionName: "balanceOf", args: [me] })) < need)
    await send("mint test mUSD", { address: q.usd, abi: erc20, functionName: "mint", args: [me, need] } as never);
  if ((await n.client.readContract({ address: q.usd, abi: erc20, functionName: "allowance", args: [me, q.factory] })) < need)
    await send("approve factory", { address: q.usd, abi: erc20, functionName: "approve", args: [q.factory, need] } as never);
  const r = await send("createVault", { address: q.factory, abi: factoryAbi, functionName: "createVault", args: [q.terms, q.capital, q.budget, label, q.agentURI, q.config] } as never);
  const [ev] = parseEventLogs({ abi: factoryAbi, eventName: "VaultCreated", logs: r.logs });
  console.log(`Vault ${ev.args.vault} · ERC-8004 agent #${ev.args.agentId} · owner ${ev.args.owner as Address}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await cli();
