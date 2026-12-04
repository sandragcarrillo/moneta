// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

/// Arbitrage keeper for the demo pool: swaps (as an anonymous trader) until the pool price reaches
/// TARGET_SQRT_PRICE, the live HBAR/USD rate computed by the agent runtime. Mints the test tokens it needs.
contract AlignPrice is Script {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        string memory json = vm.readFile(string.concat("./deployments/", vm.envString("MONETA_NETWORK"), ".json"));
        IPoolManager manager = IPoolManager(vm.parseJsonAddress(json, ".poolManager"));
        address t0 = vm.parseJsonAddress(json, ".token0");
        address t1 = vm.parseJsonAddress(json, ".token1");
        address hook = vm.parseJsonAddress(json, ".hook");
        address swapRouterAddr = vm.envOr("SWAP_ROUTER", address(0));
        uint160 target = uint160(vm.envUint("TARGET_SQRT_PRICE"));

        PoolKey memory key = PoolKey(Currency.wrap(t0), Currency.wrap(t1), LPFeeLibrary.DYNAMIC_FEE_FLAG, 60, IHooks(hook));
        (uint160 current,,,) = manager.getSlot0(key.toId());
        if (current == target) return;
        bool zeroForOne = target < current; // price (token1/token0) goes down when selling token0

        vm.startBroadcast(pk);
        PoolSwapTest router = swapRouterAddr == address(0) ? new PoolSwapTest(manager) : PoolSwapTest(swapRouterAddr);
        MockERC20 tokenIn = MockERC20(zeroForOne ? t0 : t1);
        tokenIn.mint(me, type(uint128).max / 4);
        tokenIn.approve(address(router), type(uint256).max);
        router.swap(key, SwapParams(zeroForOne, -int256(uint256(type(uint128).max / 8)), target), PoolSwapTest.TestSettings(false, false), "");
        vm.stopBroadcast();

        (uint160 after_,,,) = manager.getSlot0(key.toId());
        console2.log("swapRouter", address(router));
        console2.log("sqrtPrice before", current);
        console2.log("sqrtPrice after", after_);
    }
}
