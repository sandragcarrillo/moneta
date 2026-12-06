// Advisor reputation and firing.
//   Marking: every opinion (the six advisors and the Director) is marked against the market HORIZON_H hours after it
//   was given. The score (0 to 100) comes from code, not a model: a buy scores by how much the price rose and a sell by
//   how much it fell (a 5% move the right way is 100, the wrong way 0); a hold is a neutral 50, since it bets on
//   nothing; adding liquidity scores higher the stiller the price stayed, removing it the more the price moved.
//   Each mark is ERC-8004 feedback on Sepolia, from the investor agent to the seat's identity (tag1 markout-6h).
//   Track record: the Director sees each seat's average over its last opinions and weighs them by it.
//   Firing: an advisor whose current version averages under FIRE_BELOW over its last FIRE_WINDOW opinions is fired.
//   Moneta writes a post-mortem, the seat starts a new version with a fresh ERC-8004 identity and the lessons in its
//   prompt, the old identity is marked inactive, and the seat's ENS name moves its ERC-8004 link to the new one.
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { encodeFunctionData, keccak256, parseAbi, parseEventLogs, toHex, type Hex } from "viem";
import { privateKeyToAccount, nonceManager } from "viem/accounts";
import { createWalletClient, http } from "viem";
import { sepolia } from "viem/chains";
import { NETWORK, STATE_ROOT, type Network } from "./config.js";
import { priceAt } from "./market.js";
import type { Seat } from "./pricing.js";
import { abi, dns, interop, sepoliaClient, sepoliaWallet, readEnsState, IDENTITY_REGISTRY, CHAIN_IDS, ADVISORS_NAME, etherscanTx } from "./ens/ens.js";

export const HORIZON_H = 6;
export const FIRE_BELOW = 40;
export const FIRE_WINDOW = 8;
export const MIN_TO_FIRE = 6;
export const MARKOUT_TAG = "markout-6h";
/** Seats that get marked. Risk only approves or vetoes, so it has no call of its own to mark. */
export const MARKED: Seat[] = ["steady", "trend", "opportunities", "yield", "news", "flows", "director"];
const FIREABLE = new Set<Seat>(["steady", "trend", "opportunities", "yield", "news", "flows"]);
export const REPUTATION_REGISTRY = "0x8004B663056A597Dffe9eCcC1965A193B7388713" as const;

const reputationAbi = parseAbi([
  "function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)",
  "function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)",
]);
const identityAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

export interface Mark {
  file: string; // cycle file, relative to the state root
  net: Network;
  at: string;
  version: number;
  action: string;
  amountUsd: number;
  confidence: number;
  reasoning: string;
  priceAt: number;
  priceLater: number;
  movePct: number;
  score: number;
  tx?: string;
}
export interface Firing {
  version: number;
  agentId: number | null;
  at: string;
  average: number;
  opinions: number;
  postMortem: string;
  lessons: string;
  successorAgentId: number | null;
  ens?: string;
}
export interface SeatRecord {
  version: number;
  identities: Record<string, number>; // version -> ERC-8004 agentId on Sepolia
  marks: Mark[];
  fired: Firing[];
}
export interface ReputationState {
  seats: Partial<Record<Seat, SeatRecord>>;
  scored: string[];
}

const FILE = path.join(STATE_ROOT, "reputation.json");
export function readReputation(): ReputationState {
  return existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { seats: {}, scored: [] };
}
function writeReputation(s: ReputationState) {
  mkdirSync(STATE_ROOT, { recursive: true });
  writeFileSync(FILE, JSON.stringify(s, null, 2));
}
const record = (s: ReputationState, seat: Seat): SeatRecord => (s.seats[seat] ??= { version: 1, identities: {}, marks: [], fired: [] });

/** Current version of every marked seat, stored with each cycle so a mark lands on the version that spoke. */
export function seatVersions(): Partial<Record<Seat, number>> {
  const s = readReputation();
  return Object.fromEntries(MARKED.map((seat) => [seat, s.seats[seat]?.version ?? 1]));
}

// ---------------------------------------------------------------- scoring

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
/** 0 to 100. Trades score by direction (5% the right way is 100, the wrong way 0); a hold is a neutral 50. */
export function scoreMove(action: string, movePct: number): number {
  const move = Math.abs(movePct);
  // A buying plan is a bet the price goes up, a stop order (either kind) one that selling is right; cancelling is neutral.
  if (action === "start_dca") return scoreMove("buy", movePct);
  if (action === "set_stop") return scoreMove("sell", movePct);
  if (action === "buy") return Math.round(50 + clamp(movePct * 10, -50, 50));
  if (action === "sell") return Math.round(50 - clamp(movePct * 10, -50, 50));
  if (action === "add_liquidity") return Math.round(60 - clamp(move * 6, 0, 50)); // fees beat impermanent loss when the price stays put
  if (action === "remove_liquidity") return Math.round(40 + clamp(move * 6, 0, 50));
  return 50;
}

const KNOWN = new Set(["buy", "sell", "add_liquidity", "remove_liquidity", "start_dca", "stop_dca", "set_stop", "clear_stop", "hold"]);
/** Calls that take no side: they count as staying out, like a hold. */
const NEUTRAL = new Set(["hold", "stop_dca", "clear_stop"]);
/** The first prototype named trades buy_hbar and sell_hbar; anything else unknown is not marked. */
const normalize = (a: string) => a.replace(/_(hbar|eth)$/, "");

/**
 * How a run of calls reads to an owner. Edge is the average score minus 50: 0 is the same as doing nothing (a seat
 * that only says hold), below 0 its trades lost, above 0 they made money. Same window and arithmetic as the fire rule.
 */
export function breakdown(marks: Mark[]) {
  const trades = marks.filter((m) => !NEUTRAL.has(normalize(m.action)));
  const avg = marks.length ? marks.reduce((a, m) => a + m.score, 0) / marks.length : null;
  return {
    calls: marks.length,
    trades: trades.length,
    right: trades.filter((m) => m.score > 50).length,
    stayedOut: marks.length - trades.length,
    edge: avg == null ? null : Math.round(avg - 50),
  };
}

/** The marks a version was judged on: its last FIRE_WINDOW. */
export const judged = (r: SeatRecord | undefined, version: number) => (r?.marks ?? []).filter((m) => m.version === version).slice(-FIRE_WINDOW);

/** Average of the last FIRE_WINDOW marks of the seat's current version. */
export function standing(r: SeatRecord | undefined) {
  if (!r) return { version: 1, average: null as number | null, opinions: 0 };
  const mine = r.marks.filter((m) => m.version === r.version).slice(-FIRE_WINDOW);
  const average = mine.length ? Math.round(mine.reduce((a, m) => a + m.score, 0) / mine.length) : null;
  return { version: r.version, average, opinions: mine.length };
}

/** What the Director sees: each seat's version and recent average. */
export function trackRecord(seats: Seat[]) {
  const s = readReputation();
  return Object.fromEntries(seats.map((seat) => [seat, standing(s.seats[seat])]));
}

/** Lessons a seat's current version inherits from the versions fired before it. */
export function lessonsFor(seat: Seat): { version: number; lessons: string[] } {
  const r = readReputation().seats[seat];
  return { version: r?.version ?? 1, lessons: (r?.fired ?? []).map((f) => f.lessons) };
}

function cycleFiles(net: Network): string[] {
  const root = path.join(STATE_ROOT, net);
  const dirs = [path.join(root, "cycles")];
  const vaults = path.join(root, "vaults");
  if (existsSync(vaults)) for (const v of readdirSync(vaults)) dirs.push(path.join(vaults, v, "cycles"));
  return dirs.filter(existsSync).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".json")).map((f) => path.join(d, f)));
}

let feedbackWallet: ReturnType<typeof createWalletClient> | null = null;
function agentFeedbackWallet() {
  // nonceManager: marks for a batch of cycles go out back to back from one key.
  return (feedbackWallet ??= createWalletClient({
    account: privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as Hex, { nonceManager }),
    chain: sepolia,
    transport: http(process.env.SEPOLIA_RPC),
  }));
}

/**
 * Marks every opinion on this network that is at least HORIZON_H hours old and not marked yet, records each mark as
 * ERC-8004 feedback, publishes the standings to ENS and fires any advisor under the bar.
 */
export async function markDue(log: (s: string) => void = console.log): Promise<{ marks: number; fired: Seat[] }> {
  const s = readReputation();
  const done = new Set(s.scored);
  const now = Date.now();
  const fresh: { seat: Seat; mark: Mark }[] = [];
  for (const file of cycleFiles(NETWORK).sort()) {
    const rel = path.relative(STATE_ROOT, file);
    if (done.has(rel)) continue;
    const j = JSON.parse(readFileSync(file, "utf8"));
    const at = j.snapshot?.at as string | undefined;
    const p0 = j.snapshot?.price?.marketUsdPerAsset as number | undefined;
    if (!at || !p0 || !Number.isFinite(p0)) {
      s.scored.push(rel);
      continue;
    }
    const t0 = Date.parse(at);
    if (now - t0 < HORIZON_H * 3600_000) continue;
    const later = await priceAt(Math.floor(t0 / 1000) + HORIZON_H * 3600);
    if (!Number.isFinite(later)) continue;
    const movePct = ((later - p0) / p0) * 100;
    const versions = (j.seatVersions ?? {}) as Partial<Record<Seat, number>>;
    const calls: { seat: Seat; o: { action: string; amountUsd: number; confidence: number; reasoning: string } | null }[] = [
      ...((j.committee?.opinions ?? []) as { role: Seat; opinion: { action: string; amountUsd: number; confidence: number; reasoning: string } | null }[]).map((x) => ({ seat: x.role, o: x.opinion })),
      { seat: "director" as Seat, o: j.committee?.decision ?? null },
    ];
    for (const { seat, o } of calls) {
      if (!o || !MARKED.includes(seat) || !KNOWN.has(normalize(o.action))) continue;
      const mark: Mark = {
        file: rel,
        net: NETWORK,
        at,
        version: versions[seat] ?? 1,
        action: normalize(o.action),
        amountUsd: o.amountUsd,
        confidence: o.confidence,
        reasoning: o.reasoning.slice(0, 400),
        priceAt: p0,
        priceLater: later,
        movePct: Math.round(movePct * 1000) / 1000,
        score: scoreMove(normalize(o.action), movePct),
      };
      record(s, seat).marks.push(mark);
      fresh.push({ seat, mark });
    }
    s.scored.push(rel);
  }
  if (!fresh.length) {
    writeReputation(s);
    return { marks: 0, fired: [] };
  }

  // ERC-8004 feedback, one per mark, to the identity of the version that gave the opinion.
  const wallet = agentFeedbackWallet();
  const api = process.env.MONETA_API_URL?.replace(/\/$/, "") ?? "";
  const sent: { mark: Mark; hash: Hex }[] = [];
  for (const { seat, mark } of fresh) {
    const agentId = s.seats[seat]!.identities[String(mark.version)];
    if (agentId == null) continue;
    try {
      const hash = await wallet.writeContract({
        address: REPUTATION_REGISTRY,
        abi: reputationAbi,
        functionName: "giveFeedback",
        args: [BigInt(agentId), BigInt(mark.score), 0, MARKOUT_TAG, mark.net, api ? `${api}/team/standard/${seat}` : "", "", keccak256(toHex(JSON.stringify(mark)))],
        chain: sepolia,
        account: wallet.account!,
      });
      sent.push({ mark, hash });
    } catch (e) {
      log(`  feedback for ${seat} failed: ${((e as { shortMessage?: string }).shortMessage ?? String(e)).slice(0, 160)}`);
    }
  }
  await Promise.all(
    sent.map(async ({ mark, hash }) => {
      const r = await sepoliaClient.waitForTransactionReceipt({ hash }).catch(() => null);
      if (r?.status === "success") mark.tx = etherscanTx(hash);
    }),
  );
  writeReputation(s);
  log(`Marked ${fresh.length} opinions against the market ${HORIZON_H}h later; ${sent.length} recorded as ERC-8004 feedback on Sepolia.`);

  const fired: Seat[] = [];
  for (const seat of MARKED) {
    if (!FIREABLE.has(seat)) continue;
    const st = standing(s.seats[seat]);
    if (st.opinions >= MIN_TO_FIRE && st.average != null && st.average < FIRE_BELOW) {
      await fire(seat, log).catch((e) => log(`  firing ${seat} failed: ${String(e).slice(0, 200)}`));
      fired.push(seat);
    }
  }
  await publishStandings(log).catch((e) => log(`  ENS standings failed: ${String(e).slice(0, 200)}`));
  return { marks: fresh.length, fired };
}

// ---------------------------------------------------------------- identities, ENS and firing

const seatName = (seat: Seat) => `${seat}.${ADVISORS_NAME}`;
const registryKey = (agentId: number) => `agent-registration[${interop(CHAIN_IDS.sepolia, IDENTITY_REGISTRY)}][${agentId}]`;
const enc = (fn: "setText", args: readonly unknown[]) => encodeFunctionData({ abi: abi.resolver, functionName: fn as never, args: args as never });
const dataUri = (o: unknown) => `data:application/json;base64,${Buffer.from(JSON.stringify(o)).toString("base64")}`;

function registration(seat: Seat, version: number, extra: Record<string, unknown> = {}) {
  const api = process.env.MONETA_API_URL?.replace(/\/$/, "");
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: seatName(seat),
    description: `Moneta ${seat} seat, version ${version}. Sells one opinion per cycle over x402; marked against the market ${HORIZON_H} hours later (ERC-8004 feedback, tag ${MARKOUT_TAG}).`,
    services: [{ name: "ENS", endpoint: seatName(seat) }, ...(api ? [{ name: "x402", endpoint: `${api}/team/standard/${seat}` }] : [])],
    active: true,
    version,
    ...extra,
  };
}

async function registerIdentity(seat: Seat, version: number, extra: Record<string, unknown> = {}): Promise<{ agentId: number; tx: string }> {
  const w = sepoliaWallet("PRIVATE_KEY");
  const hash = await w.writeContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: "register", args: [dataUri(registration(seat, version, extra))] });
  const r = await sepoliaClient.waitForTransactionReceipt({ hash });
  const [ev] = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: r.logs });
  return { agentId: Number(ev.args.agentId), tx: etherscanTx(hash) };
}

async function writeSeatRecords(calls: Hex[]) {
  const resolver = readEnsState().monetaResolver;
  if (!resolver) throw new Error("no moneta.eth resolver in ens-sepolia.json");
  const w = sepoliaWallet("PRIVATE_KEY");
  const hash = await w.writeContract({ address: resolver, abi: abi.resolver, functionName: "multicall", args: [calls] });
  await sepoliaClient.waitForTransactionReceipt({ hash });
  return etherscanTx(hash);
}

/** Gives every marked seat an ERC-8004 identity for its current version and links it from the seat's ENS name. */
export async function ensureIdentities(log: (s: string) => void = console.log) {
  const s = readReputation();
  const calls: Hex[] = [];
  for (const seat of MARKED) {
    const r = record(s, seat);
    const v = String(r.version);
    if (r.identities[v] != null) continue;
    const { agentId, tx } = await registerIdentity(seat, r.version);
    r.identities[v] = agentId;
    writeReputation(s);
    log(`${seatName(seat)} v${r.version}: ERC-8004 agent #${agentId} ${tx}`);
    calls.push(enc("setText", [dns(seatName(seat)), registryKey(agentId), "1"]), enc("setText", [dns(seatName(seat)), "version", v]));
  }
  if (calls.length) log(`ENS links: ${await writeSeatRecords(calls)}`);
}

/** Each seat's standing as an ENS text record, so anyone resolving the name sees its record. */
async function publishStandings(log: (s: string) => void) {
  const s = readReputation();
  const calls: Hex[] = [];
  for (const seat of MARKED) {
    const r = s.seats[seat];
    if (!r) continue;
    const st = standing(r);
    const id = r.identities[String(r.version)];
    const text = st.average == null ? "no marks yet" : `${st.average}/100 over the last ${st.opinions} opinions, marked ${HORIZON_H}h later`;
    calls.push(enc("setText", [dns(seatName(seat)), "reputation", `${text}. Version ${r.version}${id != null ? `, ERC-8004 agent #${id}` : ""}, feedback tag ${MARKOUT_TAG}.`]));
  }
  if (calls.length) log(`Advisor standings published to ENS: ${await writeSeatRecords(calls)}`);
}

const PostMortem = z.object({
  postMortem: z.string().describe("Three to five sentences: what this version got wrong, with the actions, moves and scores as evidence."),
  lessons: z.string().describe("Two to four short, concrete rules the next version must follow so it does not repeat the mistakes."),
});

async function fire(seat: Seat, log: (s: string) => void) {
  const s = readReputation();
  const r = record(s, seat);
  const st = standing(r);
  const marks = r.marks.filter((m) => m.version === r.version).slice(-FIRE_WINDOW);
  const { ask } = await import("./committee.js");
  const { data } = await ask(
    "director",
    "claude-opus-5-5",
    `You run Moneta's investment team. An advisor seat is being fired for poor results: its opinions, marked against the market ${HORIZON_H} hours later, averaged ${st.average}/100 (the bar is ${FIRE_BELOW}). Write its post-mortem and the lessons its replacement inherits. Be specific and plain; no blame language, no hype.`,
    `Seat: ${seat}, version ${r.version}.\nScoring: a buy scores by how much the price rose and a sell by how much it fell (5% the right way is 100, the wrong way 0); a hold is a neutral 50; a liquidity add scores higher the stiller the price stayed, a removal the more it moved.\n\nIts marked opinions:\n${JSON.stringify(
      marks.map((m) => ({ at: m.at, network: m.net, action: m.action, usd: m.amountUsd, confidence: m.confidence, reasoning: m.reasoning, movePct: m.movePct, score: m.score })),
      null,
      2,
    )}`,
    PostMortem,
  );
  const postMortem = data?.postMortem ?? `Averaged ${st.average}/100 over ${st.opinions} opinions, under the ${FIRE_BELOW} bar.`;
  const lessons = data?.lessons ?? "Weigh the recent trend before recommending a trade against it.";
  const oldId = r.identities[String(r.version)] ?? null;
  const next = r.version + 1;
  const firedAt = new Date().toISOString();

  const { agentId: newId, tx } = await registerIdentity(seat, next, { predecessor: oldId != null ? { agentId: oldId, firedAt, postMortem } : undefined, lessons });
  if (oldId != null) {
    const w = sepoliaWallet("PRIVATE_KEY");
    const hash = await w.writeContract({
      address: IDENTITY_REGISTRY,
      abi: identityAbi,
      functionName: "setAgentURI",
      args: [BigInt(oldId), dataUri({ ...registration(seat, r.version), active: false, firedAt, average: st.average, postMortem, successor: newId })],
    });
    await sepoliaClient.waitForTransactionReceipt({ hash });
  }
  const n = dns(seatName(seat));
  const ens = await writeSeatRecords([
    ...(oldId != null ? [enc("setText", [n, registryKey(oldId), ""])] : []),
    enc("setText", [n, registryKey(newId), "1"]),
    enc("setText", [n, "version", String(next)]),
    enc("setText", [n, `post-mortem[v${r.version}]`, postMortem]),
  ]);

  r.fired.push({ version: r.version, agentId: oldId, at: firedAt, average: st.average ?? 0, opinions: st.opinions, postMortem, lessons, successorAgentId: newId, ens });
  r.version = next;
  r.identities[String(next)] = newId;
  writeReputation(s);
  log(`Fired ${seatName(seat)} v${next - 1} (${st.average}/100 over ${st.opinions} opinions). v${next} is ERC-8004 agent #${newId} ${tx}; ENS ${ens}`);
}
