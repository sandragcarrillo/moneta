// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "@uniswap/v4-core/test/utils/Deployers.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {MonetaHook} from "../src/MonetaHook.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MonetaVault, IIdentityRegistry} from "../src/MonetaVault.sol";
import {MockIdentityRegistry} from "./mocks/MockIdentityRegistry.sol";

contract MonetaTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;

    MonetaHook hook;
    MonetaVault vault;
    MockIdentityRegistry registry;
    PoolKey poolKey;
    PoolId poolId;

    address owner = makeAddr("owner");
    address agentKey = makeAddr("agent");
    address admin = makeAddr("admin");
    address treasury = makeAddr("treasury");

    int24 constant SPACING = 60;
    int24 minTick;
    int24 maxTick;

    function setUp() public {
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        registry = new MockIdentityRegistry();

        uint160 flags = uint160(
            Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG
                | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        );
        address hookAddr = address(flags ^ (uint160(0x4444) << 144));
        deployCodeTo("MonetaHook.sol:MonetaHook", abi.encode(manager, registry), hookAddr);
        hook = MonetaHook(hookAddr);

        poolKey = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, SPACING, IHooks(hookAddr));
        poolId = poolKey.toId();
        minTick = TickMath.minUsableTick(SPACING);
        maxTick = TickMath.maxUsableTick(SPACING);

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
        modifyLiquidityRouter.modifyLiquidity(poolKey, ModifyLiquidityParams(minTick, maxTick, 1000e18, 0), "");

        vault = new MonetaVault(
            manager, hook, IIdentityRegistry(address(registry)), owner, agentKey, IERC20(Currency.unwrap(currency0))
        );
        MockERC20(Currency.unwrap(currency0)).mint(address(vault), 1000e18);
        MockERC20(Currency.unwrap(currency1)).mint(address(vault), 1000e18);

        vm.startPrank(owner);
        vault.setPoolAllowed(poolKey, true);
        MonetaVault.Limits memory l = MonetaVault.Limits({maxPerTrade: 100e18, dailyCap: 200e18, approvalAbove: 50e18});
        vault.setLimits(Currency.unwrap(currency0), l);
        vault.setLimits(Currency.unwrap(currency1), l);
        vm.stopPrank();
    }

    function _register() internal {
        vm.prank(owner);
        vault.registerIdentity("ipfs://moneta-agent");
    }

    function _agentSwap(bool zeroForOne, uint128 amountIn) internal returns (uint256 out, uint256 pendingId) {
        vm.prank(agentKey);
        return vault.swap(poolKey, zeroForOne, amountIn, 0);
    }

    // ------------------------------------------------------------------ hook: fees

    function test_poolMustUseDynamicFee() public {
        PoolKey memory k = PoolKey(currency0, currency1, 3000, SPACING, IHooks(address(hook)));
        vm.expectRevert();
        manager.initialize(k, SQRT_PRICE_1_1);
    }

    function test_anonymousTraderPaysBaseFee() public view {
        assertEq(hook.quoteFee(poolKey, address(swapRouter)), 3000);
        assertEq(hook.quoteFee(poolKey, address(vault)), 3000);
    }

    function test_identityDiscount() public {
        _register();
        assertTrue(hook.isAgent(address(vault)));
        assertEq(hook.quoteFee(poolKey, address(vault)), 2000);

        vm.expectEmit(true, true, false, true, address(hook));
        emit MonetaHook.FeeApplied(poolId, address(vault), 0, 2000);
        _agentSwap(true, 1e18);
    }

    function test_agentPaysLessThanAnonymousForSameTrade() public {
        _register();
        uint256 snap = vm.snapshotState();
        (uint256 agentOut,) = _agentSwap(true, 10e18);
        vm.revertToState(snap);

        // Same trade through a plain router, so the hook sees an anonymous sender.
        MockERC20 t1 = MockERC20(Currency.unwrap(currency1));
        uint256 before = t1.balanceOf(address(this));
        swap(poolKey, true, -10e18, "");
        uint256 anonOut = t1.balanceOf(address(this)) - before;
        assertGt(agentOut, anonOut);
    }

    function test_volumeDiscount() public {
        _register();
        _agentSwap(true, 6e18);
        assertEq(hook.quoteFee(poolKey, address(vault)), 2000);
        _agentSwap(true, 6e18);
        (uint128 volume0,,,) = hook.stats(poolId, address(vault));
        assertEq(volume0, 12e18);
        assertEq(hook.quoteFee(poolKey, address(vault)), 1500);
    }

    function test_volumeIgnoredForAnonymous() public {
        swap(poolKey, true, -20e18, "");
        (uint128 volume0,,,) = hook.stats(poolId, address(swapRouter));
        assertEq(volume0, 0);
    }

    function test_liquidityCountsOnlyAfterMinAge() public {
        _register();
        vm.prank(agentKey);
        vault.modifyLiquidity(poolKey, minTick, maxTick, 2e18, 0);
        assertEq(hook.quoteFee(poolKey, address(vault)), 2000);
        assertFalse(hook.liquidityCounts(poolKey, address(vault)));

        vm.warp(block.timestamp + 1 days);
        assertTrue(hook.liquidityCounts(poolKey, address(vault)));
        assertEq(hook.quoteFee(poolKey, address(vault)), 1000);
    }

    function test_narrowRangeLiquidityDoesNotCount() public {
        _register();
        vm.prank(agentKey);
        vault.modifyLiquidity(poolKey, -600, 600, 2e18, 0);
        (, uint128 liquidity,,) = hook.stats(poolId, address(vault));
        assertEq(liquidity, 0);
    }

    function test_earlyWithdrawalTriggersCooldown() public {
        // Absolute timestamps: via_ir can cache block.timestamp across vm.warp inside one test.
        uint256 t0 = 1_000_000;
        vm.warp(t0);
        _register();
        vm.prank(agentKey);
        vault.modifyLiquidity(poolKey, minTick, maxTick, 2e18, 0);
        vm.warp(t0 + 1 hours);
        vm.prank(agentKey);
        vault.modifyLiquidity(poolKey, minTick, maxTick, -1e18, 0);

        (, uint128 liquidity,, uint64 cooldownUntil) = hook.stats(poolId, address(vault));
        assertEq(liquidity, 1e18);
        assertEq(cooldownUntil, t0 + 1 hours + 1 days);

        // The original age is met at t0 + 1 day, but the cooldown keeps the discount off.
        vm.warp(t0 + 1 days);
        assertFalse(hook.liquidityCounts(poolKey, address(vault)));
        vm.warp(t0 + 1 hours + 1 days);
        assertTrue(hook.liquidityCounts(poolKey, address(vault)));
    }

    /// Rebalancing out of the pool: removal hands both tokens back to the vault, and only the agent can do it.
    function test_removeLiquidityReturnsBothTokensToVault() public {
        _register();
        vm.prank(agentKey);
        vault.modifyLiquidity(poolKey, minTick, maxTick, 2e18, 0);
        IERC20 t0 = IERC20(Currency.unwrap(poolKey.currency0));
        IERC20 t1 = IERC20(Currency.unwrap(poolKey.currency1));
        uint256 b0 = t0.balanceOf(address(vault));
        uint256 b1 = t1.balanceOf(address(vault));

        vm.expectRevert();
        vault.modifyLiquidity(poolKey, minTick, maxTick, -1e18, 0);

        vm.prank(agentKey);
        (int128 a0, int128 a1) = vault.modifyLiquidity(poolKey, minTick, maxTick, -1e18, 0);
        assertGt(a0, 0);
        assertGt(a1, 0);
        assertEq(t0.balanceOf(address(vault)), b0 + uint256(uint128(a0)));
        assertEq(t1.balanceOf(address(vault)), b1 + uint256(uint128(a1)));
        (, uint128 liquidity,,) = hook.stats(poolId, address(vault));
        assertEq(liquidity, 1e18);
    }

    function test_feeFloor() public {
        _register();
        _agentSwap(true, 6e18);
        _agentSwap(false, 6e18);
        vm.prank(agentKey);
        vault.modifyLiquidity(poolKey, minTick, maxTick, 2e18, 0);
        vm.warp(block.timestamp + 1 days);
        // 3000 - (1000 + 500 + 1000) = 500, below the 600 floor
        assertEq(hook.quoteFee(poolKey, address(vault)), 600);
    }

    function test_cannotLinkSomeoneElsesIdentity() public {
        _register();
        vm.expectRevert(MonetaHook.NotAgentOwner.selector);
        hook.linkAgent(0);
    }

    function test_onlyPoolAdminChangesItsPool() public {
        assertEq(hook.poolAdmin(poolId), admin);
        MonetaHook.PoolConfig memory c;
        vm.expectRevert(MonetaHook.NotPoolAdmin.selector);
        hook.setPoolConfig(poolKey, c);
        vm.prank(admin);
        hook.setPoolAdmin(poolKey, address(0xBEEF));
        vm.prank(admin);
        vm.expectRevert(MonetaHook.NotPoolAdmin.selector);
        hook.setPoolConfig(poolKey, c);
        vm.prank(address(0xBEEF));
        hook.setPoolConfig(poolKey, c);
    }

    /// Anyone can bring their own pool to the hook and set their own incentives for agents, inside the bounds.
    function test_anyoneConfiguresANewPool() public {
        PoolKey memory theirs = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 10, IHooks(address(hook)));
        address lp = address(0xCAFE);
        MonetaHook.PoolConfig memory c = MonetaHook.PoolConfig({
            baseFee: 5000,
            identityDiscount: 2000,
            volumeDiscount: 0,
            liquidityDiscount: 0,
            minFee: 1000,
            defaultMaxImpactBps: 50,
            minLiquidityAge: 1 hours,
            volumeThreshold: 0,
            liquidityThreshold: 0
        });
        vm.prank(lp);
        hook.setPoolConfig(theirs, c);
        assertEq(hook.poolAdmin(theirs.toId()), lp);
        manager.initialize(theirs, SQRT_PRICE_1_1);
        assertEq(hook.quoteFee(theirs, address(this)), 5000);

        c.baseFee = 200_000; // 20%: over the hook's 10% bound
        vm.prank(lp);
        vm.expectRevert(MonetaHook.InvalidConfig.selector);
        hook.setPoolConfig(theirs, c);
    }

    function test_configOnlyForThisHooksPools() public {
        PoolKey memory other = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 10, IHooks(address(0)));
        MonetaHook.PoolConfig memory c;
        vm.expectRevert(MonetaHook.WrongHook.selector);
        hook.setPoolConfig(other, c);
    }

    // ------------------------------------------------------------------ hook: guardrail

    function test_priceImpactGuardrail() public {
        _register();
        vm.prank(owner);
        vault.setMaxImpactBps(10); // 0.10%
        vm.prank(agentKey);
        vm.expectRevert();
        vault.swap(poolKey, true, 40e18, 0);

        // A small trade stays under the limit.
        _agentSwap(true, 1e17);
    }

    // ------------------------------------------------------------------ vault: limits

    function test_rejectsOverMaxPerTrade() public {
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.ExceedsMaxPerTrade.selector, 101e18, 100e18));
        vault.swap(poolKey, true, 101e18, 0);
    }

    function test_rejectsOverDailyCap() public {
        vm.prank(owner);
        vault.setLimits(
            Currency.unwrap(currency0), MonetaVault.Limits({maxPerTrade: 100e18, dailyCap: 15e18, approvalAbove: 0})
        );
        _agentSwap(true, 10e18);
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.ExceedsDailyCap.selector, 20e18, 15e18));
        vault.swap(poolKey, true, 10e18, 0);

        vm.warp(block.timestamp + 1 days);
        _agentSwap(true, 10e18);
    }

    function test_largeTradeWaitsForOwner() public {
        (uint256 out, uint256 id) = _agentSwap(true, 60e18);
        assertEq(out, 0);
        assertEq(id, 0);
        assertEq(uint8(vault.pendingTrade(0).status), uint8(MonetaVault.Status.Pending));
        assertEq(vault.spentToday(Currency.unwrap(currency0)), 0);

        vm.prank(owner);
        uint256 approvedOut = vault.approveTrade(0);
        assertGt(approvedOut, 0);
        assertEq(vault.spentToday(Currency.unwrap(currency0)), 60e18);

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.NotPending.selector, 0));
        vault.approveTrade(0);
    }

    function test_ownerCanRejectQueuedTrade() public {
        _agentSwap(true, 60e18);
        vm.prank(owner);
        vault.rejectTrade(0);
        assertEq(uint8(vault.pendingTrade(0).status), uint8(MonetaVault.Status.Rejected));
    }

    function test_rejectsPoolNotAllowed() public {
        vm.prank(owner);
        vault.setPoolAllowed(poolKey, false);
        vm.prank(agentKey);
        vm.expectRevert(MonetaVault.PoolNotAllowed.selector);
        vault.swap(poolKey, true, 1e18, 0);
    }

    function test_rejectsTokenWithoutLimits() public {
        vm.prank(owner);
        vault.setLimits(Currency.unwrap(currency0), MonetaVault.Limits(0, 0, 0));
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.TokenNotAllowed.selector, Currency.unwrap(currency0)));
        vault.swap(poolKey, true, 1e18, 0);
    }

    function test_slippageProtection() public {
        vm.prank(agentKey);
        vm.expectRevert();
        vault.swap(poolKey, true, 1e18, 2e18);
    }

    function test_onlyAgentTrades() public {
        vm.expectRevert(MonetaVault.NotAgent.selector);
        vault.swap(poolKey, true, 1e18, 0);
    }

    function test_onlyOwnerManages() public {
        vm.startPrank(agentKey);
        vm.expectRevert(MonetaVault.NotOwner.selector);
        vault.withdraw(Currency.unwrap(currency0), agentKey, 1);
        vm.expectRevert(MonetaVault.NotOwner.selector);
        vault.setLimits(Currency.unwrap(currency0), MonetaVault.Limits(1, 1, 0));
        vm.expectRevert(MonetaVault.NotOwner.selector);
        vault.approveTrade(0);
        vm.stopPrank();
    }

    function test_ownerWithdraws() public {
        vm.prank(owner);
        vault.withdraw(Currency.unwrap(currency0), owner, 5e18);
        assertEq(MockERC20(Currency.unwrap(currency0)).balanceOf(owner), 5e18);
    }

    function test_identityOwnedByVault() public {
        _register();
        assertEq(IERC721(address(registry)).ownerOf(vault.agentId()), address(vault));
        vm.prank(owner);
        vm.expectRevert(MonetaVault.AlreadyRegistered.selector);
        vault.registerIdentity("again");
    }

    // ------------------------------------------------------------------ operating budget

    function _budgetSetup() internal {
        vm.startPrank(owner);
        vault.setBudgetTerms(50e18, 1e18);
        vault.setMaxChargePerDay(4e18);
        vault.allocateBudget(20e18);
        vm.stopPrank();
    }

    /// A stolen agent key that loops refill + pay stops at the owner's daily cap; the next day it gets one more cap.
    function test_stolenKeyCannotDrainThroughCycles() public {
        _budgetSetup();
        vm.startPrank(agentKey);
        for (uint256 i; i < 4; ++i) {
            vault.payCycle(1e18, bytes32(i));
            vault.refillBudget(1e18);
        }
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.ExceedsDailyCharge.selector, 5e18, 4e18));
        vault.payCycle(1e18, bytes32(0));
        vm.stopPrank();
        assertEq(vault.chargedToday(), 4e18);
        vm.warp(block.timestamp + 1 days);
        vm.prank(agentKey);
        vault.payCycle(1e18, bytes32(0));
    }

    function test_budgetReimbursesAgentForCycle() public {
        _budgetSetup();
        bytes32 receiptHash = keccak256("receipt");
        uint256 before = MockERC20(Currency.unwrap(currency0)).balanceOf(agentKey);
        vm.prank(agentKey);
        vault.payCycle(0.5e18, receiptHash);
        assertEq(vault.budget(), 19.5e18);
        assertEq(vault.totalCharged(), 0.5e18);
        // The agent bought the opinions over x402; the budget pays it back, nothing goes to Moneta's treasury.
        assertEq(MockERC20(Currency.unwrap(currency0)).balanceOf(agentKey) - before, 0.5e18);
        assertEq(MockERC20(Currency.unwrap(currency0)).balanceOf(treasury), 0);
    }

    function test_cycleChargeCappedByOwner() public {
        _budgetSetup();
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.ExceedsMaxCharge.selector, 2e18, 1e18));
        vault.payCycle(2e18, bytes32(0));
    }

    function test_cannotChargeMoreThanBudget() public {
        vm.startPrank(owner);
        vault.setBudgetTerms(50e18, 10e18);
        vault.setMaxChargePerDay(10e18);
        vault.allocateBudget(1e18);
        vm.stopPrank();
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.ExceedsBudget.selector, 2e18, 1e18));
        vault.payCycle(2e18, bytes32(0));
    }

    function test_agentCannotTradeTheBudget() public {
        // Reserve almost all of currency0: a 50e18 sell of currency0 would dip into the budget.
        vm.startPrank(owner);
        vault.setBudgetTerms(2000e18, 1e18);
        vault.allocateBudget(990e18);
        vm.stopPrank();
        vm.prank(agentKey);
        vm.expectRevert();
        vault.swap(poolKey, true, 50e18, 0);
        // Selling currency1 for currency0 only adds to the balance: allowed.
        vm.prank(agentKey);
        vault.swap(poolKey, false, 10e18, 0);
    }

    function test_refillOnlyUpToCap() public {
        _budgetSetup();
        vm.prank(agentKey);
        vault.refillBudget(30e18);
        assertEq(vault.budget(), 50e18);
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.ExceedsBudgetCap.selector, 51e18, 50e18));
        vault.refillBudget(1e18);
    }

    function test_cannotAllocateUnbackedBudget() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(MonetaVault.BudgetTouched.selector, 1000e18, 1001e18));
        vault.allocateBudget(1001e18);
    }

    function test_ownerReleasesAndWithdrawsUnusedBudget() public {
        _budgetSetup();
        vm.startPrank(owner);
        vault.releaseBudget(20e18);
        vault.withdraw(Currency.unwrap(currency0), owner, 20e18);
        vm.stopPrank();
        assertEq(vault.budget(), 0);
        assertEq(MockERC20(Currency.unwrap(currency0)).balanceOf(owner), 20e18);
    }

    function test_withdrawBelowBudgetShrinksIt() public {
        _budgetSetup();
        vm.prank(owner);
        vault.withdraw(Currency.unwrap(currency0), owner, 990e18);
        assertEq(vault.budget(), 10e18);
    }

    function test_onlyAgentPaysAndRefills() public {
        _budgetSetup();
        vm.expectRevert(MonetaVault.NotAgent.selector);
        vault.payCycle(1, bytes32(0));
        vm.expectRevert(MonetaVault.NotAgent.selector);
        vault.refillBudget(1);
    }
}
