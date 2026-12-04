// Owner action, run once: gives the agent its own Hedera account and key, makes it the vault's agent,
// and opens the HCS topic where it logs every decision. Idempotent: skips what already exists.
import { Client, AccountId, PrivateKey, AccountCreateTransaction, TopicCreateTransaction, Hbar } from "@hashgraph/sdk";
import type { Hex } from "viem";
import { deployment as d, env, saveEnv } from "./config.js";
import { publicClient, walletFor, vaultAbi, hashscanTx } from "./chain.js";

const ownerKey = PrivateKey.fromStringECDSA(env("PRIVATE_KEY"));
const owner = Client.forTestnet().setOperator(AccountId.fromString(env("HEDERA_ACCOUNT_ID")), ownerKey);

if (!process.env.AGENT_PRIVATE_KEY) {
  const key = PrivateKey.generateECDSA();
  const tx = await new AccountCreateTransaction().setECDSAKeyWithAlias(key.publicKey).setInitialBalance(new Hbar(30)).setAccountMemo("Moneta investor agent").execute(owner);
  const receipt = await tx.getReceipt(owner);
  saveEnv("AGENT_PRIVATE_KEY", `0x${key.toStringRaw()}`);
  saveEnv("AGENT_ACCOUNT_ID", receipt.accountId!.toString());
  saveEnv("AGENT_EVM_ADDRESS", `0x${key.publicKey.toEvmAddress()}`);
  console.log(`Agent account: ${receipt.accountId} (30 HBAR for gas)`);
} else {
  console.log(`Agent account already exists: ${env("AGENT_ACCOUNT_ID")}`);
}

const agentEvm = env("AGENT_EVM_ADDRESS") as Hex;
const current = await publicClient.readContract({ address: d.vault, abi: vaultAbi, functionName: "agent" });
if (current.toLowerCase() !== agentEvm.toLowerCase()) {
  const hash = await walletFor(env("PRIVATE_KEY") as Hex).writeContract({ address: d.vault, abi: vaultAbi, functionName: "setAgent", args: [agentEvm] });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`Vault now takes orders only from ${agentEvm}: ${hashscanTx(hash)}`);
} else {
  console.log(`Vault already has agent ${agentEvm}`);
}

if (!process.env.HCS_TOPIC_ID) {
  const agentPub = PrivateKey.fromStringECDSA(env("AGENT_PRIVATE_KEY")).publicKey;
  const tx = await new TopicCreateTransaction().setTopicMemo("Moneta: investor agent decision log").setAdminKey(ownerKey.publicKey).setSubmitKey(agentPub).execute(owner);
  const receipt = await tx.getReceipt(owner);
  saveEnv("HCS_TOPIC_ID", receipt.topicId!.toString());
  console.log(`HCS decision log: https://hashscan.io/testnet/topic/${receipt.topicId}`);
} else {
  console.log(`HCS decision log already exists: ${env("HCS_TOPIC_ID")}`);
}
owner.close();
