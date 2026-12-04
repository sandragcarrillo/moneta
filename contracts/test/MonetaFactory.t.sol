// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MonetaHook} from "../src/MonetaHook.sol";
import {MonetaVault, IIdentityRegistry} from "../src/MonetaVault.sol";
import {MonetaFactory} from "../src/MonetaFactory.sol";
import {MockIdentityRegistry} from "./mocks/MockIdentityRegistry.sol";

contract MonetaFactoryTest is Test, Deployers {
    MonetaHook hook;
    MonetaFactory factory;
    MockIdentityRegistry registry;
    PoolKey poolKey;
    MockERC20 usd;
    address assetToken;

    address user = makeAddr("user");
    address runner = makeAddr("runner");
    address admin = makeAddr("admin");
    address treasury = makeAddr("treasury");
    uint256 constant FEE = 1e18;

    function setUp() public {
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        registry = new MockIdentityRegistry();
        uint160 flags = uint160(
            Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG
                | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        );
        address hookAddr = address(flags ^ (uint160(0x4444) << 144));
        deployCodeTo("MonetaHook.sol:MonetaHook", abi.encode(manager, registry, admin), hookAddr);
        hook = MonetaHook(hookAddr);
        poolKey = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 60, IHooks(hookAddr));
        vm.prank(admin);
        hook.setPoolConfig(
            poolKey,
            MonetaHook.PoolConfig({
                baseFee: 3000,
                identityDiscount: 1000,
                volumeDiscount: 500,
                liquidityDiscount: 1000,
                minFee: 600,
                defaultMaxImpactBps: 0,
                minLiquidityAge: 1 days,
                volumeThreshold: 10e18,
                liquidityThreshold: 1e18
            })
        );
        manager.initialize(poolKey, SQRT_PRICE_1_1);
        modifyLiquidityRouter.modifyLiquidity(
            poolKey, ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 1000e18, 0), ""
        );

        usd = MockERC20(Currency.unwrap(currency0));
        assetToken = Currency.unwrap(currency1);
        factory = new MonetaFactory(
            manager, hook, IIdentityRegistry(address(registry)), poolKey, IERC20(address(usd)), treasury, runner, FEE
        );
        usd.mint(user, 10_000e18);
        vm.prank(user);
        usd.approve(address(factory), type(uint256).max);
    }

    function _terms() internal pure returns (MonetaFactory.Terms memory t) {
        t.usdLimits = MonetaVault.Limits({maxPerTrade: 100e18, dailyCap: 200e18, approvalAbove: 50e18});
        t.assetLimits = MonetaVault.Limits({maxPerTrade: 100e18, dailyCap: 200e18, approvalAbove: 50e18});
        t.maxImpactBps = 60;
        t.budgetCap = 50e18;
        t.maxChargePerCycle = 0.5e18;
    }

    function _create(uint256 capital, uint256 budget) internal returns (MonetaVault v, uint256 id) {
        vm.prank(user);
        return factory.createVault(_terms(), capital, budget, "alice", "data:application/json;base64,e30=", '{"pace":"normal"}');
    }

    function test_createsVaultOwnedByCallerWithEverythingWired() public {
        (MonetaVault v, uint256 id) = _create(1_000e18, 20e18);

        assertEq(v.owner(), user);
        assertEq(v.agent(), runner);
        assertEq(v.treasury(), treasury);
        assertEq(address(v.budgetToken()), address(usd));
        assertEq(v.budget(), 20e18);
        assertEq(v.budgetCap(), 50e18);
        assertEq(v.maxChargePerCycle(), 0.5e18);
        assertEq(usd.balanceOf(address(v)), 1_020e18);
        assertEq(usd.balanceOf(treasury), FEE);
        assertEq(usd.balanceOf(user), 10_000e18 - 1_020e18 - FEE);
        (uint128 maxPerTrade,,) = v.limits(address(usd));
        assertEq(maxPerTrade, 100e18);
        (maxPerTrade,,) = v.limits(assetToken);
        assertEq(maxPerTrade, 100e18);
        assertEq(hook.maxImpactBpsOf(address(v)), 60);

        // The vault owns its ERC-8004 identity and the hook treats it as an agent.
        assertEq(registry.ownerOf(id), address(v));
        assertEq(v.agentId(), id);
        assertTrue(hook.isAgent(address(v)));

        address[] memory mine = factory.vaultsOf(user);
        assertEq(mine.length, 1);
        assertEq(mine[0], address(v));
        assertEq(factory.vaultCount(), 1);
    }

    function test_runnerCanTradeTheNewVaultAndOwnerControlsIt() public {
        (MonetaVault v,) = _create(1_000e18, 20e18);
        vm.prank(runner);
        v.swap(poolKey, true, 0.5e18, 0);
        // The factory gave up every owner right.
        vm.prank(address(factory));
        vm.expectRevert(MonetaVault.NotOwner.selector);
        v.setAgent(address(factory));
        vm.prank(user);
        v.setAgent(makeAddr("other runner"));
    }

    function test_emitsTheOwnersChoices() public {
        vm.expectEmit(true, false, false, false, address(factory));
        emit MonetaFactory.VaultCreated(user, address(0), 0, "", 0, 0, "");
        _create(500e18, 10e18);
    }

    function test_budgetMustFitUnderCap() public {
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(MonetaFactory.BudgetAboveCap.selector, 60e18, 50e18));
        factory.createVault(_terms(), 500e18, 60e18, "alice", "", "{}");
    }

    function test_labelRequired() public {
        vm.prank(user);
        vm.expectRevert(MonetaFactory.EmptyLabel.selector);
        factory.createVault(_terms(), 500e18, 10e18, "", "", "{}");
    }
}
