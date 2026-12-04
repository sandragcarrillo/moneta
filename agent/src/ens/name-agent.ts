// Gives a new agent its ENS name: <label>.moneta.eth, owned by the vault's owner, on a resolver of its own.
// Moneta and the owner both hold every role on that resolver; the runner key gets only the last-cycle record.
// If the label is taken, the agent gets <label>-2, <label>-3, and so on.
import { encodeFunctionData, keccak256, toHex, zeroAddress, isAddressEqual, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { env } from "../config.js";
import { ENS, abi, sepoliaClient as client, sepoliaWallet, readEnsState, writeAgentResolver, etherscanTx, ALL_ROLES, OWNER_ROLES, ROOT_NAME } from "./ens.js";
import { agentCallsFor, cycleSetterFor, type AgentDeployment } from "./records.js";

const moneta = () => sepoliaWallet("PRIVATE_KEY");

async function send(what: string, req: Record<string, unknown>) {
  const w = moneta();
  const hash = await w.writeContract(req as never);
  const r = await client.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${what} reverted: ${etherscanTx(hash)}`);
  console.log(`  ${what}: ${etherscanTx(hash)}`);
  return hash;
}

export async function freeLabel(label: string): Promise<string> {
  const registry = readEnsState().monetaRegistry!;
  for (let i = 1; i < 100; i++) {
    const candidate = i === 1 ? label : `${label}-${i}`;
    const owner = await client.readContract({ address: registry, abi: abi.registry, functionName: "findOwner", args: [candidate] });
    if (isAddressEqual(owner, zeroAddress)) return candidate;
  }
  throw new Error(`no free label near ${label}`);
}

export async function isLabelFree(label: string) {
  const owner = await client.readContract({ address: readEnsState().monetaRegistry!, abi: abi.registry, functionName: "findOwner", args: [label] });
  return isAddressEqual(owner, zeroAddress);
}

/** Registers the name if needed and (re)publishes its records. Returns the ENS name. */
export async function nameAgent(opts: { label: string; owner: Address; deps: AgentDeployment[] }): Promise<string> {
  const state = readEnsState();
  const me = moneta().account.address;
  const runner = privateKeyToAccount(env("AGENT_PRIVATE_KEY") as Hex).address;
  const registry = state.monetaRegistry!;
  let entry = state.agents[opts.label];
  if (!entry?.resolver) {
    // Resolver: Moneta keeps the roles to publish records, the owner gets the same roles.
    const data = encodeFunctionData({ abi: abi.resolver, functionName: "initialize", args: [[{ account: me, roleBitmap: ALL_ROLES }, { account: opts.owner, roleBitmap: ALL_ROLES }], []] });
    const { request, result } = await client.simulateContract({ account: moneta().account, address: ENS.factory, abi: abi.factory, functionName: "deployProxy", args: [ENS.resolverImpl, BigInt(keccak256(toHex(`moneta:resolver:${opts.label}.${ROOT_NAME}`))), data] });
    await send(`resolver for ${opts.label}.${ROOT_NAME}`, request as never);
    entry = { resolver: result };
    writeAgentResolver(opts.label, result);
  }
  const name = `${opts.label}.${ROOT_NAME}`;
  const current = await client.readContract({ address: registry, abi: abi.registry, functionName: "findOwner", args: [opts.label] });
  if (isAddressEqual(current, zeroAddress)) {
    await send(`register ${name} to ${opts.owner}`, { address: registry, abi: abi.registry, functionName: "register", args: [opts.label, opts.owner, zeroAddress, entry.resolver!, OWNER_ROLES, BigInt(state.expiry!)] });
  } else if (!isAddressEqual(current, opts.owner)) {
    throw new Error(`${name} belongs to ${current}`);
  }
  await send(`${name} records`, { address: entry.resolver!, abi: abi.resolver, functionName: "multicall", args: [await agentCallsFor(name, opts.deps)] });
  await send(`delegate the last-cycle record to the runner`, { address: entry.resolver!, abi: abi.resolver, functionName: "grantSetterRoles", args: [cycleSetterFor(name), runner] });
  return name;
}
