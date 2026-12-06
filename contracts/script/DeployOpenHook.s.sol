// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {MonetaHook} from "../src/MonetaHook.sol";

interface IAggregatorV3 {
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

/// The open MonetaHook on Sepolia, plus proof that anyone can use it: a second wallet, unrelated to Moneta, brings its
/// own token (test BTC), configures its own mUSD/tpBTC pool with its own agent incentives, opens it at Chainlink's
/// BTC/USD price and seeds it. That wallet is the pool's admin; Moneta's deployer has no say over it.
/// Moneta's own pool, vaults and runner stay on the first hook. Writes deployments/sepolia-open-hook.json.
contract DeployOpenHook is Script {
    using PoolIdLibrary for PoolKey;

    address constant IDENTITY_REGISTRY = 0x8004A818BFB912233c491871b3d84c89A494BD9e;
    IPoolManager constant MANAGER = IPoolManager(0xE03A1074c86CFeDd5C142C4F04F1a1536e203543);
    MockERC20 constant MUSD = MockERC20(0x6feC881782EF0A266c8bF8e89FabA4AB465886fc); // Moneta's test dollar, open mint
    address constant CHAINLINK_BTC_USD = 0x1b44F3514812d835EB1BDB0acB33d3fA3351Ee43;
    int24 constant SPACING = 60;
    uint256 constant Q96 = 1 << 96;
    uint256 constant Q192 = 1 << 192;
    uint256 constant DEPTH_USD = 20_000; // per side

    function run() external {
        uint256 deployerPk = vm.envUint("PRIVATE_KEY");
        uint256 lpPk = vm.envUint("THIRD_PARTY_PRIVATE_KEY");
        address lp = vm.addr(lpPk);

        // 1. Moneta deploys the hook. No owner: the constructor takes only the PoolManager and the 8004 registry.
        uint160 flags = uint160(
            Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG
                | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        );
        bytes memory args = abi.encode(MANAGER, IDENTITY_REGISTRY);
        (address hookAddr, bytes32 salt) = HookMiner.find(CREATE2_FACTORY, flags, type(MonetaHook).creationCode, args);
        vm.startBroadcast(deployerPk);
        MonetaHook hook = new MonetaHook{salt: salt}(MANAGER, IERC721(IDENTITY_REGISTRY));
        vm.stopBroadcast();
        require(address(hook) == hookAddr, "hook address mismatch");

        // 2. A third party brings its own pool.
        (, int256 answer,,,) = IAggregatorV3(CHAINLINK_BTC_USD).latestRoundData();
        uint256 priceE8 = uint256(answer);

        vm.startBroadcast(lpPk);
        MockERC20 btc = new MockERC20("Third Party Test BTC", "tpBTC", 8);
        bool musdIs0 = address(MUSD) < address(btc);
        PoolKey memory key = musdIs0
            ? PoolKey(Currency.wrap(address(MUSD)), Currency.wrap(address(btc)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SPACING, hook)
            : PoolKey(Currency.wrap(address(btc)), Currency.wrap(address(MUSD)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SPACING, hook);

        // Its own incentives: a higher base fee for anonymous flow, a bigger discount for identified agents.
        hook.setPoolConfig(
            key,
            MonetaHook.PoolConfig({
                baseFee: 5000, // 0.50%
                identityDiscount: 2500, // -0.25% for an ERC-8004 agent
                volumeDiscount: 0,
                liquidityDiscount: 0,
                minFee: 1000, // 0.10% floor
                defaultMaxImpactBps: 200, // agents can't move this pool more than 2% in one swap
                minLiquidityAge: 1 hours,
                volumeThreshold: 0,
                liquidityThreshold: 0
            })
        );

        // sqrt(token1 raw / token0 raw) at Chainlink's BTC/USD. mUSD has 6 decimals, tpBTC 8.
        uint256 rawX192 = musdIs0
            ? FullMath.mulDiv(1e8 * 1e2, Q192, priceE8) // tpBTC raw per mUSD raw
            : FullMath.mulDiv(priceE8, Q192, 1e8 * 1e2); // mUSD raw per tpBTC raw
        uint160 sqrtP = uint160(Math.sqrt(rawX192));
        MANAGER.initialize(key, sqrtP);

        uint256 usdRaw = DEPTH_USD * 1e6;
        uint128 liquidity = uint128(musdIs0 ? FullMath.mulDiv(usdRaw, sqrtP, Q96) : FullMath.mulDiv(usdRaw, Q96, sqrtP));
        MUSD.mint(lp, 2 * usdRaw);
        btc.mint(lp, FullMath.mulDiv(2 * DEPTH_USD * 1e8, 1e8, priceE8));
        PoolModifyLiquidityTest router = new PoolModifyLiquidityTest(MANAGER);
        MUSD.approve(address(router), type(uint256).max);
        btc.approve(address(router), type(uint256).max);
        router.modifyLiquidity(
            key,
            ModifyLiquidityParams(
                TickMath.minUsableTick(SPACING), TickMath.maxUsableTick(SPACING), int256(uint256(liquidity)), bytes32(0)
            ),
            ""
        );
        vm.stopBroadcast();

        PoolId id = key.toId();
        require(hook.poolAdmin(id) == lp, "admin is not the third party");

        string memory o = "openHook";
        vm.serializeAddress(o, "hook", address(hook));
        vm.serializeAddress(o, "poolManager", address(MANAGER));
        vm.serializeAddress(o, "poolAdmin", lp);
        vm.serializeAddress(o, "token0", Currency.unwrap(key.currency0));
        vm.serializeAddress(o, "token1", Currency.unwrap(key.currency1));
        vm.serializeAddress(o, "tpBTC", address(btc));
        vm.serializeAddress(o, "lpRouter", address(router));
        vm.serializeUint(o, "tickSpacing", uint256(int256(SPACING)));
        vm.serializeUint(o, "btcUsdE8", priceE8);
        string memory out = vm.serializeBytes32(o, "poolId", PoolId.unwrap(id));
        vm.writeJson(out, "./deployments/sepolia-open-hook.json");

        console2.log("hook", address(hook));
        console2.log("poolAdmin", lp);
        console2.log("tpBTC", address(btc));
        console2.logBytes32(PoolId.unwrap(id));
    }
}
