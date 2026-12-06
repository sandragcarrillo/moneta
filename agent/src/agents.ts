// The fleet: every agent Moneta runs, discovered from chain. The first agent (san.moneta.eth) comes from the
// deployment files; every other one from MonetaFactory's VaultCreated events, which carry the owner's choices.
// A new agent gets its per-vault state (profile, team) and its ENS name, then the runner picks it up.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { parseAbiItem, type Address } from "viem";
import { STATE_ROOT, vaultStateDir, type Network } from "./config.js";
import { scoreProfile, type Policy } from "./profile.js";
import { net, NETWORKS } from "./nets.js";
import type { AgentConfig } from "./create.js";
import { readEnsState, ROOT_NAME } from "./ens/ens.js";
import { nameAgent, freeLabel } from "./ens/name-agent.js";
import type { Team } from "./team.js";

export interface AgentRecord {
  name: string | null; // ENS name once registered
  label: string; // what the owner asked for
  network: Network;
  vault: Address;
  agentId: number;
  owner: Address;
  createdAt: string;
  tx?: string;
  config?: AgentConfig;
  first?: boolean; // the deployment vault, state in state/<network>
}

const FILE = path.join(STATE_ROOT, "agents.json");
const SCAN = path.join(STATE_ROOT, "factory-scan.json");
const readJson = <T>(p: string, d: T): T => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);

export function listAgents(): AgentRecord[] {
  const first: AgentRecord[] = NETWORKS.map((n) => {
    const d = net(n).d;
    const label = Object.keys(readEnsState().agents)[0] ?? "san";
    return { name: `${label}.${ROOT_NAME}`, label, network: n, vault: d.vault, agentId: d.agentId, owner: d.agent, createdAt: "", first: true };
  });
  return [...first, ...readJson<AgentRecord[]>(FILE, [])];
}

export function findAgents(nameOrVault: string): AgentRecord[] {
  const q = nameOrVault.toLowerCase();
  return listAgents().filter((a) => a.name === q || a.vault.toLowerCase() === q || a.label === q);
}

/** State folder of an agent's vault, as the cycle runtime sees it (MONETA_VAULT unset for the first agent). */
export const stateDirOf = (a: AgentRecord) => vaultStateDir(a.network, a.first ? undefined : a.vault);

export function policyOf(a: AgentRecord): Policy | null {
  const f = path.join(stateDirOf(a), "profile.json");
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as { policy: Policy }).policy : null;
}
export function teamOf(a: AgentRecord): Partial<Team> | null {
  const f = path.join(stateDirOf(a), "team.json");
  if (!existsSync(f)) return null;
  const saved = JSON.parse(readFileSync(f, "utf8"));
  return Array.isArray(saved) ? { advisors: saved } : saved; // older files hold just the advisors
}

const event = parseAbiItem("event VaultCreated(address indexed owner, address indexed vault, uint256 indexed agentId, string label, uint256 capital, uint256 budget, string config)");

/** Reads new VaultCreated events on one network. Returns the agents it added. */
export async function scan(network: Network): Promise<AgentRecord[]> {
  const n = net(network);
  if (!n.d.factory) return [];
  const scanned = readJson<Record<string, number>>(SCAN, {});
  const head = Number(await n.client.getBlockNumber());
  // One cursor per factory: a new factory starts at its own deploy block, whatever the old one had reached.
  const cursor = `${network}:${n.d.factory.toLowerCase()}`;
  let from = scanned[cursor] ?? n.d.factoryBlock ?? head;
  const step = network === "sepolia" ? 5_000 : 1_000;
  const agents = readJson<AgentRecord[]>(FILE, []);
  const added: AgentRecord[] = [];
  while (from <= head) {
    const to = Math.min(from + step - 1, head);
    const logs = await n.client.getLogs({ address: n.d.factory, event, fromBlock: BigInt(from), toBlock: BigInt(to) });
    for (const l of logs) {
      const vault = l.args.vault!;
      if (agents.some((a) => a.vault.toLowerCase() === vault.toLowerCase())) continue;
      let config: AgentConfig | undefined;
      try {
        config = JSON.parse(l.args.config!);
      } catch {
        config = undefined;
      }
      const rec: AgentRecord = {
        name: null,
        label: l.args.label!,
        network,
        vault,
        agentId: Number(l.args.agentId),
        owner: l.args.owner!,
        createdAt: new Date().toISOString(),
        tx: n.tx(l.transactionHash!),
        config,
      };
      agents.push(rec);
      added.push(rec);
    }
    from = to + 1;
  }
  scanned[cursor] = head + 1;
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(agents, null, 2));
  writeFileSync(SCAN, JSON.stringify(scanned));
  for (const a of added) prepareState(a);
  return added;
}

/** Writes the owner's profile and team where the cycle runtime reads them. */
function prepareState(a: AgentRecord) {
  if (!a.config) return;
  const dir = stateDirOf(a);
  mkdirSync(dir, { recursive: true });
  const policy = scoreProfile(a.config.answers);
  writeFileSync(path.join(dir, "profile.json"), JSON.stringify({ answers: a.config.answers, policy, appliedAt: a.createdAt, source: a.tx }, null, 2));
  writeFileSync(path.join(dir, "team.json"), JSON.stringify({ advisors: a.config.team, tier: a.config.tier, pace: a.config.pace }, null, 2));
}

/** Names every agent that has none yet. Safe to call on every tick. */
export async function nameNewAgents() {
  const agents = readJson<AgentRecord[]>(FILE, []);
  for (const a of agents.filter((x) => !x.name)) {
    const label = await freeLabel(a.label);
    const policy = policyOf(a) ?? undefined;
    const team = teamOf(a) ?? undefined;
    const sym = net(a.network).asset.symbol;
    a.name = await nameAgent({ label, owner: a.owner, deps: [{ net: a.network, vault: a.vault, agentId: a.agentId, assetSymbol: sym, policy, team }] });
    writeFileSync(FILE, JSON.stringify(agents, null, 2));
    console.log(`named ${a.vault} on ${a.network}: ${a.name}`);
  }
}

/** Scans both networks and names new agents. Usage: npm run sync */
export async function sync() {
  // Sequential: both scans write the same files.
  const added: AgentRecord[] = [];
  for (const n of NETWORKS) {
    try {
      added.push(...(await scan(n)));
    } catch (e) {
      console.error(`scan ${n}: ${(e as { shortMessage?: string }).shortMessage ?? (e as Error).message}`);
    }
  }
  for (const a of added) console.log(`new agent on ${a.network}: ${a.label} ${a.vault} (#${a.agentId})`);
  await nameNewAgents();
  const now = readJson<AgentRecord[]>(FILE, []);
  return added.map((a) => now.find((x) => x.vault === a.vault) ?? a);
}

if (process.argv[1]?.endsWith("agents.ts")) await sync();
