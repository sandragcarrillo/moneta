# Moneta

An investor agent that works for you inside limits you set on-chain. It runs on Hedera, trades on a Uniswap v4 pool with a hook that prices swaps by conduct, and carries an ERC-8004 identity.

Built for ETHGlobal Agentic Markets (Dec 3 to 10, 2026).

## Status

M1 (contracts) is done and deployed on Hedera testnet. Next up: the advisor committee (M2), monthly advisor subscriptions plus ENS (M3), MCP and the web app (M4), and a post-quantum key for owner actions (M5).

## Uniswap v4 on Hedera

Uniswap v4 has no official deployment on Hedera, so we deployed v4-core ourselves and checked it end to end: the PoolManager deploys, a pool initializes, and liquidity and swaps work. Hedera's EVM supports the transient storage opcodes v4 needs (HIP-865). See `contracts/script/Spike.s.sol`.

## Contracts

| Contract | What it does |
|---|---|
| [`MonetaHook`](contracts/src/MonetaHook.sol) | Sets a dynamic LP fee per trader. Agents with an ERC-8004 identity get a discount, and so do agents with volume and agents that keep full-range liquidity committed. Also enforces a per-agent price-impact guardrail inside the pool |
| [`MonetaVault`](contracts/src/MonetaVault.sol) | Holds the owner's funds. The agent can only trade allowed pools, under a max per trade and a daily cap. Trades above a threshold wait for the owner's approval. The vault owns the agent's ERC-8004 identity |

### Fees in the mUSD/mHBAR pool

| Trader | LP fee |
|---|---|
| Anonymous | 0.30% |
| Agent with an ERC-8004 identity | 0.20% |
| + 1,000 mUSD of volume | 0.15% |
| + full-range liquidity committed for 10 min | 0.06% (floor) |

**Why discount agents?** LPs charge high fees to protect themselves from informed, toxic flow. An agent with a public identity, a declared strategy and an auditable record is predictable flow, so charging it less is rational. An agent that is also an LP in the same pool has skin in the game. The discount rewards commitment, not profitability: rewarding profit would favor the flow that hurts LPs.

**Anti-gaming rules**
- Only full-range positions count as commitment, because a far out-of-range sliver carries no risk.
- Liquidity counts only after a minimum age. Pulling it early starts a cooldown before the discount comes back.
- Volume discounts are always smaller than the fees the volume pays.

### Hook callbacks

The hook's address bits enable these five callbacks:

| Callback | Use |
|---|---|
| `beforeInitialize` | Requires a dynamic-fee pool with a config |
| `beforeSwap` | Computes the fee for the sender and records the price for the guardrail |
| `afterSwap` | Records the agent's volume and checks price impact (reverts above the limit) |
| `afterAddLiquidity` / `afterRemoveLiquidity` | Tracks committed liquidity and the cooldown |

## Hedera testnet deployment

Addresses are in [`contracts/deployments/hedera-testnet.json`](contracts/deployments/hedera-testnet.json).

| | Address |
|---|---|
| PoolManager (v4-core) | [`0x534e6C40D12df26E6944d6e0ca9970C983eD2210`](https://hashscan.io/testnet/contract/0x534e6C40D12df26E6944d6e0ca9970C983eD2210) |
| MonetaHook | [`0xAEf0a6910FfcB72426fB666eb8D8c76dd9f8e5c0`](https://hashscan.io/testnet/contract/0xAEf0a6910FfcB72426fB666eb8D8c76dd9f8e5c0) |
| MonetaVault | [`0xF88fa4543fc3108FFc018Ec4b05168259eA88B9F`](https://hashscan.io/testnet/contract/0xF88fa4543fc3108FFc018Ec4b05168259eA88B9F) |
| ERC-8004 IdentityRegistry (official) | [`0x8004A818BFB912233c491871b3d84c89A494BD9e`](https://hashscan.io/testnet/contract/0x8004A818BFB912233c491871b3d84c89A494BD9e). The vault is agent #255 |

### Demo transactions

| Case | Tx |
|---|---|
| Allowed: 50 mUSD swap, agent fee 0.20% | [`0x783f3f…0c44`](https://hashscan.io/testnet/transaction/0x783f3f86f159646aa41bc701381ac06b10adfa39f7871792e2defface0710c44) |
| Queued for the owner: 300 mUSD (above the 200 threshold) | [`0x8d4bfb…d84d`](https://hashscan.io/testnet/transaction/0x8d4bfb1cadfa2b5d70d03700ae1d986bcf86c591239b4fd0a3bd55bdc095d84d) |
| Rejected on-chain: 600 mUSD (above the 500 max per trade) | [`0xef884e…5872`](https://hashscan.io/testnet/transaction/0xef884ef820899fe02b3b0d4dacef61579a143ec620fde114947d4839ea2f5872) |

## Develop

```bash
cd contracts
forge test
```

Deploy to Hedera testnet (needs `PRIVATE_KEY` and `HEDERA_TESTNET_RPC` in `../.env`):

```bash
forge script script/Deploy.s.sol --rpc-url $HEDERA_TESTNET_RPC --broadcast --slow --skip-simulation --gas-estimate-multiplier 130
```
