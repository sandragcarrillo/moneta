# Moneta

An investor agent that works for you inside limits you set on-chain. It runs on Hedera, trades on a Uniswap v4 pool with a hook that prices swaps by conduct, and carries an ERC-8004 identity.

Built for ETHGlobal Agentic Markets (Dec 3 to 6, 2026).

**Live:** [moneta-six-teal.vercel.app](https://moneta-six-teal.vercel.app) (web app) · [API and MCP server](https://moneta-api-production-e22249a2.up.railway.app/api/agents). Six agents run on their own every 15 minutes, on Hedera testnet and Ethereum Sepolia.

## Status

Running on Hedera testnet and Sepolia:

- Contracts: vault, factory, the hook, and a post-quantum owner guard.
- The agent and its committee: six advisors, a Director and Risk, each a paid x402 service.
- Usage billing from an operating budget, capped per cycle and per day on-chain.
- Advisor reputation on ERC-8004: every opinion is marked against the market and weak advisors get fired.
- ENS names for every agent and advisor.
- Anyone can create an agent from the web app, the API or any MCP client.

## Uniswap v4 on Hedera

Uniswap v4 has no official deployment on Hedera, so we deployed v4-core ourselves and checked it end to end: the PoolManager deploys, a pool initializes, and liquidity and swaps work. Hedera's EVM supports the transient storage opcodes v4 needs (HIP-865). See `contracts/script/Spike.s.sol`.

## Contracts

| Contract | What it does |
|---|---|
| [`MonetaHook`](contracts/src/MonetaHook.sol) | Sets a dynamic LP fee per trader. Agents with an ERC-8004 identity get a discount, and so do agents with volume and agents that keep full-range liquidity committed. Also enforces a per-agent price-impact guardrail inside the pool. Any pool can use it: whoever configures a pool first becomes its admin |
| [`MonetaVault`](contracts/src/MonetaVault.sol) | Holds the owner's funds. The agent can only trade allowed pools, under a max per trade and a daily cap. Trades above a threshold wait for the owner's approval. The vault owns the agent's ERC-8004 identity. It also keeps an operating budget, a separate box inside the USD balance that only pays for the agent's cycles, with a cap per cycle and per day (see Billing) |
| [`MonetaFactory`](contracts/src/MonetaFactory.sol) | Creates a ready vault for any owner in one transaction (see Anyone can create an agent) |
| [`MonetaGuard`](contracts/src/MonetaGuard.sol) | Optional post-quantum owner: withdrawals and ownership changes need the wallet and a Falcon-512 signature (see Post-quantum owner) |

### Fees in the mUSD/mHBAR pool

| Trader | LP fee |
|---|---|
| Any trader (the usual fee for a volatile pair) | 0.30% |
| Agent with an ERC-8004 identity | 0.20% |
| + 1,000 mUSD of volume | 0.15% |
| + full-range liquidity committed for 10 min | 0.06% (floor) |

**Why discount agents?** LPs charge high fees to protect themselves from informed, toxic flow. An agent with a public identity, a declared strategy and an auditable record is predictable flow, so charging it less is rational. An agent that is also an LP in the same pool has skin in the game. The discount rewards commitment, not profitability: rewarding profit would favor the flow that hurts LPs.

**Anti-gaming rules**
- Only full-range positions count as commitment, because a far out-of-range sliver carries no risk.
- Liquidity counts only after a minimum age. Pulling it early starts a cooldown before the discount comes back.
- Volume only lowers the fee by 0.05 points, and the fee never drops under the pool's floor, so no agent trades for free.
- The volume threshold is set per pool. Moneta's testnet pools use 1,000 USD so the demo agents reach it in days; volume counts from the agent's first trade and does not expire, so a production pool would set a much higher threshold.

### Hook callbacks

The hook's address bits enable these five callbacks:

| Callback | Use |
|---|---|
| `beforeInitialize` | Requires a dynamic-fee pool with a config |
| `beforeSwap` | Computes the fee for the sender and records the price for the guardrail |
| `afterSwap` | Records the agent's volume and checks price impact (reverts above the limit) |
| `afterAddLiquidity` / `afterRemoveLiquidity` | Tracks committed liquidity and the cooldown |

### Where Moneta touches Uniswap v4

| What | Where |
|---|---|
| Hook permissions (five callbacks) | [`MonetaHook.sol#L94`](contracts/src/MonetaHook.sol#L94) |
| Per-pool config and pool admin | [`MonetaHook.sol#L117`](contracts/src/MonetaHook.sol#L117), [`#L137`](contracts/src/MonetaHook.sol#L137) |
| Requires a dynamic-fee pool | [`MonetaHook.sol#L182`](contracts/src/MonetaHook.sol#L182) |
| Per-trader fee returned with `OVERRIDE_FEE_FLAG` | [`MonetaHook.sol#L188-L203`](contracts/src/MonetaHook.sol#L188-L203) |
| Volume and price-impact guardrail | [`MonetaHook.sol#L206`](contracts/src/MonetaHook.sol#L206) |
| Committed liquidity and cooldown | [`MonetaHook.sol#L236`](contracts/src/MonetaHook.sol#L236), [`#L254`](contracts/src/MonetaHook.sol#L254) |
| Fee formula | [`MonetaHook.sol#L283`](contracts/src/MonetaHook.sol#L283) |
| The vault unlocks PoolManager itself, so the hook sees the vault as `sender` | [`MonetaVault.sol#L251`](contracts/src/MonetaVault.sol#L251), [`#L335`](contracts/src/MonetaVault.sol#L335), [`#L372`](contracts/src/MonetaVault.sol#L372) |
| Liquidity in and out of the pool | [`MonetaVault.sol#L301`](contracts/src/MonetaVault.sol#L301) |
| `slot0` read through `extsload` (no StateView on Hedera) | [`agent/src/chain.ts`](agent/src/chain.ts) |

Our notes for the Uniswap team are in [`FEEDBACK.md`](FEEDBACK.md).

### The hook is open to any pool

The second hook on Sepolia has no owner. Whoever calls `setPoolConfig` first for a pool becomes that pool's admin, and only that admin can change it later (`setPoolAdmin` hands it over). The config has hard bounds: base fee up to 10%, impact limit up to 100%, liquidity age up to 30 days.

To prove it, a wallet that has nothing to do with Moneta ([`0x421b…994C`](https://sepolia.etherscan.io/address/0x421bb22b96F9aC724dBf2c1010fb4a913d6c994C)) created its own token (tpBTC), opened an mUSD/tpBTC pool on the hook with its own rules (0.50% base fee, 0.25% off for agents with an identity, a 0.10% floor, a 2% impact cap) and added about 20,000 USD per side. Moneta's deployer then tried to change that pool's config and the hook reverted with `NotPoolAdmin`.

| | Address |
|---|---|
| Open MonetaHook (v2) | [`0xe97C…a5c0`](https://sepolia.etherscan.io/address/0xe97CaEcB353834b6BacB7895ff14859347baA5c0) |
| Third-party pool | id `0x1425…a33b`, admin `0x421b…994C`. Details in [`sepolia-open-hook.json`](contracts/deployments/sepolia-open-hook.json) |

Moneta's own pools and vaults stay on the first hook.

## Hedera testnet deployment

Addresses are in [`contracts/deployments/hedera-testnet.json`](contracts/deployments/hedera-testnet.json).

| | Address |
|---|---|
| PoolManager (v4-core) | [`0x534e6C40D12df26E6944d6e0ca9970C983eD2210`](https://hashscan.io/testnet/contract/0x534e6C40D12df26E6944d6e0ca9970C983eD2210) |
| MonetaHook | [`0xAEf0a6910FfcB72426fB666eb8D8c76dd9f8e5c0`](https://hashscan.io/testnet/contract/0xAEf0a6910FfcB72426fB666eb8D8c76dd9f8e5c0) |
| MonetaVault (v2, with the operating budget) | [`0x180dDef58C9C53597b44de15cffDB21Fa7108f59`](https://hashscan.io/testnet/contract/0x180dDef58C9C53597b44de15cffDB21Fa7108f59) |
| ERC-8004 IdentityRegistry (official) | [`0x8004A818BFB912233c491871b3d84c89A494BD9e`](https://hashscan.io/testnet/contract/0x8004A818BFB912233c491871b3d84c89A494BD9e). The vault is agent #266 |
| Moneta treasury (receives cycle payments) | [`0xAaab63D36a92410A934F44D2B3f3d5e27eF339bc`](https://hashscan.io/testnet/account/0xAaab63D36a92410A934F44D2B3f3d5e27eF339bc) |

The demo transactions below ran on the first vault ([`0xF88f…8B9F`](https://hashscan.io/testnet/contract/0xF88fa4543fc3108FFc018Ec4b05168259eA88B9F), agent #255), before the operating budget existed.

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
| MonetaVault (v2) | [`0x9c79CD7325D1a3b268Bc391bad9A4a3C06023C54`](https://sepolia.etherscan.io/address/0x9c79CD7325D1a3b268Bc391bad9A4a3C06023C54) |
| mUSD / mETH | [`0x6feC…86fc`](https://sepolia.etherscan.io/address/0x6feC881782EF0A266c8bF8e89FabA4AB465886fc) / [`0xF68E…2f75`](https://sepolia.etherscan.io/address/0xF68ED0e23de3271E9e175a39a1E2749803132f75) |
| ERC-8004 IdentityRegistry (official) | [`0x8004A818BFB912233c491871b3d84c89A494BD9e`](https://sepolia.etherscan.io/address/0x8004A818BFB912233c491871b3d84c89A494BD9e). The vault is agent #11627 |
| Sample cycle | ETH at 16.6% of the portfolio (band floor 25%), down 8% in three days. Steady proposed a 120 USD buy, Trend and News said hold. The Director bought 100 USD as a small rebalance step, Risk approved. [swap](https://sepolia.etherscan.io/tx/0xc1dd6fcc89c80ff43305c49ff883dc212d8043c4d9d37d3f2d8e0e58c1aac66d), then the agent paid 0.048 USD for the cycle from the operating budget: [payment](https://sepolia.etherscan.io/tx/0xecf807448365e123e920e259510b56bb741295e36bbb94ad698cf0af965aa799) |

The agent uses the same key on both networks. Deploy with `--skip-simulation`: contract creation on Sepolia costs several times what Foundry's local simulation estimates.

Why test tokens instead of Sepolia's faucet USDC and WETH: the hook only attaches to a pool when the pool is created, so Moneta needs its own pool, and a pool needs depth (50,000 USD per side here) for trades to stay under the impact limit. Faucets hand out small amounts; test tokens can be minted at any size, and the price is real. The contracts take any ERC-20 pair, so production uses USDC and WETH.

## The agent

`agent/` is the runtime (TypeScript, viem, Hedera SDK, Claude). It runs on either network: `MONETA_NETWORK=hedera-testnet` (default, HBAR) or `sepolia` (ETH).

### One cycle

1. **Profile, by code.** The owner answers five questions. [`profile.ts`](agent/src/profile.ts) scores them into conservative, moderate or aggressive, each with allocation bands (share in the asset, share in the pool), trade limits, a max price impact and a suggested team. [`apply-profile.ts`](agent/src/apply-profile.ts) writes the limits to the vault. No model touches this step.
2. **Snapshot.** Balances, pool price read from PoolManager storage, the live price and its 7-day history (Hedera mirror node or Chainlink), the hook's fee quote, how much the pool can absorb under the impact limit, profit against the starting value, the operating budget.
3. **Committee, on Claude.** The advisors the owner hired each give an opinion in parallel. The Director weighs them and decides one move: buy, sell, move profit into the pool, or hold. Risk approves or vetoes. All structured output.
4. **Guard, by code.** [`guard.ts`](agent/src/guard.ts) clamps the order to the bands, the daily cap and the pool's impact limit, and blocks trading while the pool price is more than 3% away from the market.
5. **Execute.** The agent's own key calls the vault. The vault enforces its on-chain limits and the hook enforces the impact guardrail.
6. **Pay.** The agent pays Moneta for the models it used, from the operating budget (see Billing).
7. **Log.** Every cycle (opinions, decision, veto, outcome, receipt, payment) goes to an HCS topic only the agent's key can write to, and a summary goes to the agent's ENS name (see ENS).

### The six advisors

Each advisor gets its own data, not the same snapshot in a different hat.

| Advisor | Looks at | Source |
|---|---|---|
| Steady | The owner's bands, a USD buffer, whether fees and price impact eat the expected gain | Vault balances, profile, pool depth |
| Trend | Price momentum at 1h, 6h, 24h, 3d and 7d | Mirror node or Chainlink history |
| Opportunities | The pool drifting from the market, sharp drops inside longer uptrends, profit ready to sweep. Sizes small | PoolManager storage, live price and history |
| Yield | What the pool pays, fees earned by our position, how far the agent is from each hook discount | Hook stats and config, fee growth from PoolManager storage |
| Flows | Activity on the asset's main network: transactions per block and staking (Hedera), base fee and block fullness (Ethereum) | Hedera mainnet mirror node, Ethereum mainnet `eth_feeHistory` |
| News | Listings, outages, regulation, unlocks in the last 72 hours | Claude web search, cached for 12 hours |

Suggested teams: conservative hires Steady and Yield, moderate adds Trend and News, aggressive hires all six. The owner can change it.

### Billing: pay for what the models use

The owner deposits once. The vault splits the deposit into two boxes: capital the agent invests, and an operating budget that only pays for cycles. The agent cannot trade the budget: the vault checks after every swap and liquidity move that the USD balance still covers it.

- After each cycle the agent calls `payCycle(amount, receiptHash)`: model cost at list price plus a 30% margin goes to Moneta's treasury, and the hash commits to the itemized receipt (tokens per seat, model, searches).
- The owner caps what one cycle may cost (`maxChargePerCycle`) and how large the budget may grow (`budgetCap`). Anything above the per-cycle cap is absorbed by Moneta.
- When the budget runs low (under 20% of its cap), realized profit tops it up to half the cap with `refillBudget`, so the agent can pay for itself. The rest of the profit goes to the pool.
- With no budget left, the agent stops calling models. The owner can release unused budget back to capital and withdraw it at any time.
- The vault also caps what the agent can charge in one day (`maxChargePerDay`). Vaults from the current Sepolia factory set it to four cycles' worth, so even a stolen agent key can only drain a few cycles a day from the budget, never the capital.

### Every advisor is a paid service (x402)

Each seat (the six advisors, the Director and Risk) is an HTTP endpoint that sells one opinion per call over x402. The agent buys every opinion it uses from its own account, on its own network, and the vault's operating budget reimburses it after the cycle:

- Hedera agents pay in HBAR through the Blocky402 facilitator.
- Sepolia agents pay in mUSD with a Permit2 signature. Moneta runs its own facilitator there; it only pays gas, since the signed permit fixes the token, the amount and the recipient.

Code: [`agent/src/x402.ts`](agent/src/x402.ts).

### Reputation: advisors are marked, and weak ones get fired

Six hours after each opinion, code marks it against what the market did. A buy scores by how much the price rose, a sell by how much it fell (5% the right way is 100, the wrong way 0), a hold is a neutral 50 because it bets on nothing. Each mark is ERC-8004 feedback on Sepolia, from the investor agent to the advisor's own identity (tag `markout-6h`).

The dashboard shows each seat's **edge**: its average minus 50. Zero means it did as well as doing nothing, a negative edge means its calls lost money. The Director sees every seat's record and weighs opinions by it.

An advisor whose last 8 opinions average under 40 (an edge under −10) is fired. Moneta writes a post-mortem, the seat starts a new version with a fresh ERC-8004 identity and the lessons in its prompt, the old identity is marked inactive, and the seat's ENS name points to the new one. On Dec 5 two seats were fired this way: Steady ([tx](https://sepolia.etherscan.io/tx/0x11ca3383e072c60972073d0039a716a6f8b440ff1b4c911b34f730a64e8a7d5f)) and Flows ([tx](https://sepolia.etherscan.io/tx/0x7f9fdd29b616e491e24b6b393445bb67fb510d019e99733467a299fb490b0d43)).

Code: [`agent/src/reputation.ts`](agent/src/reputation.ts).

| Tier | Advisors | Director and Risk | News |
|---|---|---|---|
| Standard | Haiku 5.5 | Opus 5.5 | Sonnet 5.5 with web search |
| Pro | Sonnet 5.5 | Opus 5.5 | Sonnet 5.5 with web search |

Measured on testnet: a standard cycle with four advisors costs about 0.033 to 0.037 USD in models and charges 0.043 to 0.048 USD. Most of it is the Director and Risk on Opus; each Haiku advisor costs about 0.0004 USD.

### Pace: the committee wakes only when something changed

Reads are free, models are not. Every 15 minutes the agent reads the chain and the market. The committee runs only when a trigger fires:

| Pace | Price move | Asset outside its band for | Heartbeat |
|---|---|---|---|
| Calm | 3% | 24 h | every 2 days |
| Normal | 1.5% | 6 h | daily |
| Active | 0.75% | 2 h | every 6 hours |

Profit worth moving (0.5% of the portfolio) also wakes it, at the band's pace. Before the deposit, `npm run estimate` replays the chosen pace over the last 7 days of real prices and prices it with measured receipts:

| Team (network) | Tier | Pace | Cycles a month | Estimated month |
|---|---|---|---|---|
| Steady, Trend, Yield, News (Hedera) | Standard | Normal | ~90 | 7.49 USD |
| All six (Sepolia) | Standard | Calm | ~52 | 5.67 USD |
| All six (Hedera) | Pro | Active | ~257 | 21.07 USD |

### On-chain

| | |
|---|---|
| Agent account | [`0.0.11731354`](https://hashscan.io/testnet/account/0.0.11731354) (EVM `0x99becd643fcbc475f84dd43db6f1b856fb3fed17`), the only address the vault takes orders from. Same key on Sepolia |
| Decision log (HCS) | [`0.0.11731355`](https://hashscan.io/testnet/topic/0.0.11731355) |
| Sample cycle (Hedera) | HBAR at 18% (band floor 25%), down 7% in a day. Steady proposed 115 USD, Trend and News said hold. The Director bought 100 USD as a small step, Risk approved. [swap](https://hashscan.io/testnet/transaction/0xe66f0c8bae153b69c94fe222decf3837f1e68044e6e6860af75a00ca4f9dd20d), [payment of 0.043 USD](https://hashscan.io/testnet/transaction/0x2c82c3e46ccbe95f9da63ea36abf1b39f796239822b53bb1f896815fb673a275), log message #8 |
| Hook guardrail in action | An earlier 150 USD buy moved the price 0.67% against the profile's 0.60% max, and MonetaHook reverted it with `PriceImpactTooHigh(67, 60)`. The agent now sizes trades to the pool's depth. |

### Run it

```bash
cd agent && npm install
npm run profile -- profiles/moderate.json   # owner: score answers, write limits to the vault
npm run setup                                # owner, once: agent account, setAgent, HCS topic
npm run estimate -- --team all --tier standard --pace normal   # monthly cost before depositing
npm run agent                                # the loop: keeper, triggers, cycles
npm run agent -- --once                      # one tick
npm run cycle                                # force one cycle now
MONETA_NETWORK=sepolia npm run agent         # same, on Sepolia (mUSD/mETH)
```

`MONETA_TEAM` (`all` or a comma list) and `MONETA_TIER` override the hired team for one run. On testnet the loop also runs a keeper that moves the demo pool back to the market price when it drifts more than 1%; on mainnet, arbitrage does that.

## Anyone can create an agent

[`MonetaFactory`](contracts/src/MonetaFactory.sol) builds a ready vault in one transaction from the owner's wallet: it takes the capital, the operating budget and a 1 USD creation fee, sets the limits from the owner's profile, allows the Moneta pool, registers the vault's ERC-8004 identity and hands ownership to the caller. Its `VaultCreated` event carries the owner's answers, team, tier and pace, so the server needs nothing else to run the agent.

| Network | MonetaFactory |
|---|---|
| Hedera testnet | [`0xFf96064A0AE6FDEB03756324E4aD3D59C75F10E7`](https://hashscan.io/testnet/contract/0xFf96064A0AE6FDEB03756324E4aD3D59C75F10E7) |
| Ethereum Sepolia | [`0x6E0D9C4281da7eFD78e0d92AcC97fA2D2e4B3708`](https://sepolia.etherscan.io/address/0x6E0D9C4281da7eFD78e0d92AcC97fA2D2e4B3708). Each vault it creates also caps what the agent may charge in a day at four cycles' worth |

Earlier factories are listed under `previousFactories` in the deployment files. The server still runs the vaults they created.

The flow:

1. **Web app** (`web/`, Next.js): the owner connects a wallet first. Moneta reads its public history on Blockscout (age, transactions, tokens held, DeFi contracts used) and suggests an answer to the experience question; the owner can change it. Then five questions, the team, tier and pace with a live monthly estimate, the network, the name and the deposit. The owner mints test mUSD, approves the factory and calls `createVault` from their own wallet.
2. **Server** (`agent/src/server.ts`): scans `VaultCreated` on both networks, writes the agent's profile and team, and gives it `<label>.moneta.eth` (owned by the owner, on its own resolver, with the runner allowed to write only the last-cycle record). Every 15 minutes it runs one tick per agent. Everything that writes to chain goes through one queue, released between agents.
3. **Dashboard** (`/agents/<name>`): the live vault, the operating budget, the limits, every committee decision with each advisor's opinion and the proofs, and the owner's actions (approve or reject waiting trades, move capital into the budget, add or withdraw dollars).

### API and MCP

The server answers at `/api` for the web app and at `/mcp` (Streamable HTTP, stateless) for any MCP client:

| MCP tool | What it does |
|---|---|
| `list_agents` | Every agent with its live vault, profile, team and last decision, filtered by owner or network |
| `get_agent` | One agent by ENS name, label or vault, with its recent cycles |
| `last_decision` | The latest committee decision with every opinion, the cost and the transactions |
| `profile_from_answers` | The five answers turned into a profile and limits |
| `estimate_cost` | Monthly cost for a team, tier and pace, replayed on last week's prices |
| `check_name` | Whether `<label>.moneta.eth` is free |
| `prepare_agent` | The exact `createVault` call for the owner to send from their wallet |
| `sync_agents` | Picks up new vaults and names them |

```bash
claude mcp add --transport http moneta https://<server>/mcp
```

### Run the server and the web app

```bash
cd agent && npm run server          # runner + API + MCP on :8790 (MONETA_RUNNER=off to serve only)
cd web && npm install && npm run dev   # NEXT_PUBLIC_MONETA_API=http://localhost:8790
npm run create -- --net sepolia --label alice --answers profiles/moderate.json --capital 1000 --budget 10   # create from the CLI
npm run sync                        # scan the factories and name new agents
```

The Docker image (`Dockerfile`, Node plus Foundry for the testnet keeper) keeps its state in `MONETA_STATE` (a volume). On first boot it copies `agent/seed` into it: the first agent's profile and history, the fleet and the ENS resolvers. `npm run seed` refreshes the seed from local state.

Production runs this image on Railway (runner, API and MCP) and the web app on Vercel. Only one runner may write with the agent key at a time, or the transaction nonces collide.

## Post-quantum owner

[`MonetaGuard`](contracts/src/MonetaGuard.sol) can own a vault in place of the owner's wallet. The owner enrolls a Falcon-512 public key and hands the vault to the guard. Daily actions (approve or reject a waiting trade, move money between capital and budget) still need only the wallet. Anything that moves funds out or changes who controls the vault needs the wallet and a Falcon signature, verified on-chain by ZKNOX's ETHFALCON. If the wallet key is ever broken, the Falcon key alone can move the vault to a new wallet. Falcon keys and signatures are built in [`agent/src/pq.ts`](agent/src/pq.ts), in the shape ETHFALCON reads.

| | Address (Sepolia) |
|---|---|
| MonetaGuard | [`0x98Fc…f007`](https://sepolia.etherscan.io/address/0x98Fc7D40950F95887aA20851991442940fC0f007) |
| Falcon-512 verifier (ZKNOX) | [`0x9356…8330`](https://sepolia.etherscan.io/address/0x93567B08aE253d039F907624b50C499B8da18330) |

Experimental: the Falcon verifier is not audited.

## ENS: every agent has a name

Moneta's agents live under one ENSv2 namespace on Sepolia. The investor agent is `san.moneta.eth`; the advisor team is `advisors.moneta.eth`. Names resolve through ENS's Universal Resolver, so any ENS client finds them, and the official app shows them: [san.moneta.eth](https://sepolia.app.ens.domains/san.moneta.eth).

```
moneta.eth                     Moneta: the treasury that receives cycle payments
├── advisors.moneta.eth        the shared advisor team
│   ├── steady · trend · opportunities · yield · news · flows
│   └── director · risk        (each <seat>.advisors.moneta.eth)
└── san.moneta.eth             an investor agent, on a resolver of its own
```

What `san.moneta.eth` publishes, built from the live deployments and the owner's saved profile and team:

| Record | Standard | Content |
|---|---|---|
| Address, ENSIP-11 chain addresses | ENSIP-9, ENSIP-11 | The vault on Sepolia and on Hedera testnet. Paying the name pays the vault |
| `agent-registration[<registry>][<id>]` | [ENSIP-25](https://docs.ens.domains/ensip/25) | Links the name to ERC-8004 agent #11627 (Sepolia) and #266 (Hedera). The other direction holds too: each vault's ERC-8004 registration file names `san.moneta.eth` as its ENS service |
| `agent-context` | [ENSIP-26](https://docs.ens.domains/ensip/26) | Profile, limits, hired team (by advisor name), tier and pace on each chain |
| `accounts[<chain>]`, `accounts[<chain>][<account>]` | [ENSIP-28](https://docs.ens.domains/ensip/28) | The agent key it operates with, on both chains, each with an EIP-712 consent signed by that key |
| `payment-preference` | [ENSIP-31](https://docs.ens.domains/ensip/31) | mUSD on Sepolia first, then mUSD on Hedera testnet (ERC-7930 entries) |
| `moneta.last-cycle` | Enhanced Access Control | Written by the agent's own key after every cycle: the move, the tx, what it paid and the receipt hash |

**Delegation.** The owner grants the agent key `ROLE_SET_TEXT` scoped to the `moneta.last-cycle` key (`grantSetterRoles` on the agent's PermissionedResolver). The agent can update its status and nothing else: writing `agent-context` reverts. Each agent gets its own resolver because EAC scopes a record key across every name a resolver serves.

Each advisor name carries what the seat does, what it reads, its model on each tier and its price per cycle; its address is Moneta's treasury, because paying an advisor pays Moneta.

| | Address |
|---|---|
| moneta.eth registry / resolver | [`0xf18c…e6c1`](https://sepolia.etherscan.io/address/0xf18c81E82Fe67b8fEBaEFEF697ffA957516Ee6c1) / [`0xb07A…6d19`](https://sepolia.etherscan.io/address/0xb07A8876b9f36fb99aA86A0Ec9ef5291b20d6d19) |
| advisors.moneta.eth registry | [`0xbA5E…4e31`](https://sepolia.etherscan.io/address/0xbA5EF357CEC30466266C5cD23B9e26a9fF604e31) |
| san.moneta.eth resolver | [`0xd195…2AF7`](https://sepolia.etherscan.io/address/0xd195aA797DeaE7B19C4b92D64462c12D4e752AF7) |
| Sample record update by the agent key | [tx](https://sepolia.etherscan.io/tx/0x0c4d042b76d1ed268b88737e970bb016dec162fb1da714f85c9f0231ab8f0cce) |

```bash
npm run ens:setup -- --agent san   # register moneta.eth, the advisor names and the agent's name; publish records (re-runnable)
npm run ens:verify -- --name san.moneta.eth   # check it as a client would: Universal Resolver, both ERC-8004 registries, consents, delegation
```

Code: [`agent/src/ens/`](agent/src/ens). Contract addresses come from ENS's Sepolia ENSv2 deployment.

## Develop

```bash
cd contracts
forge test
```

Deploy to Hedera testnet (needs `PRIVATE_KEY` and `HEDERA_TESTNET_RPC` in `../.env`):

```bash
forge script script/Deploy.s.sol --rpc-url $HEDERA_TESTNET_RPC --broadcast --slow --skip-simulation --gas-estimate-multiplier 130
```
