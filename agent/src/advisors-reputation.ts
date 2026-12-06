// Gives every marked seat its ERC-8004 identity, then marks all due opinions on this network.
// Usage: MONETA_NETWORK=sepolia|hedera-testnet npx tsx src/advisors-reputation.ts
import { ensureIdentities, markDue, readReputation, standing, MARKED } from "./reputation.js";

await ensureIdentities();
const { marks, fired } = await markDue();
const s = readReputation();
console.log(`\n${marks} new marks${fired.length ? `, fired: ${fired.join(", ")}` : ""}`);
for (const seat of MARKED) {
  const st = standing(s.seats[seat]);
  console.log(`  ${seat.padEnd(13)} v${st.version}  ${st.average ?? "-"}/100 over ${st.opinions}`);
}
