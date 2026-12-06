# Uniswap v4 feedback

Notes from building Moneta on Uniswap v4 during ETHGlobal Agentic Markets (Dec 3 to 6, 2026). Moneta runs two v4 pools with one hook: one on Hedera testnet, where v4 has no official deployment and we deployed v4-core ourselves, and one on Ethereum Sepolia against the official PoolManager.

## What we built on v4

- **MonetaHook** prices each swap by the trader's conduct. `beforeSwap` returns a per-trader LP fee with `OVERRIDE_FEE_FLAG`: agents with an ERC-8004 identity pay less, and less again with volume and with full-range liquidity committed in the same pool. `afterSwap` records volume and enforces a per-agent price-impact limit.
- **MonetaVault** holds the owner's funds and calls `PoolManager.unlock` itself, so the `sender` the hook sees is the vault that owns the agent's identity.
- **MonetaFactory** creates a vault per owner, already wired to the pool and the hook, in one transaction.
- **An open version of the hook** on Sepolia, with no owner: whoever configures a pool first becomes its admin. A wallet unrelated to Moneta opened its own mUSD/tpBTC pool on it with its own fee rules, and our deployer could not change them.

## What worked well

- **v4-core ran unchanged on a chain Uniswap does not support.** We deployed PoolManager on Hedera testnet and ran initialize, modifyLiquidity and swap: all 14 transactions of the spike script succeeded. Hedera supports the transient storage opcodes v4 needs.
- **The dynamic fee override is the right primitive.** Returning `fee | OVERRIDE_FEE_FLAG` from `beforeSwap` let us charge a different fee per trader without touching the pool's stored fee.
- **`extsload` makes off-chain reads possible anywhere.** With no StateView on Hedera, we read `slot0` straight from PoolManager storage. Our dashboard, agent and keeper all read the price this way.
- **HookMiner plus the CREATE2 deployer** made the flag-encoded hook address easy to get, and the deployer already exists on Hedera testnet.
- **OpenZeppelin's `BaseHook`** left us writing only our own logic: fees, per-agent stats and the impact guard.

## Friction

1. **Identity-based hooks only work if the trader calls PoolManager directly.** Through a router, `sender` is the router, not the trader. We solved it by having the vault unlock PoolManager itself. `hookData` would work through routers but the caller can put anything in it. A documented pattern for "who is the real trader" (for example, a router that forwards a signed or verified identity) would help every hook that prices by identity or reputation.
2. **No production swap router where v4 is self-deployed.** Our keeper, which realigns the demo pools to the market price, uses `PoolSwapTest` from `v4-core/src/test`. On chains without the Universal Router there is no other option short of writing one. A minimal, audited single-pool router in v4-periphery that does not depend on Permit2 would cover this.
3. **Reading pool state off-chain means doing slot math by hand.** We compute `keccak256(poolId, 6)` and mask the low 160 bits for `sqrtPriceX96` in TypeScript. `StateLibrary` documents it for Solidity; an SDK helper that reads `slot0` through `extsload`, for chains without StateView, would save that work.
4. **Compiling v4-core for deployment needs non-obvious settings.** With `optimizer_runs = 800` we hit "stack too deep"; with `via_ir = true` and `optimizer_runs = 44444444` PoolManager ends at 24,009 bytes, just under the 24,576-byte limit. A note on the exact settings for deploying v4-core outside the official pipeline would help anyone bringing v4 to a new chain.
5. **The dynamic fee flag is easy to miss.** The pool must be initialized with `LPFeeLibrary.DYNAMIC_FEE_FLAG` (0x800000) as its fee, and the hook must OR its fee with `OVERRIDE_FEE_FLAG`. Missing either fails quietly: in a pool without the dynamic flag the override is ignored and the swap pays the static fee, and in a dynamic pool a fee without the override flag is ignored and the swap pays the initial dynamic fee, which is 0. A revert or a clear warning when a hook returns an override for a pool without the dynamic flag would catch this.

## What we would like next

- A pattern or helper for verified trader identity through routers (item 1).
- A minimal standalone swap router for self-deployed v4 (item 2).
- An `extsload`-based state reader in the SDK (item 3).
