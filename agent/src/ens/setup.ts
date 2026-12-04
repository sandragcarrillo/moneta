// Sets up Moneta's ENSv2 namespace on Sepolia. Every step checks chain state first, so it can be re-run.
//   1. A resolver and a subregistry for moneta.eth, then register moneta.eth (commit, wait 60 s, register).
//   2. advisors.moneta.eth with its own subregistry, and one subname per advisor seat.
//   3. <agent>.moneta.eth with a resolver of its own; the agent's key may write only the last-cycle record.
//   4. Records on every name, and the vaults' ERC-8004 registration files pointing back to the ENS name.
// Usage: npm run ens:setup -- --agent san
import { encodeFunctionData, keccak256, toHex, zeroAddress, labelhash, isAddressEqual, type Address, type Hex } from "viem";
import { setTimeout as sleep } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { createPublicClient, createWalletClient, http, defineChain, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { env } from "../config.js";
import {
  ENS, abi, sepoliaClient as client, sepoliaWallet, readEnsState, writeEnsState, readDeployment, etherscanTx,
  ALL_ROLES, OWNER_ROLES, PARENT, ROOT_NAME, ADVISORS_NAME, CYCLE_KEY,
} from "./ens.js";
import { SEATS, rootCalls, advisorsCalls, agentCalls, registrationFile, cycleSetter } from "./records.js";

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const LABEL = arg("agent", "san");
const DURATION = 365n * 86_400n;

const owner = sepoliaWallet("PRIVATE_KEY");
const me = owner.account.address;
const agentAddr = privateKeyToAccount(env("AGENT_PRIVATE_KEY") as Hex).address;
const state = readEnsState();

async function send(label: string, req: Parameters<typeof owner.writeContract>[0]) {
  const hash = await owner.writeContract(req);
  const r = await client.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted: ${etherscanTx(hash)}`);
  console.log(`  ${label}: ${etherscanTx(hash)}`);
  return r;
}

const hasCode = async (a?: Address) => !!a && ((await client.getCode({ address: a })) ?? "0x") !== "0x";
const salt = (tag: string) => BigInt(keccak256(toHex(`moneta:${tag}`)));

/** Deploys a proxy through ENS's VerifiableFactory; the address comes from the simulation. */
async function deployProxy(tag: string, implementation: Address, data: Hex): Promise<Address> {
  const { request, result } = await client.simulateContract({ account: owner.account, address: ENS.factory, abi: abi.factory, functionName: "deployProxy", args: [implementation, salt(tag), data] });
  await send(`deploy ${tag}`, request);
  return result;
}
const newRegistry = (tag: string) =>
  deployProxy(tag, ENS.userRegistryImpl, encodeFunctionData({ abi: abi.userRegistry, functionName: "initialize", args: [[{ account: me, roleBitmap: ALL_ROLES }]] }));
const newResolver = (tag: string) =>
  deployProxy(tag, ENS.resolverImpl, encodeFunctionData({ abi: abi.resolver, functionName: "initialize", args: [[{ account: me, roleBitmap: ALL_ROLES }], []] }));

async function registerMoneta() {
  if (!(await hasCode(state.monetaResolver))) state.monetaResolver = await newResolver("resolver:moneta"), writeEnsState(state);
  if (!(await hasCode(state.monetaRegistry))) state.monetaRegistry = await newRegistry("registry:moneta.eth"), writeEnsState(state);

  const ownerNow = await client.readContract({ address: ENS.ethRegistry, abi: abi.registry, functionName: "findOwner", args: [PARENT] });
  if (isAddressEqual(ownerNow, me)) return console.log(`${ROOT_NAME} already registered to ${me}`);
  if (!(await client.readContract({ address: ENS.ethRegistrar, abi: abi.registrar, functionName: "isAvailable", args: [PARENT] })))
    throw new Error(`${ROOT_NAME} is taken by ${ownerNow}`);

  const [base, premium] = await client.readContract({ address: ENS.ethRegistrar, abi: abi.registrar, functionName: "getRegisterPrice", args: [PARENT, DURATION, ENS.paymentToken] });
  const price = base + premium;
  console.log(`Registering ${ROOT_NAME} for one year: ${Number(price) / 1e6} test USDC`);
  const bal = await client.readContract({ address: ENS.paymentToken, abi: abi.erc20, functionName: "balanceOf", args: [me] });
  if (bal < price) await send("mint test USDC", { address: ENS.paymentToken, abi: abi.erc20, functionName: "mint", args: [me, price * 2n] } as never);
  const allowance = await client.readContract({ address: ENS.paymentToken, abi: abi.erc20, functionName: "allowance", args: [me, ENS.ethRegistrar] });
  if (allowance < price) await send("approve registrar", { address: ENS.paymentToken, abi: abi.erc20, functionName: "approve", args: [ENS.ethRegistrar, price * 2n] } as never);

  state.secret ??= toHex(randomBytes(32));
  writeEnsState(state);
  const args = [PARENT, me, state.secret, state.monetaRegistry!, state.monetaResolver!, DURATION] as const;
  const commitment = await client.readContract({ address: ENS.ethRegistrar, abi: abi.registrar, functionName: "makeCommitment", args: [...args, toHex(0, { size: 32 })] });
  const committedAt = await client.readContract({ address: ENS.ethRegistrar, abi: abi.registrar, functionName: "commitmentAt", args: [commitment] });
  if (committedAt === 0n) {
    await send("commit", { address: ENS.ethRegistrar, abi: abi.registrar, functionName: "commit", args: [commitment] } as never);
    console.log("  waiting until the commitment is 60 s old on chain");
  }
  const at = await client.readContract({ address: ENS.ethRegistrar, abi: abi.registrar, functionName: "commitmentAt", args: [commitment] });
  while ((await client.getBlock()).timestamp < at + 65n) await sleep(5_000);
  await send(`register ${ROOT_NAME}`, { address: ENS.ethRegistrar, abi: abi.registrar, functionName: "register", args: [PARENT, me, state.secret, state.monetaRegistry!, state.monetaResolver!, DURATION, ENS.paymentToken, toHex(0, { size: 32 })] } as never);
}

/** Registers `label` in `registry` unless it is already ours. */
async function subname(registry: Address, label: string, full: string, opts: { resolver: Address; subregistry?: Address }) {
  const current = await client.readContract({ address: registry, abi: abi.registry, functionName: "findOwner", args: [label] });
  if (isAddressEqual(current, me)) {
    const resolver = await client.readContract({ address: registry, abi: abi.registry, functionName: "getResolver", args: [label] });
    if (!isAddressEqual(resolver, opts.resolver)) await send(`point ${full} to its resolver`, { address: registry, abi: abi.registry, functionName: "setResolver", args: [BigInt(labelhash(label)), opts.resolver] } as never);
    return console.log(`${full} already registered`);
  }
  await send(`register ${full}`, { address: registry, abi: abi.registry, functionName: "register", args: [label, me, opts.subregistry ?? zeroAddress, opts.resolver, OWNER_ROLES, BigInt(state.expiry!)] } as never);
}

async function main() {
  console.log(`Owner ${me} · agent key ${agentAddr} · Sepolia ENSv2\n`);
  await registerMoneta();
  delete state.secret; // only needed between commit and register
  const parentOfMoneta = await client.readContract({ address: state.monetaRegistry!, abi: parseAbi(["function getParent() view returns (address, string)"]), functionName: "getParent" });
  if (isAddressEqual(parentOfMoneta[0], zeroAddress))
    await send("link moneta.eth registry to .eth", { address: state.monetaRegistry!, abi: abi.registry, functionName: "setParent", args: [ENS.ethRegistry, PARENT] } as never);
  state.expiry = Number(await client.readContract({ address: ENS.ethRegistry, abi: abi.registry, functionName: "getExpiry", args: [BigInt(labelhash(PARENT))] }));
  writeEnsState(state);

  // advisors.moneta.eth and the seats
  if (!(await hasCode(state.advisorsRegistry))) {
    state.advisorsRegistry = await newRegistry(`registry:${ADVISORS_NAME}`);
    writeEnsState(state);
    await send("link advisors registry to its parent", { address: state.advisorsRegistry, abi: abi.registry, functionName: "setParent", args: [state.monetaRegistry!, "advisors"] } as never);
  }
  await subname(state.monetaRegistry!, "advisors", ADVISORS_NAME, { resolver: state.monetaResolver!, subregistry: state.advisorsRegistry });
  for (const seat of SEATS) await subname(state.advisorsRegistry!, seat, `${seat}.${ADVISORS_NAME}`, { resolver: state.monetaResolver! });

  // <agent>.moneta.eth on its own resolver
  const agentName = `${LABEL}.${ROOT_NAME}`;
  const a = (state.agents[LABEL] ??= {});
  if (!(await hasCode(a.resolver))) a.resolver = await newResolver(`resolver:${agentName}`), writeEnsState(state);
  await subname(state.monetaRegistry!, LABEL, agentName, { resolver: a.resolver! });

  // Records
  console.log("\nRecords");
  await send(`${ROOT_NAME} records`, { address: state.monetaResolver!, abi: abi.resolver, functionName: "multicall", args: [rootCalls()] } as never);
  await send(`${ADVISORS_NAME} records (${SEATS.length} seats)`, { address: state.monetaResolver!, abi: abi.resolver, functionName: "multicall", args: [advisorsCalls()] } as never);
  await send(`${agentName} records`, { address: a.resolver!, abi: abi.resolver, functionName: "multicall", args: [await agentCalls(LABEL)] } as never);

  // Enhanced Access Control: the agent's key may write one text record, on its own resolver only.
  await send(`delegate "${CYCLE_KEY}" to the agent key`, { address: a.resolver!, abi: abi.resolver, functionName: "grantSetterRoles", args: [cycleSetter(LABEL), agentAddr] } as never);

  // ERC-8004 side of ENSIP-25: each vault's registration file names the ENS name.
  console.log("\nERC-8004 registration files");
  const uri = registrationFile(LABEL);
  const sep = readDeployment("sepolia");
  await send(`Sepolia vault agent #${sep.agentId}`, { address: sep.vault, abi: abi.vault, functionName: "setAgentURI", args: [uri] } as never);
  const hed = readDeployment("hedera-testnet");
  const hedera = defineChain({ id: 296, name: "Hedera testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [env("HEDERA_TESTNET_RPC")] } } });
  const hClient = createPublicClient({ chain: hedera, transport: http() });
  const hWallet = createWalletClient({ account: owner.account, chain: hedera, transport: http() });
  const h = await hWallet.writeContract({ address: hed.vault, abi: abi.vault, functionName: "setAgentURI", args: [uri] });
  await hClient.waitForTransactionReceipt({ hash: h });
  console.log(`  Hedera vault agent #${hed.agentId}: https://hashscan.io/testnet/transaction/${h}`);

  writeEnsState(state);
  console.log(`\nDone: https://sepolia.app.ens.domains/${agentName}`);
}

await main();
