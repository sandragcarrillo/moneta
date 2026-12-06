// Buys one opinion over x402 and prints the settlement: proves the agent can pay a seat on its network.
// Usage: MONETA_NETWORK=sepolia|hedera-testnet MONETA_TEAM_URL=http://localhost:8790 npx tsx src/team-check.ts [seat]
import { buyOpinion } from "./x402.js";
import type { SeatAnswer } from "./committee.js";
import type { Seat } from "./pricing.js";

const seat = (process.argv[2] ?? "steady") as Seat;
const state = JSON.stringify({ portfolio: { usd: 500, assetUsd: 300, lpUsd: 200 }, bands: { usd: [0.3, 0.6], asset: [0.2, 0.5], lp: [0.1, 0.4] }, note: "x402 check" });
const { data, purchase } = await buyOpinion<SeatAnswer>(seat, "standard", {
  network: process.env.MONETA_NETWORK ?? "hedera-testnet",
  today: new Date().toISOString().slice(0, 10),
  state,
  limits: "Hard limits: max 50 USD per trade, 150 USD per day.",
});
console.log(JSON.stringify(data.data, null, 2));
console.log(purchase ? `paid ${purchase.amount} ${purchase.unit} (${purchase.usd.toFixed(5)} USD) to ${purchase.payTo}\n${purchase.url}` : "no settlement header");
