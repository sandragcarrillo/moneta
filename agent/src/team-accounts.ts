// One Hedera account per seat of the investment team (six advisors, the Director and Risk). Each seat sells its
// opinion over x402 and is paid into its own account, so every seat's earnings are public on HashScan.
// Idempotent: seats already in contracts/deployments/team-hedera.json are kept.
// Usage: npx tsx src/team-accounts.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from "@hashgraph/sdk";
import { env, saveEnv } from "./config.js";
import { SEATS, TEAM_FILE, type TeamAccounts } from "./x402.js";

const team: TeamAccounts = existsSync(TEAM_FILE) ? JSON.parse(readFileSync(TEAM_FILE, "utf8")) : {};
const keys: Record<string, string> = process.env.TEAM_SEAT_KEYS ? JSON.parse(process.env.TEAM_SEAT_KEYS) : {};

const client = Client.forTestnet().setOperator(AccountId.fromString(env("HEDERA_ACCOUNT_ID")), PrivateKey.fromStringECDSA(env("PRIVATE_KEY")));
for (const seat of SEATS) {
  if (team[seat]) continue;
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key)
    .setInitialBalance(new Hbar(1))
    .setAccountMemo(`Moneta investment team: ${seat}`)
    .execute(client);
  const accountId = (await tx.getReceipt(client)).accountId!.toString();
  team[seat] = { accountId, evm: `0x${key.publicKey.toEvmAddress()}` };
  keys[seat] = key.toStringRaw();
  // Save after every seat so a failure halfway never loses a key.
  saveEnv("TEAM_SEAT_KEYS", JSON.stringify(keys));
  writeFileSync(TEAM_FILE, JSON.stringify(team, null, 2) + "\n");
  console.log(`${seat.padEnd(14)} ${accountId}  ${team[seat].evm}`);
}
client.close();
console.log(`team accounts in ${TEAM_FILE}`);
