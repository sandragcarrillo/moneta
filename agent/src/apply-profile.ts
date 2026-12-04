// Owner action: score the questionnaire and write the resulting limits to the vault on-chain.
// Usage: npm run profile -- profiles/moderate.json
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Hex } from "viem";
import { deployment as d, DECIMALS, ASSET, STATE_DIR, env } from "./config.js";
import { publicClient, walletFor, vaultAbi, readSqrtPrice, usdPerAsset, hashscanTx } from "./chain.js";
import { scoreProfile, type Answers } from "./profile.js";

const file = process.argv[2];
if (!file) throw new Error("Usage: npm run profile -- <answers.json>");
const answers = JSON.parse(readFileSync(file, "utf8")) as Answers;
const policy = scoreProfile(answers);
const price = usdPerAsset(await readSqrtPrice());

const usd = (x: number) => BigInt(Math.floor(x * 10 ** DECIMALS.mUSD));
const asset = (x: number) => BigInt(Math.floor((x / price) * 10 ** DECIMALS.asset));

const owner = walletFor(env("PRIVATE_KEY") as Hex);
const calls = [
  { functionName: "setLimits", args: [d.mUSD, { maxPerTrade: usd(policy.maxTradeUsd), dailyCap: usd(policy.dailyCapUsd), approvalAbove: usd(policy.approvalAboveUsd) }] },
  { functionName: "setLimits", args: [ASSET.address, { maxPerTrade: asset(policy.maxTradeUsd), dailyCap: asset(policy.dailyCapUsd), approvalAbove: asset(policy.approvalAboveUsd) }] },
  { functionName: "setMaxImpactBps", args: [policy.maxImpactBps] },
] as const;

const txs: string[] = [];
for (const c of calls) {
  const hash = await owner.writeContract({ address: d.vault, abi: vaultAbi, ...(c as any) });
  await publicClient.waitForTransactionReceipt({ hash });
  txs.push(hashscanTx(hash));
}

mkdirSync(STATE_DIR, { recursive: true });
writeFileSync(path.join(STATE_DIR, "profile.json"), JSON.stringify({ answers, policy, priceAtApply: price, appliedAt: new Date().toISOString(), txs }, null, 2));
console.log(`Profile: ${policy.profile} (score ${policy.score}/10)`);
console.log(`Vault limits: max ${policy.maxTradeUsd} USD per trade, ${policy.dailyCapUsd} USD per day, owner approval above ${policy.approvalAboveUsd} USD, max price impact ${policy.maxImpactBps / 100}%`);
txs.forEach((t) => console.log("  " + t));
