// Checks the owner's signed requests and MCP keys with a throwaway wallet and a mocked owner() read. No transactions.
// Usage: MONETA_STATE=$(mktemp -d) npx tsx src/owner-check.ts
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { net } from "./nets.js";
import { STATE_ROOT } from "./config.js";
import type { AgentRecord } from "./agents.js";
import { bearer, checkOwnerSignature, createKey, instructionMessage, keyFor, keyMessage, parseInstruction, parseKeyMessage } from "./owner.js";

if (!process.env.MONETA_STATE) throw new Error("Run with MONETA_STATE set to a scratch folder: this writes keys and used signatures");
let failures = 0;
const check = (what: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};
const rejects = async (what: string, p: Promise<unknown>, match: RegExp) => {
  try {
    await p;
    check(`${what} (accepted)`, false);
  } catch (e) {
    check(`${what}: ${(e as Error).message}`, match.test((e as Error).message));
  }
};

const owner = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const vault = privateKeyToAccount(generatePrivateKey()).address;
const a: AgentRecord = { name: "test.moneta.eth", label: "test", network: "sepolia", vault, agentId: 1, owner: owner.address, createdAt: "" };
// Mock the chain: the vault's owner() is our throwaway wallet.
(net("sepolia").client as unknown as { readContract: () => Promise<unknown> }).readContract = async () => owner.address;

const now = new Date().toISOString();
const msg = instructionMessage("test.moneta.eth", "sepolia", "Put 100 USD\n more into ETH", now);
const p = parseInstruction(msg);
check("instruction message round-trips", p.name === "test.moneta.eth" && p.network === "sepolia" && p.instruction === "Put 100 USD more into ETH" && p.at === now);

const sig = await owner.signMessage({ message: msg });
check("owner signature accepted", (await checkOwnerSignature(a, msg, sig, p.at)).wallet === owner.address);
await rejects("same signature again", checkOwnerSignature(a, msg, sig, p.at), /already used/);
const msg2 = instructionMessage("test.moneta.eth", "sepolia", "Stop the DCA", now);
await rejects("stranger's signature", checkOwnerSignature(a, msg2, await stranger.signMessage({ message: msg2 }), now), /Only the vault owner/);
const old = new Date(Date.now() - 6 * 60_000).toISOString();
const msg3 = instructionMessage("test.moneta.eth", "sepolia", "Stop the DCA", old);
await rejects("signature older than 5 minutes", checkOwnerSignature(a, msg3, await owner.signMessage({ message: msg3 }), old), /more than 5 minutes/);
await rejects("tampered instruction", checkOwnerSignature(a, msg2.replace("Stop", "Start"), await owner.signMessage({ message: msg2 }), now), /Only the vault owner/);

const km = keyMessage("test.moneta.eth", now);
check("key message parses", parseKeyMessage(km).name === "test.moneta.eth");
const token = createKey("test.moneta.eth", owner.address);
check("key found by its token", keyFor(bearer(`Bearer ${token}`))?.owner === owner.address);
check("wrong token finds nothing", keyFor("moneta_nope") === null);
const token2 = createKey("test.moneta.eth", owner.address);
check("a new key replaces the old one", keyFor(token) === null && keyFor(token2) !== null);
console.log(`state in ${STATE_ROOT}`);
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
