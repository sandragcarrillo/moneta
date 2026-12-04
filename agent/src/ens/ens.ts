// ENSv2 on Sepolia: Moneta's namespace. moneta.eth is Moneta, advisors.moneta.eth holds the shared advisor team,
// and every investor agent gets <label>.moneta.eth with its own resolver, so delegating a record to one agent
// never reaches another name.
// Contract addresses: ENS docs (docs.ens.domains/learn/deployments, Sepolia ENSv2) and ens-cli (contracts-v2 07e55a05).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, parseAbi, concat, toHex, numberToHex, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { packetToBytes } from "viem/ens";
import { ROOT, STATE_ROOT, env } from "../config.js";

export const ENS = {
  rootRegistry: "0xb458d6a3a77919449d03e7a6903c26827c1ec43f",
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  ethRegistrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
  paymentToken: "0x240b0316df57887dbbe58b586508b19e633a14aa", // MockUSDC, open mint
  factory: "0xda70306c98e97ece36f997a21368e53298572991", // VerifiableFactory (also the registry factory on Sepolia)
  resolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c", // PermissionedResolverImpl
  userRegistryImpl: "0x0822d199699f0a9d378617817a1439663234a126", // current UserRegistryImpl (sepolia-adhoc)
  universalResolver: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe",
} as const satisfies Record<string, Address>;

export const IDENTITY_REGISTRY: Address = "0x8004A818BFB912233c491871b3d84c89A494BD9e"; // same address on both chains
export const PARENT = "moneta";
export const ROOT_NAME = `${PARENT}.eth`;
export const ADVISORS_NAME = `advisors.${ROOT_NAME}`;
/** The one record the agent's key may write on its own name (Enhanced Access Control, scoped to this key). */
export const CYCLE_KEY = "moneta.last-cycle";

export const CHAIN_IDS = { sepolia: 11155111, "hedera-testnet": 296 } as const;
export type Net = keyof typeof CHAIN_IDS;

// Enhanced Access Control: one bit per role in each nybble; admin roles sit 128 bits higher.
export const ALL_ROLES = BigInt("0x" + "1".repeat(64));
const R = { UNREGISTER: 1n << 12n, RENEW: 1n << 16n, SET_SUBREGISTRY: 1n << 20n, SET_RESOLVER: 1n << 24n };
export const OWNER_ROLES =
  R.UNREGISTER | R.RENEW | R.SET_SUBREGISTRY | R.SET_RESOLVER |
  ((R.UNREGISTER | R.RENEW | R.SET_SUBREGISTRY | R.SET_RESOLVER) << 128n) |
  ((1n << 28n) << 128n); // ROLE_CAN_TRANSFER_ADMIN

export const abi = {
  registrar: parseAbi([
    "function isAvailable(string label) view returns (bool)",
    "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
    "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
    "function commit(bytes32 commitment)",
    "function commitmentAt(bytes32 commitment) view returns (uint64)",
    "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)",
  ]),
  registry: parseAbi([
    "function getSubregistry(string label) view returns (address)",
    "function getResolver(string label) view returns (address)",
    "function findOwner(string label) view returns (address)",
    "function getExpiry(uint256 anyId) view returns (uint64)",
    "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expires) returns (uint256)",
    "function setParent(address parent, string label)",
    "function setResolver(uint256 anyId, address resolver)",
    "function setSubregistry(uint256 anyId, address registry)",
  ]),
  factory: parseAbi(["function deployProxy(address implementation, uint256 salt, bytes data) returns (address)"]),
  userRegistry: parseAbi(["function initialize((address account, uint256 roleBitmap)[] grants)"]),
  resolver: parseAbi([
    "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
    "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
    "function setText(bytes name, string key, string value)",
    "function setData(bytes name, string key, bytes value)",
    "function multicall(bytes[] calls) returns (bytes[])",
    "function grantSetterRoles(bytes setter, address account) returns (bool)",
  ]),
  erc20: parseAbi([
    "function mint(address to, uint256 amount)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function balanceOf(address) view returns (uint256)",
    "function allowance(address, address) view returns (uint256)",
  ]),
  universalResolver: parseAbi([
    "function resolve(bytes name, bytes data) view returns (bytes, address)",
    "function findResolver(bytes name) view returns (address resolver, bytes32 node, uint256 offset)",
  ]),
  record: parseAbi([
    "function text(bytes32 node, string key) view returns (string)",
    "function data(bytes32 node, string key) view returns (bytes)",
    "function addr(bytes32 node, uint256 coinType) view returns (bytes)",
  ]),
  identity: parseAbi(["function tokenURI(uint256 agentId) view returns (string)", "function ownerOf(uint256 agentId) view returns (address)"]),
  vault: parseAbi(["function setAgentURI(string agentURI)", "function agentId() view returns (uint256)", "function owner() view returns (address)"]),
};

export const sepoliaClient = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC) });
export function sepoliaWallet(key: "PRIVATE_KEY" | "AGENT_PRIVATE_KEY") {
  return createWalletClient({ account: privateKeyToAccount(env(key) as Hex), chain: sepolia, transport: http(process.env.SEPOLIA_RPC) });
}

/** DNS wire format, which ENSv2 resolvers take instead of a namehash. */
export const dns = (name: string) => toHex(packetToBytes(name));

/** ERC-7930 interoperable address (v1, EVM): version 0x0001, chain type 0x0000, chain reference as minimal big-endian bytes. */
export function interop(chainId: number, address?: Address): Hex {
  const ref = numberToHex(chainId);
  const refBytes = ref.length % 2 ? `0x0${ref.slice(2)}` : ref;
  const refLen = (refBytes.length - 2) / 2;
  return concat([
    "0x00010000",
    numberToHex(refLen, { size: 1 }),
    refBytes as Hex,
    numberToHex(address ? 20 : 0, { size: 1 }),
    ...(address ? [address.toLowerCase() as Hex] : []),
  ]);
}

/** ENSIP-11 coin type for an EVM chain. */
export const coinType = (chainId: number) => BigInt((0x80000000 | chainId) >>> 0);

export interface NetDeployment {
  chainId: number;
  vault: Address;
  agentId: number;
  agent: Address;
  treasury?: Address;
  mUSD: Address;
  asset: Address;
  assetSymbol: string;
}
export function readDeployment(net: Net): NetDeployment {
  return JSON.parse(readFileSync(path.join(ROOT, "contracts", "deployments", `${net}.json`), "utf8"));
}

/** What the setup created, so every step can be re-run safely. */
export interface EnsState {
  monetaRegistry?: Address;
  monetaResolver?: Address;
  advisorsRegistry?: Address;
  agents: Record<string, { resolver?: Address }>;
  secret?: Hex;
  expiry?: number;
}
// The tree (moneta.eth, advisors, the first agent) is set up once and kept in the repo. Agents created later keep
// their resolver in the state volume, so a redeploy never loses them.
const STATE_FILE = path.join(ROOT, "contracts", "deployments", "ens-sepolia.json");
const AGENTS_FILE = path.join(STATE_ROOT, "ens-agents.json");
const readJsonFile = <T>(f: string, d: T): T => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d);
export function readEnsState(): EnsState {
  const s = readJsonFile<EnsState>(STATE_FILE, { agents: {} });
  return { ...s, agents: { ...s.agents, ...readJsonFile<EnsState["agents"]>(AGENTS_FILE, {}) } };
}
/** Writes the tree. Only ens/setup.ts uses this. */
export function writeEnsState(s: EnsState) {
  const repo = readJsonFile<EnsState>(STATE_FILE, { agents: {} });
  const added = readJsonFile<EnsState["agents"]>(AGENTS_FILE, {});
  const agents = Object.fromEntries(Object.entries(s.agents).filter(([k]) => !(k in added) || k in repo.agents));
  writeFileSync(STATE_FILE, JSON.stringify({ ...s, agents }, null, 2) + "\n");
}
/** Records the resolver of an agent created through the factory. */
export function writeAgentResolver(label: string, resolver: Address) {
  const added = readJsonFile<EnsState["agents"]>(AGENTS_FILE, {});
  added[label] = { resolver };
  mkdirSync(STATE_ROOT, { recursive: true });
  writeFileSync(AGENTS_FILE, JSON.stringify(added, null, 2) + "\n");
}

export const etherscanTx = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;
