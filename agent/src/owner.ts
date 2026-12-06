// The vault owner talking to its agent: who the owner is, signed requests from the owner's wallet, MCP keys, and the
// exact transactions the owner sends from their own wallet. Moneta never holds the owner's key: instructions run
// through the agent's committee inside the vault's limits, and owner-only calls are prepared, never sent.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { encodeFunctionData, getAddress, isAddressEqual, parseAbi, parseUnits, recoverMessageAddress, type Address, type Hex } from "viem";
import { ROOT, STATE_ROOT } from "./config.js";
import { net, erc20, vaultRead } from "./nets.js";
import type { AgentRecord } from "./agents.js";

/** Signed requests expire after this; a signature is accepted once. */
export const SIGNATURE_TTL_MS = 5 * 60_000;
const SKEW_MS = 60_000;

const guardAbi = parseAbi([
  "function seats(address vault) view returns (address owner, uint64 nonce)",
  "function execute(address vault, bytes data) returns (bytes)",
]);
const ownerCalls = parseAbi([
  "function approveTrade(uint256 pendingId) returns (uint256)",
  "function rejectTrade(uint256 pendingId)",
  "function allocateBudget(uint256 amount)",
  "function releaseBudget(uint256 amount)",
  "function withdraw(address token, address to, uint256 amount)",
  "function budgetToken() view returns (address)",
]);
const transferAbi = parseAbi(["function transfer(address to, uint256 amount) returns (bool)", "function mint(address to, uint256 amount)"]);

/** MonetaGuard on Sepolia: a vault it owns is controlled by the wallet in its seat. */
const GUARD_FILE = path.join(ROOT, "contracts/deployments/sepolia-guard.json");
const GUARD: Address | null = existsSync(GUARD_FILE) ? (JSON.parse(readFileSync(GUARD_FILE, "utf8")).guard as Address) : null;

export interface OwnerInfo {
  /** The wallet that decides: the vault owner, or the guard's seat owner when MonetaGuard owns the vault. */
  wallet: Address;
  /** Set when MonetaGuard owns the vault: owner calls go through the guard. */
  guard: Address | null;
}

const owners = new Map<string, { at: number; v: OwnerInfo }>();
export async function ownerOf(a: AgentRecord): Promise<OwnerInfo> {
  const key = `${a.network}:${a.vault.toLowerCase()}`;
  const hit = owners.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const c = net(a.network).client;
  const owner = await c.readContract({ address: a.vault, abi: vaultRead, functionName: "owner" });
  let v: OwnerInfo = { wallet: owner, guard: null };
  if (a.network === "sepolia" && GUARD && isAddressEqual(owner, GUARD)) {
    const [seat] = await c.readContract({ address: GUARD, abi: guardAbi, functionName: "seats", args: [a.vault] });
    v = { wallet: seat, guard: GUARD };
  }
  owners.set(key, { at: Date.now(), v });
  return v;
}

// ---------------------------------------------------------------- signed messages

/** The text the owner's wallet signs to instruct the committee. One line per field; the instruction on one line. */
export function instructionMessage(name: string, network: string, instruction: string, at: string) {
  return `Moneta: instruct ${name} on ${network}\nInstruction: ${oneLine(instruction)}\nAt: ${at}`;
}
/** The text the owner's wallet signs to get an MCP key. */
export function keyMessage(name: string, at: string) {
  return `Moneta: create an MCP key for ${name} at ${at}`;
}
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
export const MAX_INSTRUCTION = 500;

export function parseInstruction(message: string): { name: string; network: string; instruction: string; at: string } {
  const m = /^Moneta: instruct (\S+) on (\S+)\nInstruction: (.+)\nAt: (\S+)$/.exec(message.replace(/\r\n/g, "\n"));
  if (!m) throw new Error("The signed message is not a Moneta instruction");
  const instruction = m[3].trim();
  if (!instruction) throw new Error("The instruction is empty");
  if (instruction.length > MAX_INSTRUCTION) throw new Error(`Keep the instruction under ${MAX_INSTRUCTION} characters`);
  return { name: m[1].toLowerCase(), network: m[2], instruction, at: m[4] };
}
export function parseKeyMessage(message: string): { name: string; at: string } {
  const m = /^Moneta: create an MCP key for (\S+) at (\S+)$/.exec(message.trim());
  if (!m) throw new Error("The signed message is not a Moneta key request");
  return { name: m[1].toLowerCase(), at: m[2] };
}

const USED = path.join(STATE_ROOT, "owner-signatures.json");
let used: Record<string, number> | null = null;
function usedSignatures() {
  used ??= existsSync(USED) ? (JSON.parse(readFileSync(USED, "utf8")) as Record<string, number>) : {};
  return used;
}
function remember(signature: string) {
  const u = usedSignatures();
  const now = Date.now();
  for (const [k, t] of Object.entries(u)) if (now - t > 2 * SIGNATURE_TTL_MS) delete u[k];
  u[signature.toLowerCase()] = now;
  mkdirSync(path.dirname(USED), { recursive: true });
  writeFileSync(USED, JSON.stringify(u));
}

/** Checks a signed owner request: fresh timestamp, never seen, signed by the wallet that controls the vault.
 *  Accepts plain wallets (personal_sign) and smart wallets (ERC-1271 through viem's verifyMessage). */
export async function checkOwnerSignature(a: AgentRecord, message: string, signature: Hex, at: string): Promise<OwnerInfo> {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) throw new Error("The signed message has no valid time");
  if (Date.now() - t > SIGNATURE_TTL_MS) throw new Error("The signature is more than 5 minutes old; sign again");
  if (t - Date.now() > SKEW_MS) throw new Error("The signed time is in the future; check your clock");
  if (usedSignatures()[signature.toLowerCase()]) throw new Error("This signature was already used; sign again");
  const owner = await ownerOf(a);
  let ok = false;
  try {
    ok = isAddressEqual(await recoverMessageAddress({ message, signature }), owner.wallet);
  } catch {
    ok = false;
  }
  if (!ok) ok = await net(a.network).client.verifyMessage({ address: owner.wallet, message, signature }).catch(() => false);
  if (!ok) throw new Error("Only the vault owner can do this: the signature is not from the owner's wallet");
  remember(signature);
  return owner;
}

// ---------------------------------------------------------------- MCP keys

interface KeyRecord {
  hash: string;
  /** The agent's ENS name (or label). A key works for that name on every network where the signer owns the vault. */
  name: string;
  owner: Address;
  createdAt: string;
  lastUsedAt?: string;
}
const KEYS = path.join(STATE_ROOT, "mcp-keys.json");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const readKeys = (): KeyRecord[] => (existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : []);
function writeKeys(k: KeyRecord[]) {
  mkdirSync(path.dirname(KEYS), { recursive: true });
  writeFileSync(KEYS, JSON.stringify(k, null, 2), { mode: 0o600 });
}

/** A new key for `name`, returned once. Only its sha256 is stored. A new key replaces the owner's earlier one. */
export function createKey(name: string, owner: Address): string {
  const token = `moneta_${randomBytes(32).toString("base64url")}`;
  const keys = readKeys().filter((k) => !(k.name === name && isAddressEqual(k.owner, owner)));
  keys.push({ hash: sha256(token), name, owner: getAddress(owner), createdAt: new Date().toISOString() });
  writeKeys(keys);
  return token;
}

/** The key record for a bearer token, or null. */
export function keyFor(token: string | undefined): KeyRecord | null {
  if (!token) return null;
  const h = sha256(token.trim());
  return readKeys().find((k) => k.hash === h) ?? null;
}
export function touchKey(hash: string) {
  const keys = readKeys();
  const k = keys.find((x) => x.hash === hash);
  if (k) {
    k.lastUsedAt = new Date().toISOString();
    writeKeys(keys);
  }
}

/** Bearer token from an Authorization header. */
export const bearer = (h: string | undefined) => (h && /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, "").trim() : undefined);

// ---------------------------------------------------------------- owner transactions

export const OWNER_ACTIONS = ["approve_trade", "reject_trade", "to_budget", "from_budget", "withdraw", "deposit"] as const;
export type OwnerAction = (typeof OWNER_ACTIONS)[number];

interface Tx {
  to: Address;
  data: Hex;
  value: "0";
  chainId: number;
  what: string;
}

/** The exact transactions the owner sends from their own wallet for one action, with a plain explanation. Read-only. */
export async function prepareOwnerAction(a: AgentRecord, action: OwnerAction, amountUsd?: number, pendingId?: number) {
  const n = net(a.network);
  const v = await n.vault(a.vault);
  const owner = await ownerOf(a);
  const chainId = n.d.chainId;
  const usdToken = (await n.client.readContract({ address: a.vault, abi: ownerCalls, functionName: "budgetToken" })) as Address;
  const usd = (x: number) => parseUnits(x.toFixed(6), 6); // mUSD has 6 decimals on both networks
  const notes: string[] = [];
  const needAmount = () => {
    if (!(amountUsd && amountUsd > 0 && Number.isFinite(amountUsd))) throw new Error(`${action} needs amountUsd above 0`);
    return amountUsd;
  };
  const needPending = () => {
    if (pendingId == null || !Number.isInteger(pendingId) || pendingId < 0) throw new Error(`${action} needs pendingId`);
    const t = v.pendingTrades.find((p) => p.id === pendingId);
    if (!t) throw new Error(`Trade #${pendingId} is not waiting for approval. Waiting now: ${v.pendingTrades.map((p) => `#${p.id} ${p.side} ${p.amountUsd.toFixed(2)} USD`).join(", ") || "none"}`);
    return t;
  };
  /** A vault call from the owner, wrapped in MonetaGuard.execute when the guard owns the vault. */
  const vaultCall = (data: Hex, what: string): Tx =>
    owner.guard
      ? { to: owner.guard, data: encodeFunctionData({ abi: guardAbi, functionName: "execute", args: [a.vault, data] }), value: "0", chainId, what: `${what} (through MonetaGuard, which owns the vault)` }
      : { to: a.vault, data, value: "0", chainId, what };

  let txs: Tx[] = [];
  let explanation = "";
  switch (action) {
    case "approve_trade": {
      const t = needPending();
      txs = [vaultCall(encodeFunctionData({ abi: ownerCalls, functionName: "approveTrade", args: [BigInt(t.id)] }), `approveTrade(${t.id})`)];
      explanation = `Approves trade #${t.id}: ${t.side} ${t.amountUsd.toFixed(2)} USD, queued ${t.createdAt} because it is above the approval threshold. The vault runs the swap in the same transaction and counts it against today's cap.`;
      break;
    }
    case "reject_trade": {
      const t = needPending();
      txs = [vaultCall(encodeFunctionData({ abi: ownerCalls, functionName: "rejectTrade", args: [BigInt(t.id)] }), `rejectTrade(${t.id})`)];
      explanation = `Rejects trade #${t.id} (${t.side} ${t.amountUsd.toFixed(2)} USD). Nothing moves.`;
      break;
    }
    case "to_budget": {
      const x = needAmount();
      const room = v.budget.capUsd - v.budget.usd;
      if (x > v.cashUsd) throw new Error(`Only ${v.cashUsd.toFixed(2)} USD of capital is free to move`);
      if (x > room) notes.push(`The budget cap is ${v.budget.capUsd} USD and it holds ${v.budget.usd.toFixed(2)}; the agent only refills up to the cap, but the owner may go above it.`);
      txs = [vaultCall(encodeFunctionData({ abi: ownerCalls, functionName: "allocateBudget", args: [usd(x)] }), `allocateBudget(${x} USD)`)];
      explanation = `Moves ${x} USD of capital into the operating budget, which pays the advisors. The agent cannot trade the budget.`;
      break;
    }
    case "from_budget": {
      const x = needAmount();
      if (x > v.budget.usd) throw new Error(`The budget holds ${v.budget.usd.toFixed(2)} USD`);
      txs = [vaultCall(encodeFunctionData({ abi: ownerCalls, functionName: "releaseBudget", args: [usd(x)] }), `releaseBudget(${x} USD)`)];
      explanation = `Moves ${x} USD of unused budget back to capital. Withdraw it afterwards to take it out of the vault.`;
      break;
    }
    case "withdraw": {
      const x = needAmount();
      if (owner.guard) throw new Error("MonetaGuard owns this vault: a withdrawal needs the wallet and a Falcon-512 signature (MonetaGuard.executePQ), which this tool cannot prepare");
      if (x > v.cashUsd) notes.push(`Capital outside the budget is ${v.cashUsd.toFixed(2)} USD; withdrawing more also shrinks the operating budget.`);
      txs = [vaultCall(encodeFunctionData({ abi: ownerCalls, functionName: "withdraw", args: [usdToken, owner.wallet, usd(x)] }), `withdraw(${x} USD to the owner)`)];
      explanation = `Sends ${x} USD from the vault to the owner's wallet ${owner.wallet}.`;
      break;
    }
    case "deposit": {
      const x = needAmount();
      const bal = (await n.client.readContract({ address: usdToken, abi: erc20, functionName: "balanceOf", args: [owner.wallet] })) as bigint;
      if (bal < usd(x)) {
        // Testnet mUSD is a test token anyone can mint; production would use USDC and skip this step.
        txs.push({ to: usdToken, data: encodeFunctionData({ abi: transferAbi, functionName: "mint", args: [owner.wallet, usd(x)] }), value: "0", chainId, what: `mint ${x} test mUSD to the owner` });
        notes.push(`The owner's wallet holds ${(Number(bal) / 1e6).toFixed(2)} mUSD, so the first transaction mints test mUSD.`);
      }
      txs.push({ to: usdToken, data: encodeFunctionData({ abi: transferAbi, functionName: "transfer", args: [a.vault, usd(x)] }), value: "0", chainId, what: `transfer ${x} mUSD to the vault` });
      explanation = `Adds ${x} USD to the vault's capital with a plain token transfer. The agent invests it inside the same limits.`;
      break;
    }
  }
  return {
    agent: a.name ?? a.label,
    network: a.network,
    networkLabel: n.label,
    chainId,
    vault: a.vault,
    from: owner.wallet,
    action,
    explanation,
    transactions: txs,
    notes,
    howToSend: `Send ${txs.length > 1 ? "these transactions in order" : "this transaction"} from ${owner.wallet} on ${n.label} (chain ${chainId}). Moneta never signs for the owner.`,
  };
}
