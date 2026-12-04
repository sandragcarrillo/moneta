// Writes contracts/test/fixtures/falcon.json: a fresh Falcon key and signatures for MonetaGuard.t.sol.
// Addresses and chain are fixed so the Solidity test can place its contracts at the same spots.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { encodeFunctionData, parseAbi, type Hex } from "viem";
import { enrollKey, executeMessage, keygen, seatMessage, signForGuard } from "./pq.js";
import { AGENT_DIR } from "./config.js";

const CHAIN = 31337;
const GUARD = "0x000000000000000000000000000000000000beef" as Hex;
const VAULT = "0x000000000000000000000000000000000000cafe" as Hex;
const TOKEN = "0x0000000000000000000000000000000000001234" as Hex;
const OWNER = "0x0000000000000000000000000000000000000a11" as Hex;
const NEW_OWNER = "0x0000000000000000000000000000000000000b0b" as Hex;

const keys = keygen();
const withdraw = encodeFunctionData({ abi: parseAbi(["function withdraw(address,address,uint256)"]), functionName: "withdraw", args: [TOKEN, OWNER, 1000n] });
const exec = signForGuard(executeMessage(CHAIN, GUARD, VAULT, 0n, withdraw), keys.secretKey, keys.publicKey);
const seat = signForGuard(seatMessage(CHAIN, GUARD, VAULT, 1n, NEW_OWNER), keys.secretKey, keys.publicKey);

const s = (xs: bigint[]) => xs.map((x) => x.toString());
const out = { h: s(enrollKey(keys.publicKey)), withdraw, execSalt: exec.salt, execS2: s(exec.s2), seatSalt: seat.salt, seatS2: s(seat.s2) };
const file = path.join(AGENT_DIR, "..", "contracts", "test", "fixtures", "falcon.json");
writeFileSync(file, JSON.stringify(out, null, 2));
console.log(`wrote ${file}`);
