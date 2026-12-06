// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {CurrencySettler} from "@openzeppelin/uniswap-hooks/utils/CurrencySettler.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {MonetaHook} from "./MonetaHook.sol";

interface IIdentityRegistry {
    function register(string memory agentURI) external returns (uint256 agentId);
    function setAgentURI(uint256 agentId, string calldata newURI) external;
}

/// @title MonetaVault
/// @notice The owner's money. An AI agent operates it, but only inside limits the owner sets on-chain:
/// allowed pools, max per trade, daily cap, and a threshold above which a trade waits for the owner.
/// The vault is the agent's on-chain identity (it owns the ERC-8004 NFT) and calls the PoolManager itself.
/// It keeps two boxes in the budget token (USD): capital, which the agent invests, and an operating budget,
/// which pays Moneta per cycle for the advisors the owner hired. The agent can never trade the budget away.
contract MonetaVault is IUnlockCallback, IERC721Receiver {
    using SafeERC20 for IERC20;
    using CurrencySettler for Currency;
    using PoolIdLibrary for PoolKey;

    struct Limits {
        uint128 maxPerTrade; // 0 = token not tradable
        uint128 dailyCap;
        uint128 approvalAbove; // trades above this wait for the owner; 0 = never
    }

    enum Status {
        None,
        Pending,
        Executed,
        Rejected
    }

    struct PendingTrade {
        PoolKey key;
        bool zeroForOne;
        uint128 amountIn;
        uint128 minAmountOut;
        uint64 createdAt;
        Status status;
    }

    enum Action {
        Swap,
        ModifyLiquidity
    }

    IPoolManager public immutable poolManager;
    MonetaHook public immutable hook;
    IIdentityRegistry public immutable identityRegistry;
    IERC20 public immutable budgetToken;

    address public owner;
    address public agent;
    bool public registered;
    uint256 public agentId;

    mapping(address token => Limits) public limits;
    mapping(address token => mapping(uint256 day => uint256)) public spent;
    mapping(PoolId => bool) public allowedPool;
    PendingTrade[] internal _pending;

    /// @notice Part of the budget token balance reserved to pay for cycles. The rest is capital.
    uint256 public budget;
    /// @notice The agent may refill the budget from capital (realized profit) up to this amount.
    uint256 public budgetCap;
    /// @notice Most the agent may pay Moneta for a single cycle.
    uint256 public maxChargePerCycle;
    /// @notice Most the agent may be reimbursed in one UTC day, whatever the number of cycles. Bounds what a stolen
    ///         agent key can take: refill and pay in a loop stops here. 0 = no reimbursements at all.
    uint256 public maxChargePerDay;
    mapping(uint256 day => uint256) public chargedOn;
    uint256 public totalCharged;

    event AgentSet(address indexed agent);
    event OwnerSet(address indexed owner);
    event LimitsSet(address indexed token, Limits limits);
    event PoolAllowed(PoolId indexed poolId, bool allowed);
    event IdentityRegistered(uint256 indexed agentId, string agentURI);
    event TradeExecuted(PoolId indexed poolId, bool zeroForOne, uint256 amountIn, uint256 amountOut);
    event TradeQueued(uint256 indexed pendingId, PoolId indexed poolId, bool zeroForOne, uint256 amountIn);
    event TradeApproved(uint256 indexed pendingId);
    event TradeRejected(uint256 indexed pendingId);
    event LiquidityChanged(PoolId indexed poolId, int256 liquidityDelta, int128 amount0, int128 amount1);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event BudgetTermsSet(uint256 budgetCap, uint256 maxChargePerCycle);
    event DailyChargeCapSet(uint256 maxChargePerDay);
    event BudgetAllocated(uint256 amount, uint256 budget);
    event BudgetReleased(uint256 amount, uint256 budget);
    event BudgetRefilled(uint256 amount, uint256 budget);
    event CyclePaid(uint256 amount, bytes32 indexed receiptHash, uint256 budget);

    error NotOwner();
    error NotAgent();
    error NotPoolManager();
    error PoolNotAllowed();
    error TokenNotAllowed(address token);
    error ExceedsMaxPerTrade(uint256 amountIn, uint256 maxPerTrade);
    error ExceedsDailyCap(uint256 wouldSpend, uint256 dailyCap);
    error SlippageExceeded(uint256 amountOut, uint256 minAmountOut);
    error NotPending(uint256 pendingId);
    error AlreadyRegistered();
    error BudgetTouched(uint256 balance, uint256 budget);
    error ExceedsBudget(uint256 amount, uint256 budget);
    error ExceedsBudgetCap(uint256 wouldBe, uint256 budgetCap);
    error ExceedsMaxCharge(uint256 amount, uint256 maxChargePerCycle);
    error ExceedsDailyCharge(uint256 wouldBe, uint256 maxChargePerDay);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    constructor(
        IPoolManager _poolManager,
        MonetaHook _hook,
        IIdentityRegistry _identityRegistry,
        address _owner,
        address _agent,
        IERC20 _budgetToken
    ) {
        budgetToken = _budgetToken;
        poolManager = _poolManager;
        hook = _hook;
        identityRegistry = _identityRegistry;
        owner = _owner;
        agent = _agent;
        emit OwnerSet(_owner);
        emit AgentSet(_agent);
    }

    // ------------------------------------------------------------------ owner

    function setAgent(address _agent) external onlyOwner {
        agent = _agent;
        emit AgentSet(_agent);
    }

    function setOwner(address _owner) external onlyOwner {
        owner = _owner;
        emit OwnerSet(_owner);
    }

    function setLimits(address token, Limits calldata l) external onlyOwner {
        limits[token] = l;
        emit LimitsSet(token, l);
    }

    function setPoolAllowed(PoolKey calldata key, bool allowed) external onlyOwner {
        PoolId id = key.toId();
        allowedPool[id] = allowed;
        emit PoolAllowed(id, allowed);
    }

    /// @notice Mint the agent's ERC-8004 identity to this vault and link it in the hook.
    function registerIdentity(string calldata agentURI) external onlyOwner {
        if (registered) revert AlreadyRegistered();
        uint256 id = identityRegistry.register(agentURI);
        registered = true;
        agentId = id;
        hook.linkAgent(id);
        emit IdentityRegistered(id, agentURI);
    }

    function setAgentURI(string calldata agentURI) external onlyOwner {
        identityRegistry.setAgentURI(agentId, agentURI);
    }

    function setMaxImpactBps(uint16 maxImpactBps) external onlyOwner {
        hook.setMaxImpactBps(maxImpactBps);
    }

    function approveTrade(uint256 pendingId) external onlyOwner returns (uint256 amountOut) {
        PendingTrade storage p = _pending[pendingId];
        if (p.status != Status.Pending) revert NotPending(pendingId);
        p.status = Status.Executed;
        address tokenIn = _tokenIn(p.key, p.zeroForOne);
        _consumeDaily(tokenIn, p.amountIn);
        emit TradeApproved(pendingId);
        amountOut = _executeSwap(p.key, p.zeroForOne, p.amountIn, p.minAmountOut);
    }

    function rejectTrade(uint256 pendingId) external onlyOwner {
        PendingTrade storage p = _pending[pendingId];
        if (p.status != Status.Pending) revert NotPending(pendingId);
        p.status = Status.Rejected;
        emit TradeRejected(pendingId);
    }

    /// @notice Withdraw anything. Withdrawing budget tokens below the reserved budget shrinks the budget.
    function withdraw(address token, address to, uint256 amount) external onlyOwner {
        IERC20(token).safeTransfer(to, amount);
        emit Withdrawn(token, to, amount);
        if (token == address(budgetToken)) {
            uint256 bal = budgetToken.balanceOf(address(this));
            if (bal < budget) {
                emit BudgetReleased(budget - bal, bal);
                budget = bal;
            }
        }
    }

    function setBudgetTerms(uint256 _budgetCap, uint256 _maxChargePerCycle) external onlyOwner {
        budgetCap = _budgetCap;
        maxChargePerCycle = _maxChargePerCycle;
        emit BudgetTermsSet(_budgetCap, _maxChargePerCycle);
    }

    function setMaxChargePerDay(uint256 _maxChargePerDay) external onlyOwner {
        maxChargePerDay = _maxChargePerDay;
        emit DailyChargeCapSet(_maxChargePerDay);
    }

    /// @notice Move capital into the operating budget.
    function allocateBudget(uint256 amount) external onlyOwner {
        budget += amount;
        _checkBudgetBacked();
        emit BudgetAllocated(amount, budget);
    }

    /// @notice Move unused budget back to capital (then `withdraw` to take it out).
    function releaseBudget(uint256 amount) external onlyOwner {
        if (amount > budget) revert ExceedsBudget(amount, budget);
        budget -= amount;
        emit BudgetReleased(amount, budget);
    }

    // ------------------------------------------------------------------ agent

    /// @notice Exact-input swap inside the owner's limits. Large trades are queued for the owner.
    /// @return amountOut 0 when queued
    /// @return pendingId type(uint256).max when executed right away
    function swap(PoolKey calldata key, bool zeroForOne, uint128 amountIn, uint128 minAmountOut)
        external
        onlyAgent
        returns (uint256 amountOut, uint256 pendingId)
    {
        if (!allowedPool[key.toId()]) revert PoolNotAllowed();
        address tokenIn = _tokenIn(key, zeroForOne);
        Limits memory l = limits[tokenIn];
        if (l.maxPerTrade == 0) revert TokenNotAllowed(tokenIn);
        if (amountIn > l.maxPerTrade) revert ExceedsMaxPerTrade(amountIn, l.maxPerTrade);

        if (l.approvalAbove != 0 && amountIn > l.approvalAbove) {
            uint256 wouldSpend = spent[tokenIn][_today()] + amountIn;
            if (wouldSpend > l.dailyCap) revert ExceedsDailyCap(wouldSpend, l.dailyCap);
            pendingId = _pending.length;
            _pending.push(PendingTrade(key, zeroForOne, amountIn, minAmountOut, uint64(block.timestamp), Status.Pending));
            emit TradeQueued(pendingId, key.toId(), zeroForOne, amountIn);
            return (0, pendingId);
        }

        _consumeDaily(tokenIn, amountIn);
        amountOut = _executeSwap(key, zeroForOne, amountIn, minAmountOut);
        pendingId = type(uint256).max;
    }

    /// @notice Reimburse the agent, out of the operating budget, for the opinions it bought this cycle. The agent pays
    ///         each seat of its investment team per call over x402; `receiptHash` commits to that cycle's receipt,
    ///         which lists every x402 settlement. The owner's caps bound what one cycle can take.
    function payCycle(uint256 amount, bytes32 receiptHash) external onlyAgent {
        if (amount > maxChargePerCycle) revert ExceedsMaxCharge(amount, maxChargePerCycle);
        if (amount > budget) revert ExceedsBudget(amount, budget);
        uint256 day = _today();
        uint256 wouldBe = chargedOn[day] + amount;
        if (wouldBe > maxChargePerDay) revert ExceedsDailyCharge(wouldBe, maxChargePerDay);
        chargedOn[day] = wouldBe;
        budget -= amount;
        totalCharged += amount;
        budgetToken.safeTransfer(msg.sender, amount);
        emit CyclePaid(amount, receiptHash, budget);
    }

    /// @notice Top up the budget from capital, typically with realized profit, never above the owner's cap.
    function refillBudget(uint256 amount) external onlyAgent {
        uint256 wouldBe = budget + amount;
        if (wouldBe > budgetCap) revert ExceedsBudgetCap(wouldBe, budgetCap);
        budget = wouldBe;
        _checkBudgetBacked();
        emit BudgetRefilled(amount, budget);
    }

    function modifyLiquidity(PoolKey calldata key, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)
        external
        onlyAgent
        returns (int128 amount0, int128 amount1)
    {
        if (!allowedPool[key.toId()]) revert PoolNotAllowed();
        bytes memory res = poolManager.unlock(
            abi.encode(Action.ModifyLiquidity, abi.encode(key, ModifyLiquidityParams(tickLower, tickUpper, liquidityDelta, salt)))
        );
        (amount0, amount1) = abi.decode(res, (int128, int128));
        _checkBudgetBacked();
        emit LiquidityChanged(key.toId(), liquidityDelta, amount0, amount1);
    }

    // ------------------------------------------------------------------ views

    function pendingCount() external view returns (uint256) {
        return _pending.length;
    }

    function pendingTrade(uint256 id) external view returns (PendingTrade memory) {
        return _pending[id];
    }

    function spentToday(address token) external view returns (uint256) {
        return spent[token][_today()];
    }

    function chargedToday() external view returns (uint256) {
        return chargedOn[_today()];
    }

    // ------------------------------------------------------------------ v4

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (Action action, bytes memory payload) = abi.decode(data, (Action, bytes));

        if (action == Action.Swap) {
            (PoolKey memory key, bool zeroForOne, uint128 amountIn, uint128 minAmountOut) =
                abi.decode(payload, (PoolKey, bool, uint128, uint128));
            BalanceDelta d = poolManager.swap(
                key,
                SwapParams({
                    zeroForOne: zeroForOne,
                    amountSpecified: -int256(uint256(amountIn)),
                    sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
                }),
                ""
            );
            _settleOrTake(key.currency0, d.amount0());
            _settleOrTake(key.currency1, d.amount1());
            int128 out = zeroForOne ? d.amount1() : d.amount0();
            uint256 amountOut = out > 0 ? uint256(uint128(out)) : 0;
            if (amountOut < minAmountOut) revert SlippageExceeded(amountOut, minAmountOut);
            return abi.encode(amountOut);
        }

        (PoolKey memory lkey, ModifyLiquidityParams memory params) = abi.decode(payload, (PoolKey, ModifyLiquidityParams));
        (BalanceDelta callerDelta,) = poolManager.modifyLiquidity(lkey, params, "");
        _settleOrTake(lkey.currency0, callerDelta.amount0());
        _settleOrTake(lkey.currency1, callerDelta.amount1());
        return abi.encode(callerDelta.amount0(), callerDelta.amount1());
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }

    // ------------------------------------------------------------------ internals

    function _executeSwap(PoolKey memory key, bool zeroForOne, uint128 amountIn, uint128 minAmountOut)
        internal
        returns (uint256 amountOut)
    {
        bytes memory res = poolManager.unlock(abi.encode(Action.Swap, abi.encode(key, zeroForOne, amountIn, minAmountOut)));
        amountOut = abi.decode(res, (uint256));
        _checkBudgetBacked();
        emit TradeExecuted(key.toId(), zeroForOne, amountIn, amountOut);
    }

    /// @dev Capital and budget share one token balance; no trade or deposit may eat into the budget.
    function _checkBudgetBacked() internal view {
        uint256 bal = budgetToken.balanceOf(address(this));
        if (bal < budget) revert BudgetTouched(bal, budget);
    }

    function _settleOrTake(Currency currency, int128 amount) internal {
        if (amount < 0) currency.settle(poolManager, address(this), uint256(uint128(-amount)), false);
        else if (amount > 0) currency.take(poolManager, address(this), uint256(uint128(amount)), false);
    }

    function _consumeDaily(address token, uint256 amount) internal {
        uint256 day = _today();
        uint256 wouldSpend = spent[token][day] + amount;
        uint256 cap = limits[token].dailyCap;
        if (wouldSpend > cap) revert ExceedsDailyCap(wouldSpend, cap);
        spent[token][day] = wouldSpend;
    }

    function _tokenIn(PoolKey memory key, bool zeroForOne) internal pure returns (address) {
        return Currency.unwrap(zeroForOne ? key.currency0 : key.currency1);
    }

    function _today() internal view returns (uint256) {
        return block.timestamp / 1 days;
    }
}
