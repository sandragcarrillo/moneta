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

    address public owner;
    address public agent;
    bool public registered;
    uint256 public agentId;

    mapping(address token => Limits) public limits;
    mapping(address token => mapping(uint256 day => uint256)) public spent;
    mapping(PoolId => bool) public allowedPool;
    PendingTrade[] internal _pending;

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
        address _agent
    ) {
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

    function withdraw(address token, address to, uint256 amount) external onlyOwner {
        IERC20(token).safeTransfer(to, amount);
        emit Withdrawn(token, to, amount);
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
        emit TradeExecuted(key.toId(), zeroForOne, amountIn, amountOut);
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
