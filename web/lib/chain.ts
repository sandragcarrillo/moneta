import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { sepolia, hederaTestnet } from "wagmi/chains";
import { parseAbi } from "viem";
import type { Network } from "./api";

export const wagmiConfig = createConfig({
  chains: [sepolia, hederaTestnet],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com"),
    [hederaTestnet.id]: http("https://testnet.hashio.io/api"),
  },
  ssr: true,
});

export const CHAIN_ID: Record<Network, number> = { sepolia: sepolia.id, "hedera-testnet": hederaTestnet.id };

export const NETWORK_INFO: Record<Network, { label: string; asset: string; gas: string; faucet: string; explorerTx: (h: string) => string }> = {
  sepolia: {
    label: "Ethereum Sepolia",
    asset: "ETH",
    gas: "Sepolia ETH",
    faucet: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia",
    explorerTx: (h) => `https://sepolia.etherscan.io/tx/${h}`,
  },
  "hedera-testnet": {
    label: "Hedera testnet",
    asset: "HBAR",
    gas: "testnet HBAR",
    faucet: "https://portal.hedera.com/faucet",
    explorerTx: (h) => `https://hashscan.io/testnet/transaction/${h}`,
  },
};

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function transfer(address, uint256) returns (bool)",
  "function mint(address, uint256)",
]);

export const factoryAbi = parseAbi([
  "struct Limits { uint128 maxPerTrade; uint128 dailyCap; uint128 approvalAbove; }",
  "struct Terms { Limits usdLimits; Limits assetLimits; uint16 maxImpactBps; uint256 budgetCap; uint256 maxChargePerCycle; }",
  "function createVault(Terms terms, uint256 capital, uint256 budget, string label, string agentURI, string config) returns (address vault, uint256 agentId)",
  "event VaultCreated(address indexed owner, address indexed vault, uint256 indexed agentId, string label, uint256 capital, uint256 budget, string config)",
]);

export const vaultAbi = parseAbi([
  "function approveTrade(uint256 pendingId) returns (uint256 amountOut)",
  "function rejectTrade(uint256 pendingId)",
  "function allocateBudget(uint256 amount)",
  "function withdraw(address token, address to, uint256 amount)",
  "function budgetToken() view returns (address)",
]);
