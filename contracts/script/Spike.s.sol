// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

/// Spike: does Uniswap v4 core run on Hedera's EVM? Deploy PoolManager, a plain pool, add liquidity, swap.
contract Spike is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        vm.startBroadcast(pk);

        PoolManager manager = new PoolManager(me);
        MockERC20 a = new MockERC20("Moneta Test USD", "mUSD", 6);
        MockERC20 b = new MockERC20("Moneta Test HBAR", "mHBAR", 8);
        a.mint(me, 1_000_000e6);
        b.mint(me, 1_000_000e8);

        (Currency c0, Currency c1) = address(a) < address(b)
            ? (Currency.wrap(address(a)), Currency.wrap(address(b)))
            : (Currency.wrap(address(b)), Currency.wrap(address(a)));

        PoolModifyLiquidityTest lpRouter = new PoolModifyLiquidityTest(IPoolManager(address(manager)));
        PoolSwapTest swapRouter = new PoolSwapTest(IPoolManager(address(manager)));
        a.approve(address(lpRouter), type(uint256).max);
        b.approve(address(lpRouter), type(uint256).max);
        a.approve(address(swapRouter), type(uint256).max);
        b.approve(address(swapRouter), type(uint256).max);

        PoolKey memory key = PoolKey(c0, c1, 3000, 60, IHooks(address(0)));
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));

        lpRouter.modifyLiquidity(key, ModifyLiquidityParams(-6000, 6000, 1e12, bytes32(0)), "");

        swapRouter.swap(
            key,
            SwapParams(true, -1e6, TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false),
            ""
        );

        vm.stopBroadcast();
        console2.log("PoolManager", address(manager));
        console2.log("token0", Currency.unwrap(c0));
        console2.log("token1", Currency.unwrap(c1));
    }
}
