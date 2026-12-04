// The investment team as paid services. Every seat (six advisors, the Director, Risk) is an HTTP endpoint that sells
// one opinion per call over x402, settled in HBAR on Hedera testnet through the Blocky402 facilitator. The agent buys
// each opinion it uses from its own Hedera account; the vault's operating budget reimburses it after the cycle.
// Settlement is on Hedera for agents on every network: Hedera is the one network here with a hosted facilitator.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { ExactHederaScheme as ExactHederaClient } from "@x402/hedera/exact/client";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ROOT } from "./config.js";
import { MARGIN, MEASURED_SEAT_USD, seatModel, type Seat, type Tier } from "./pricing.js";

export const SEATS: Seat[] = ["steady", "trend", "opportunities", "yield", "news", "flows", "director", "risk"];
export const TIERS: Tier[] = ["standard", "pro"];
export const TEAM_FILE = path.join(ROOT, "contracts/deployments/team-hedera.json");
export const X402_NETWORK = "hedera:testnet";
export const HBAR = "0.0.0";
export const FACILITATOR_URL = process.env.X402_FACILITATOR_URL ?? "https://api.testnet.blocky402.com";
const TINYBARS = 1e8;

export type TeamAccounts = Partial<Record<Seat, { accountId: string; evm: string }>>;
export function teamAccounts(): TeamAccounts {
  return existsSync(TEAM_FILE) ? JSON.parse(readFileSync(TEAM_FILE, "utf8")) : {};
}

/** Published price of one opinion: measured model cost plus Moneta's margin. */
export function seatPriceUsd(seat: Seat, tier: Tier): number {
  const model = seatModel(seat, tier);
  const cost = seat === "news" || seat === "director" || seat === "risk" ? MEASURED_SEAT_USD[seat] : MEASURED_SEAT_USD[model];
  return cost * (1 + MARGIN);
}

// HBAR/USD from the network's own exchange rate, refreshed every 10 minutes.
let rate: { usd: number; at: number } | null = null;
export async function hbarUsd(): Promise<number> {
  if (rate && Date.now() - rate.at < 600_000) return rate.usd;
  const res = await fetch("https://testnet.mirrornode.hedera.com/api/v1/network/exchangerate");
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  const r = ((await res.json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } }).current_rate;
  rate = { usd: r.cent_equivalent / r.hbar_equivalent / 100, at: Date.now() };
  return rate.usd;
}

export async function seatPriceTinybars(seat: Seat, tier: Tier): Promise<bigint> {
  return BigInt(Math.max(1, Math.ceil((seatPriceUsd(seat, tier) / (await hbarUsd())) * TINYBARS)));
}

export const tinybarsToUsd = async (t: bigint | string) => (Number(t) / TINYBARS) * (await hbarUsd());

/** HashScan link for a Hedera transaction id ("0.0.x@secs.nanos"). */
export function hashscanTxId(id: string) {
  const [acct, ts] = id.split("@");
  return `https://hashscan.io/testnet/transaction/${acct}-${ts?.replace(".", "-")}`;
}

// ---------------------------------------------------------------- buyer side (the agent)

/** One opinion bought: what was paid, to whom, and the settlement on Hedera. */
export interface Purchase {
  seat: Seat;
  payTo: string;
  tinybars: string;
  usd: number;
  tx: string; // Hedera transaction id
  url: string;
}

/** The most the agent signs for a single opinion, whatever a seat asks: 5 HBAR (News, the dearest seat, is about 1.7). */
const MAX_PER_PAYMENT = String(5 * TINYBARS);

let paid: ReturnType<typeof wrapFetchWithPayment> | null = null;
let http: x402HTTPClient | null = null;
function payer() {
  if (!paid) {
    const signer = createClientHederaSigner(process.env.AGENT_ACCOUNT_ID!, PrivateKey.fromStringECDSA(process.env.AGENT_PRIVATE_KEY!), { network: X402_NETWORK });
    const client = new x402Client()
      .register("hedera:*", new ExactHederaClient(signer))
      .setSpendControls({ allowedAssets: [{ network: X402_NETWORK, asset: HBAR, maxAmountPerPayment: MAX_PER_PAYMENT }] });
    http = new x402HTTPClient(client);
    paid = wrapFetchWithPayment(fetch, client);
  }
  return { paid: paid!, http: http! };
}

/** x402 is on when the team's URL and the agent's Hedera account are set; otherwise seats run in process. */
export const teamUrl = () => (process.env.MONETA_TEAM_URL && process.env.AGENT_ACCOUNT_ID && process.env.AGENT_PRIVATE_KEY ? process.env.MONETA_TEAM_URL.replace(/\/$/, "") : null);

export async function buyOpinion<T>(seat: Seat, tier: Tier, body: unknown): Promise<{ data: T; purchase: Purchase | null }> {
  const base = teamUrl();
  if (!base) throw new Error("x402 team is not configured");
  const { paid, http } = payer();
  const res = await paid(`${base}/team/${tier}/${seat}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${seat}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as T;
  let purchase: Purchase | null = null;
  try {
    const settle = http.getPaymentSettleResponse((name) => res.headers.get(name));
    if (settle?.success && settle.transaction) {
      const acct = teamAccounts()[seat]?.accountId ?? "";
      const tinybars = (await seatPriceTinybars(seat, tier)).toString();
      purchase = { seat, payTo: acct, tinybars, usd: await tinybarsToUsd(tinybars), tx: settle.transaction, url: hashscanTxId(settle.transaction) };
    }
  } catch {
    // No settlement header: the seat answered without charging (it should not happen; the receipt shows it).
  }
  return { data, purchase };
}
