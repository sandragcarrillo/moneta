// Public, append-only log of every decision on Hedera Consensus Service.
// Only the agent's key can submit to the topic; anyone can read it on the mirror node or HashScan.
import { Client, AccountId, PrivateKey, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { env, NETWORK } from "./config.js";

let client: Client | null = null;
function agentClient() {
  if (!client) {
    client = Client.forTestnet().setOperator(
      AccountId.fromString(env("AGENT_ACCOUNT_ID")),
      PrivateKey.fromStringECDSA(env("AGENT_PRIVATE_KEY")),
    );
  }
  return client;
}

export async function logToHcs(entry: unknown): Promise<{ topicId: string; sequence: number; url: string } | null> {
  if (NETWORK !== "hedera-testnet" || !process.env.HCS_TOPIC_ID || !process.env.AGENT_ACCOUNT_ID) return null;
  const topicId = env("HCS_TOPIC_ID");
  const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(JSON.stringify(entry)).execute(agentClient());
  const receipt = await tx.getReceipt(agentClient());
  const sequence = Number(receipt.topicSequenceNumber);
  return { topicId, sequence, url: `https://hashscan.io/testnet/topic/${topicId}` };
}

export function closeHcs() {
  client?.close();
  client = null;
}
