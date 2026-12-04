// Checks a Moneta agent name the way any client would: through ENS's Universal Resolver on Sepolia, then against
// the ERC-8004 registries on both chains. Nothing here reads Moneta's local files.
// Usage: npm run ens:verify -- --name san.moneta.eth
import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, namehash, verifyTypedData, createPublicClient, http, defineChain, type Address, type Hex } from "viem";
import { normalize } from "viem/ens";
import { abi, dns, interop, ENS, IDENTITY_REGISTRY, CHAIN_IDS, CYCLE_KEY, sepoliaClient as client } from "./ens.js";
import { advisorName, SEATS } from "./records.js";

const name = normalize(process.argv.includes("--name") ? process.argv[process.argv.indexOf("--name") + 1] : "san.moneta.eth");
const ok = (b: boolean) => (b ? "ok  " : "FAIL");

async function data(n: string, key: string): Promise<Hex> {
  const call = encodeFunctionData({ abi: abi.record, functionName: "data", args: [namehash(n), key] });
  const [res] = await client.readContract({ address: ENS.universalResolver, abi: abi.universalResolver, functionName: "resolve", args: [dns(n), call] });
  return decodeFunctionResult({ abi: abi.record, functionName: "data", data: res });
}
const text = (n: string, key: string) => client.getEnsText({ name: n, key });

const hedera = createPublicClient({
  chain: defineChain({ id: 296, name: "Hedera testnet", nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 }, rpcUrls: { default: { http: [process.env.HEDERA_TESTNET_RPC ?? "https://testnet.hashio.io/api"] } } }),
  transport: http(),
});

console.log(`${name}\n`);
const [addr, resolver] = await Promise.all([client.getEnsAddress({ name }), client.readContract({ address: ENS.universalResolver, abi: abi.universalResolver, functionName: "findResolver", args: [dns(name)] })]);
console.log(`address (pay here)   ${addr}`);
console.log(`resolver             ${resolver[0]}`);
const context = await text(name, "agent-context");
console.log(`agent-context        ${context ? context.split("\n")[0] + ` ... (${context.length} chars)` : "missing"}`);

// ENSIP-25, both directions: the registry entry claims the name, the name attests the entry.
console.log("\nERC-8004 link (ENSIP-25)");
for (const [net, c] of [["sepolia", client], ["hedera-testnet", hedera]] as const) {
  const chainId = CHAIN_IDS[net];
  const vault = (await client.getEnsAddress({ name, coinType: BigInt((0x80000000 | chainId) >>> 0) })) as Address | null;
  const agentId = vault ? await c.readContract({ address: vault, abi: abi.vault, functionName: "agentId" }) : 0n;
  const uri = await c.readContract({ address: IDENTITY_REGISTRY, abi: abi.identity, functionName: "tokenURI", args: [agentId] });
  const file = uri.startsWith("data:application/json;base64,") ? JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString()) : null;
  const claimed = file?.services?.find((s: { name: string }) => s.name === "ENS")?.endpoint;
  const key = `agent-registration[${interop(chainId, IDENTITY_REGISTRY)}][${agentId}]`;
  const attested = await text(name, key);
  console.log(`  ${ok(claimed === name && !!attested)} chain ${chainId}: vault ${vault} is agent #${agentId}; registry claims ${claimed ?? "nothing"}; ${key} = "${attested ?? ""}"`);
}

// ENSIP-28: every listed account must carry a valid, unexpired EIP-712 consent.
console.log("\nOperated accounts (ENSIP-28)");
const words = (h: Hex) => Array.from({ length: (h.length - 2) / 64 }, (_, k) => "0x" + h.slice(2 + k * 64, 66 + k * 64));
const chains = words(await data(name, "accounts-chains")).map((w) => BigInt(w));
for (const chainId of chains) {
  const list = await data(name, `accounts[${chainId}]`);
  for (const w of words(list)) {
    const account = ("0x" + w.slice(26)) as Address;
    const [expiresAt, signature] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], await data(name, `accounts[${chainId}][${account.toLowerCase()}]`));
    const valid = await verifyTypedData({
      address: account,
      domain: { name: "ENS Name Owned Accounts", version: "1", chainId: CHAIN_IDS.sepolia },
      types: { Consent: [{ name: "node", type: "bytes32" }, { name: "accountChainId", type: "uint256" }, { name: "account", type: "address" }, { name: "expiresAt", type: "uint256" }] },
      primaryType: "Consent",
      message: { node: namehash(name), accountChainId: chainId, account, expiresAt },
      signature,
    });
    const fresh = Number(expiresAt) > Date.now() / 1000;
    console.log(`  ${ok(valid && fresh)} chain ${chainId}: ${account}, consent until ${new Date(Number(expiresAt) * 1000).toISOString().slice(0, 10)}`);
  }
}

// ENSIP-31: ERC-7930 entries back to back.
console.log("\nPayment preference (ENSIP-31)");
const pref = (await data(name, "payment-preference")).slice(2);
for (let i = 0; i < pref.length; ) {
  const refLen = parseInt(pref.slice(i + 8, i + 10), 16);
  const chainId = parseInt(pref.slice(i + 10, i + 10 + refLen * 2), 16);
  const addrLen = parseInt(pref.slice(i + 10 + refLen * 2, i + 12 + refLen * 2), 16);
  const token = "0x" + pref.slice(i + 12 + refLen * 2, i + 12 + refLen * 2 + addrLen * 2);
  console.log(`  chain ${chainId}: ${addrLen ? `token ${token}` : "native asset"}`);
  i += 12 + refLen * 2 + addrLen * 2;
}

// Enhanced Access Control: the agent key may write its last-cycle record and nothing else.
console.log("\nDelegation (Enhanced Access Control)");
const agentKey = (await data(name, `accounts[${CHAIN_IDS.sepolia}]`)).slice(-40);
const tryWrite = (key: string) =>
  client.simulateContract({ account: `0x${agentKey}`, address: resolver[0], abi: abi.resolver, functionName: "setText", args: [dns(name), key, "test"] }).then(() => true, () => false);
const [canCycle, canContext] = await Promise.all([tryWrite(CYCLE_KEY), tryWrite("agent-context")]);
console.log(`  ${ok(canCycle)} agent key 0x${agentKey} can write "${CYCLE_KEY}"`);
console.log(`  ${ok(!canContext)} agent key cannot write "agent-context" (reverts)`);

console.log(`\nLast cycle (${CYCLE_KEY}, written by the agent's key)`);
console.log(`  ${(await text(name, CYCLE_KEY)) || "none yet"}`);

console.log("\nAdvisors");
for (const seat of SEATS) console.log(`  ${advisorName(seat).padEnd(36)} ${(await text(advisorName(seat), "description")) ?? "missing"}`);
