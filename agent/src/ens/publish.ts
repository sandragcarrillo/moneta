// After each cycle the agent writes a short summary to its own ENS name, with its own key.
// Enhanced Access Control lets that key set this one text record and nothing else.
import { readEnsState, ROOT_NAME, CYCLE_KEY, ENS, abi, dns, sepoliaClient, sepoliaWallet, etherscanTx } from "./ens.js";

/** The agent's ENS name, from the setup state (null until npm run ens:setup has run). */
export function agentEnsName(): string | null {
  if (process.env.MONETA_ENS_NAME !== undefined) return process.env.MONETA_ENS_NAME || null; // runner-set; empty = no name yet
  const label = Object.keys(readEnsState().agents)[0];
  return label ? `${label}.${ROOT_NAME}` : null;
}

export async function publishCycle(summary: Record<string, unknown>): Promise<string | null> {
  const name = agentEnsName();
  if (!name) return null;
  const [resolver] = await sepoliaClient.readContract({ address: ENS.universalResolver, abi: abi.universalResolver, functionName: "findResolver", args: [dns(name)] });
  const agent = sepoliaWallet("AGENT_PRIVATE_KEY");
  const { request } = await sepoliaClient.simulateContract({
    account: agent.account,
    address: resolver,
    abi: abi.resolver,
    functionName: "setText",
    args: [dns(name), CYCLE_KEY, JSON.stringify(summary)],
  });
  const hash = await agent.writeContract(request);
  await sepoliaClient.waitForTransactionReceipt({ hash });
  return etherscanTx(hash);
}
