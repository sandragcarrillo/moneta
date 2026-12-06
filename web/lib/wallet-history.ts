// What a wallet's public history says about its owner, read on Ethereum mainnet (Blockscout) and Hedera mainnet
// (the Hedera mirror node) at the same time. Both APIs are free, CORS open and need no key. The same 0x address is
// the wallet on both networks, so one connection covers both. Used once, at the start of the create flow, to suggest
// an answer to the experience question. Nothing is signed and nothing leaves the browser except the address.

const ETH = "https://eth.blockscout.com";
const HEDERA = "https://mainnet-public.mirrornode.hedera.com";
export type Experience = "none" | "some" | "a_lot";

/** One network's view of the wallet. */
export interface ChainHistory {
  network: "Ethereum" | "Hedera";
  coin: "ETH" | "HBAR";
  firstTxAt: Date | null;
  transactions: number;
  /** True when there are more transactions than were counted (Hedera counts its latest 100). */
  more: boolean;
  balance: number;
  hasTokens: boolean;
  /** Apps seen in the wallet's recent transactions, by readable name. */
  defi: string[];
}

export interface WalletHistory {
  address: string;
  ens: string | null;
  /** Networks where the wallet has any activity, Ethereum first. */
  chains: ChainHistory[];
  firstTxAt: Date | null;
  transactions: number;
  defi: string[];
  experience: Experience;
  /** One plain sentence on why that experience level was suggested. */
  why: string;
}

async function get<T>(url: string): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Contract names Blockscout shows for the apps people trade and lend with, mapped to the name an owner knows. */
const APPS: [RegExp, string][] = [
  [/uniswap|universalrouter|swaprouter|positionmanager/i, "Uniswap"],
  [/aave/i, "Aave"],
  [/1inch|aggregationrouter/i, "1inch"],
  [/curve/i, "Curve"],
  [/lido|steth/i, "Lido"],
  [/balancer/i, "Balancer"],
  [/cow|gpv2settlement/i, "CoW Swap"],
  [/compound|comet/i, "Compound"],
  [/morpho/i, "Morpho"],
  [/0x|exchangeproxy/i, "0x"],
];
const DEFI_METHOD = /swap|exactinput|exactoutput|addliquidity|removeliquidity|supply|borrow|repay/i;

function appOf(name: string | null | undefined, method: string | null | undefined): string | null {
  if (name) for (const [re, label] of APPS) if (re.test(name)) return label;
  if (method && DEFI_METHOD.test(method)) return "a DeFi app";
  return null;
}

function suggest(transactions: number, defi: string[], firstTxAt: Date | null): { experience: Experience; why: string } {
  const years = firstTxAt ? (Date.now() - firstTxAt.getTime()) / (365.25 * 86_400_000) : 0;
  if (transactions === 0) return { experience: "none", why: "This wallet has no history on Ethereum or Hedera yet." };
  if (defi.length && (transactions >= 50 || years >= 1))
    return { experience: "a_lot", why: `You have used ${defi.slice(0, 2).join(" and ")} and the wallet has a long history.` };
  if (defi.length || transactions >= 10)
    return { experience: "some", why: defi.length ? `You have used ${defi[0]}, with a short history so far.` : "The wallet is active, but we saw no trading or lending." };
  return { experience: "none", why: "Only a few transactions so far." };
}

interface AddressInfo {
  ens_domain_name: string | null;
  coin_balance: string | null;
  has_tokens: boolean;
}
interface Counters {
  transactions_count: string;
}
interface TxList {
  result: { timeStamp: string }[] | string;
}
interface Sent {
  items: { method: string | null; to: { name: string | null } | null }[];
}

async function readEthereum(address: string): Promise<(ChainHistory & { ens: string | null }) | null> {
  const [info, counters, first, sent] = await Promise.all([
    get<AddressInfo>(`${ETH}/api/v2/addresses/${address}`),
    get<Counters>(`${ETH}/api/v2/addresses/${address}/counters`),
    get<TxList>(`${ETH}/api?module=account&action=txlist&address=${address}&sort=asc&page=1&offset=1`),
    get<Sent>(`${ETH}/api/v2/addresses/${address}/transactions?filter=from`),
  ]);
  if (!info && !counters && !first) return null;

  const firstRow = first && Array.isArray(first.result) ? first.result[0] : undefined;
  const defi = [...new Set((sent?.items ?? []).map((t) => appOf(t.to?.name, t.method)).filter((x): x is string => !!x))];
  // Specific names first, the generic one only if nothing else was recognized.
  const named = defi.filter((d) => d !== "a DeFi app");
  return {
    network: "Ethereum",
    coin: "ETH",
    ens: info?.ens_domain_name ?? null,
    firstTxAt: firstRow ? new Date(Number(firstRow.timeStamp) * 1000) : null,
    transactions: Number(counters?.transactions_count ?? 0) || 0,
    more: false,
    balance: info?.coin_balance ? Number(BigInt(info.coin_balance) / 10n ** 14n) / 10_000 : 0,
    hasTokens: !!info?.has_tokens,
    defi: named.length ? named : defi,
  };
}

interface HederaAccount {
  account: string;
  created_timestamp: string | null;
  ethereum_nonce: number;
  balance: { balance: number; tokens: { balance: number }[] } | null;
  transactions: { name: string; entity_id: string | null; transaction_id: string }[];
  links: { next: string | null };
}

/** The account behind the address on Hedera mainnet. An address Hedera has never seen answers 404: no history. */
async function readHedera(address: string): Promise<ChainHistory | null> {
  const a = await get<HederaAccount>(`${HEDERA}/api/v1/accounts/${address}?limit=100&order=desc`);
  if (!a?.account) return null;
  const txs = a.transactions ?? [];
  // Transactions this account paid for that called a contract: on Hedera that is a swap, a loan, a mint.
  const own = txs.filter((t) => t.transaction_id.startsWith(`${a.account}-`));
  const calledApps = own.some((t) => (t.name === "CONTRACTCALL" || t.name === "ETHEREUMTRANSACTION") && t.entity_id);
  const created = a.created_timestamp ? new Date(Number(a.created_timestamp.split(".")[0]) * 1000) : null;
  return {
    network: "Hedera",
    coin: "HBAR",
    firstTxAt: created,
    // The EVM nonce is exact for what the wallet sent; the list only holds the latest 100 of everything.
    transactions: Math.max(a.ethereum_nonce ?? 0, txs.length),
    more: !!a.links?.next && txs.length >= 100 && (a.ethereum_nonce ?? 0) < 100,
    balance: Math.round((a.balance?.balance ?? 0) / 1e4) / 10_000,
    hasTokens: (a.balance?.tokens ?? []).some((t) => t.balance > 0),
    defi: calledApps ? ["apps on Hedera"] : [],
  };
}

export async function readWalletHistory(address: string): Promise<WalletHistory> {
  const [eth, hedera] = await Promise.all([readEthereum(address), readHedera(address)]);
  // Hedera answers 404 for an address it has never seen, so only Ethereum failing to answer is an error.
  if (!eth && !hedera) throw new Error("Neither network answered");

  const chains = [eth, hedera].filter((c): c is ChainHistory => !!c && c.transactions > 0);
  const firsts = chains.map((c) => c.firstTxAt).filter((d): d is Date => !!d);
  const firstTxAt = firsts.length ? new Date(Math.min(...firsts.map((d) => d.getTime()))) : null;
  const transactions = chains.reduce((n, c) => n + c.transactions, 0);
  const defi = [...new Set(chains.flatMap((c) => c.defi))];
  return {
    address,
    ens: eth?.ens ?? null,
    chains,
    firstTxAt,
    transactions,
    defi,
    ...suggest(transactions, defi, firstTxAt),
  };
}
