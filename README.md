# Moneta

An investor agent that works for you inside limits you set on-chain. It runs on Hedera, trades on a Uniswap v4 pool with a hook that prices swaps by conduct, and carries an ERC-8004 identity.

Built for ETHGlobal Agentic Markets (Dec 3 to 10, 2026).

## Status

M1 (contracts) and M2 (the agent and its advisor committee) are done and running on Hedera testnet. Next up: monthly advisor subscriptions plus ENS (M3), MCP and the web app (M4), and a post-quantum key for owner actions (M5).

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

## Sepolia deployment

The same contracts on Ethereum Sepolia, against Uniswap's official v4 PoolManager. Here the volatile asset is ETH: a mUSD/mETH pool opened at Chainlink's ETH/USD price, and the agent reads Chainlink for the live price and its 7-day history. Addresses in [`contracts/deployments/sepolia.json`](contracts/deployments/sepolia.json).

| | Address |
|---|---|
| PoolManager (official Uniswap v4) | [`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`](https://sepolia.etherscan.io/address/0xE03A1074c86CFeDd5C142C4F04F1a1536e203543) |
| MonetaHook | [`0x01ebBb0f1E7a9F4aD8eE2970026b95FaBB64A5c0`](https://sepolia.etherscan.io/address/0x01ebBb0f1E7a9F4aD8eE2970026b95FaBB64A5c0) |
| MonetaVault | [`0x9C2aD3e4a1FAbfF582D18257B0D086e2465942F8`](https://sepolia.etherscan.io/address/0x9C2aD3e4a1FAbfF582D18257B0D086e2465942F8) |
| mUSD / mETH | [`0x6feC…86fc`](https://sepolia.etherscan.io/address/0x6feC881782EF0A266c8bF8e89FabA4AB465886fc) / [`0xF68E…2f75`](https://sepolia.etherscan.io/address/0xF68ED0e23de3271E9e175a39a1E2749803132f75) |
| ERC-8004 IdentityRegistry (official) | [`0x8004A818BFB912233c491871b3d84c89A494BD9e`](https://sepolia.etherscan.io/address/0x8004A818BFB912233c491871b3d84c89A494BD9e). The vault is agent #11625 |
| Sample cycle | Steady and Trend both proposed a 130 USD ETH buy (16.7% in ETH, band floor 25%), under the pool's 135 USD impact limit. The Director bought, Risk approved. [tx](https://sepolia.etherscan.io/tx/0xaac883e01316599028875f22da34a6e7809044cc058e65e934d50bbc617fd6df) |

The agent uses the same key on both networks. Deploy with `--skip-simulation`: contract creation on Sepolia costs several times what Foundry's local simulation estimates.

Why test tokens instead of Sepolia's faucet USDC and WETH: the hook only attaches to a pool when the pool is created, so Moneta needs its own pool, and a pool needs depth (50,000 USD per side here) for trades to stay under the impact limit. Faucets hand out small amounts; test tokens can be minted at any size, and the price is real. The contracts take any ERC-20 pair, so production uses USDC and WETH.

## The agent

`agent/` is the runtime (TypeScript, viem, Hedera SDK, Claude). One cycle:

1. **Profile, by code.** The owner answers five questions. [`profile.ts`](agent/src/profile.ts) scores them into conservative, moderate or aggressive, each with allocation bands (share in HBAR, share in the pool), trade limits and a max price impact. [`apply-profile.ts`](agent/src/apply-profile.ts) writes the limits to the vault. No model touches this step.
2. **Snapshot.** Balances, pool price read from PoolManager storage, live HBAR/USD and its 7-day history from Hedera's mirror node, the hook's fee quote, how much the pool can absorb under the impact limit, profit against the starting value.
3. **Committee, on Claude.** The advisors the profile hires (Steady, Trend, Opportunities) each give an opinion in parallel. The Director weighs them and decides one move: buy HBAR, sell HBAR, move profit into the pool, or hold. Risk approves or vetoes. All structured output.
4. **Guard, by code.** [`guard.ts`](agent/src/guard.ts) clamps the order to the bands, the daily cap and the pool's impact limit, and blocks trading while the pool price is more than 3% away from the market.
5. **Execute.** The agent's own key calls the vault. The vault enforces its on-chain limits and the hook enforces the impact guardrail.
6. **Log.** Every cycle (opinions, decision, veto, outcome, tx) goes to an HCS topic only the agent's key can write to.

Profit has one destination: the pool. Gains are measured against the starting value and moved in as full-range liquidity, which earns fees and, after it ages, lowers the agent's swap fee.

| | |
|---|---|
| Agent account | [`0.0.11731354`](https://hashscan.io/testnet/account/0.0.11731354) (EVM `0x99becd643fcbc475f84dd43db6f1b856fb3fed17`), the only address the vault takes orders from |
| Decision log (HCS) | [`0.0.11731355`](https://hashscan.io/testnet/topic/0.0.11731355) |
| Sample cycle | Steady proposed buying 100 USD of HBAR (18.1% in HBAR, band floor 25%). Trend said hold (down 12% in a week, pool 1.6% above market). The Director bought 100 USD as a small step, Risk approved. [tx](https://hashscan.io/testnet/transaction/0x259aa676383682a4fb84a4e5cbc786793f8bc8c7a5c02cfab3c27ff669db12e6), log message #3 |
| Hook guardrail in action | An earlier 150 USD buy moved the price 0.67% against the profile's 0.60% max, and MonetaHook reverted it with `PriceImpactTooHigh(67, 60)`. The agent now sizes trades to the pool's depth. |

```bash
cd agent && npm install
npm run profile -- profiles/moderate.json   # owner: score answers, write limits to the vault
npm run setup                                # owner, once: agent account, setAgent, HCS topic
npm run align                                # keeper: move the demo pool to the live HBAR/USD rate
npm run cycle                                # one investment cycle
MONETA_NETWORK=sepolia npm run cycle         # same, on Sepolia (mUSD/mETH)
```

## Develop

```bash
cd contracts
forge test
```

Deploy to Hedera testnet (needs `PRIVATE_KEY` and `HEDERA_TESTNET_RPC` in `../.env`):

```bash
forge script script/Deploy.s.sol --rpc-url $HEDERA_TESTNET_RPC --broadcast --slow --skip-simulation --gas-estimate-multiplier 130
```
