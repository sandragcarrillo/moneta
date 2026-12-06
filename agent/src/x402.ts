// The investment team as paid services. Every seat (six advisors, the Director, Risk) is an HTTP endpoint that sells
// one opinion per call over x402, settled on the agent's own network:
//   Hedera agents pay in HBAR on Hedera testnet through the Blocky402 facilitator.
//   Sepolia agents pay in Sepolia mUSD with a Permit2 signature; Moneta's own facilitator relays it on Sepolia. The
//   facilitator only pays gas: the signed permit fixes the token, amount and recipient, so it cannot redirect funds.
// The agent buys each opinion it uses from its own account; the vault's operating budget reimburses it after the cycle.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, maxUint256, parseAbi, publicActions } from "viem";
import { sepolia } from "viem/chains";
import { privateKeyToAccount, nonceManager } from "viem/accounts";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { x402Facilitator } from "@x402/core/facilitator";
import type { FacilitatorClient } from "@x402/core/server";
import { wrapFetchWithPayment } from "@x402/fetch";
import { ExactHederaScheme as ExactHederaClient } from "@x402/hedera/exact/client";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactEvmScheme as ExactEvmClient } from "@x402/evm/exact/client";
import { ExactEvmScheme as ExactEvmFacilitator } from "@x402/evm/exact/facilitator";
import { PERMIT2_ADDRESS, toClientEvmSigner, toFacilitatorEvmSigner } from "@x402/evm";
import { NETWORK, ROOT } from "./config.js";
import { MARGIN, MEASURED_SEAT_USD, seatModel, type Seat, type Tier } from "./pricing.js";

export const SEATS: Seat[] = ["steady", "trend", "opportunities", "yield", "news", "flows", "director", "risk"];
export const TIERS: Tier[] = ["standard", "pro"];
export const TEAM_FILE = path.join(ROOT, "contracts/deployments/team-hedera.json");
export const X402_NETWORK = "hedera:testnet";
export const HBAR = "0.0.0";
export const FACILITATOR_URL = process.env.X402_FACILITATOR_URL ?? "https://api.testnet.blocky402.com";
const TINYBARS = 1e8;

export const SEPOLIA_X402 = "eip155:11155111";
const SEPOLIA_DEPLOYMENT = path.join(ROOT, "contracts/deployments/sepolia.json");
/** Sepolia mUSD, the token Sepolia seats are paid in (6 decimals, like the vault's budget). */
export const SEPOLIA_MUSD = (existsSync(SEPOLIA_DEPLOYMENT) ? JSON.parse(readFileSync(SEPOLIA_DEPLOYMENT, "utf8")).mUSD : "") as `0x${string}`;
const MUSD_UNITS = 1e6;
const sepoliaRpc = () => http(process.env.SEPOLIA_RPC);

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

/** Price of one opinion in Sepolia mUSD base units. */
export const seatPriceMusd = (seat: Seat, tier: Tier) => BigInt(Math.max(1, Math.ceil(seatPriceUsd(seat, tier) * MUSD_UNITS)));

/** HashScan link for a Hedera transaction id ("0.0.x@secs.nanos"). */
export function hashscanTxId(id: string) {
  const [acct, ts] = id.split("@");
  return `https://hashscan.io/testnet/transaction/${acct}-${ts?.replace(".", "-")}`;
}

// ---------------------------------------------------------------- buyer side (the agent)

/** One opinion bought: what was paid, to whom, and the settlement on the agent's network. */
export interface Purchase {
  seat: Seat;
  network: string; // CAIP-2: hedera:testnet or eip155:11155111
  unit: "HBAR" | "mUSD";
  amount: number; // in unit
  atomic: string; // tinybars or mUSD base units
  payTo: string;
  usd: number;
  tx: string; // Hedera transaction id or Sepolia hash
  url: string;
}

/** The most the agent signs for a single opinion, whatever a seat asks: 5 HBAR or 0.5 mUSD (News, the dearest seat, is about 0.08 USD). */
const MAX_HBAR = String(5 * TINYBARS);
const MAX_MUSD = String(0.5 * MUSD_UNITS);

const onSepolia = () => NETWORK === "sepolia";

let paid: ReturnType<typeof wrapFetchWithPayment> | null = null;
let http402: x402HTTPClient | null = null;
async function payer() {
  if (!paid) {
    const client = new x402Client();
    if (onSepolia()) {
      const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as `0x${string}`);
      const pub = createPublicClient({ chain: sepolia, transport: sepoliaRpc() });
      await ensurePermit2Allowance(account, pub);
      client
        .register(SEPOLIA_X402, new ExactEvmClient(toClientEvmSigner(account, pub)))
        .setSpendControls({ allowedAssets: [{ network: SEPOLIA_X402, asset: SEPOLIA_MUSD, maxAmountPerPayment: MAX_MUSD }] });
    } else {
      const signer = createClientHederaSigner(process.env.AGENT_ACCOUNT_ID!, PrivateKey.fromStringECDSA(process.env.AGENT_PRIVATE_KEY!), { network: X402_NETWORK });
      client
        .register("hedera:*", new ExactHederaClient(signer))
        .setSpendControls({ allowedAssets: [{ network: X402_NETWORK, asset: HBAR, maxAmountPerPayment: MAX_HBAR }] });
    }
    http402 = new x402HTTPClient(client);
    paid = wrapFetchWithPayment(fetch, client);
  }
  return { paid: paid!, http: http402! };
}

/** Permit2 pulls the agent's mUSD only with a signature per payment; the token needs one approval to Permit2 first. */
const erc20 = parseAbi(["function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);
async function ensurePermit2Allowance(account: ReturnType<typeof privateKeyToAccount>, pub: ReturnType<typeof createPublicClient>) {
  const allowance = await pub.readContract({ address: SEPOLIA_MUSD, abi: erc20, functionName: "allowance", args: [account.address, PERMIT2_ADDRESS] });
  if (allowance > 10n ** 12n) return;
  const wallet = createWalletClient({ account, chain: sepolia, transport: sepoliaRpc() });
  const hash = await wallet.writeContract({ address: SEPOLIA_MUSD, abi: erc20, functionName: "approve", args: [PERMIT2_ADDRESS, maxUint256] });
  await pub.waitForTransactionReceipt({ hash });
  console.log(`Approved Permit2 to move the agent's mUSD for x402: https://sepolia.etherscan.io/tx/${hash}`);
}

/** x402 is on when the team's URL and the agent's key are set (on Hedera, also its account); otherwise seats run in process. */
export const teamUrl = () =>
  process.env.MONETA_TEAM_URL && process.env.AGENT_PRIVATE_KEY && (onSepolia() || process.env.AGENT_ACCOUNT_ID) ? process.env.MONETA_TEAM_URL.replace(/\/$/, "") : null;

/** What the agent's network charges for one opinion and where it lands. */
export const x402Label = () => (onSepolia() ? "mUSD on Ethereum Sepolia, Moneta facilitator" : "HBAR on Hedera testnet, Blocky402");

export async function buyOpinion<T>(seat: Seat, tier: Tier, body: unknown): Promise<{ data: T; purchase: Purchase | null }> {
  const base = teamUrl();
  if (!base) throw new Error("x402 team is not configured");
  const { paid, http } = await payer();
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
      const acct = teamAccounts()[seat];
      if (onSepolia()) {
        const atomic = (settle as { amount?: string }).amount ?? seatPriceMusd(seat, tier).toString();
        const amount = Number(atomic) / MUSD_UNITS;
        purchase = { seat, network: SEPOLIA_X402, unit: "mUSD", amount, atomic, payTo: acct?.evm ?? "", usd: amount, tx: settle.transaction, url: `https://sepolia.etherscan.io/tx/${settle.transaction}` };
      } else {
        const atomic = (await seatPriceTinybars(seat, tier)).toString();
        purchase = { seat, network: X402_NETWORK, unit: "HBAR", amount: Number(atomic) / TINYBARS, atomic, payTo: acct?.accountId ?? "", usd: await tinybarsToUsd(atomic), tx: settle.transaction, url: hashscanTxId(settle.transaction) };
      }
    }
  } catch {
    // No settlement header: the seat answered without charging (it should not happen; the receipt shows it).
  }
  return { data, purchase };
}

// ---------------------------------------------------------------- Moneta's facilitator on Sepolia

/**
 * Verifies and settles Sepolia seat payments in process. It submits the agent's Permit2 signature to the
 * x402ExactPermit2Proxy and pays the gas; the signature fixes token, amount and recipient. Null when no key is set.
 */
export function sepoliaFacilitator(): FacilitatorClient | null {
  const key = process.env.FACILITATOR_PRIVATE_KEY as `0x${string}` | undefined;
  if (!key || !SEPOLIA_MUSD) return null;
  // nonceManager: the six advisors settle in parallel from one account.
  const account = privateKeyToAccount(key, { nonceManager });
  const client = createWalletClient({ account, chain: sepolia, transport: sepoliaRpc() }).extend(publicActions);
  const signer = toFacilitatorEvmSigner(Object.assign(client, { address: account.address }) as unknown as Parameters<typeof toFacilitatorEvmSigner>[0]);
  const facilitator = new x402Facilitator().register(SEPOLIA_X402, new ExactEvmFacilitator(signer));
  return {
    verify: (payload, requirements) => facilitator.verify(payload, requirements),
    settle: (payload, requirements) => facilitator.settle(payload, requirements),
    getSupported: async () => facilitator.getSupported() as Awaited<ReturnType<FacilitatorClient["getSupported"]>>,
  };
}
