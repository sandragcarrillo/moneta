// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseHook} from "@openzeppelin/uniswap-hooks/base/BaseHook.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

/// @title MonetaHook
/// @notice Prices swaps by conduct. Agents that carry an ERC-8004 identity, trade with volume and keep
/// full-range liquidity committed to the pool pay a lower LP fee. The thesis: declared, auditable agent
/// flow (DCA, rebalancing) is less toxic for LPs than anonymous flow, and an agent that is also an LP has
/// skin in the game. The hook also enforces a per-agent price-impact guardrail inside the pool.
/// @dev Open to any pool: whoever configures an unconfigured pool becomes its admin and is the only one who can
/// change that pool's config afterwards, always inside the bounds below. There is no global owner.
/// The "agent" is the address that calls PoolManager (the `sender` hooks receive). Moneta vaults
/// unlock the PoolManager themselves, so `sender` is the vault that owns the ERC-8004 identity.
contract MonetaHook is BaseHook {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using LPFeeLibrary for uint24;

    struct PoolConfig {
        uint24 baseFee; // LP fee for anyone without an agent identity (hundredths of a bip)
        uint24 identityDiscount; // registered ERC-8004 agent
        uint24 volumeDiscount; // agent volume (token0) at or above volumeThreshold
        uint24 liquidityDiscount; // agent keeps committed full-range liquidity in this pool
        uint24 minFee; // floor, discounts never go below it
        uint16 defaultMaxImpactBps; // price-impact guardrail for agents, 0 disables
        uint32 minLiquidityAge; // seconds liquidity must stay before it counts
        uint128 volumeThreshold; // token0 units
        uint128 liquidityThreshold; // liquidity units
    }

    struct AgentStats {
        uint128 volume0;
        uint128 liquidity;
        uint64 liquiditySince;
        uint64 cooldownUntil;
    }

    struct AgentLink {
        bool linked;
        uint256 agentId;
    }

    /// @dev keccak256("moneta.hook.priceBefore")
    uint256 private constant PRICE_BEFORE_SLOT = 0x390177a363f84b73b69645da120c36e916589f05f4668876b3d808603b7a1135;

    /// @notice Bounds every pool admin lives inside: at most a 10% LP fee, a 100% impact guardrail, 30 days of age.
    uint24 public constant MAX_BASE_FEE = 100_000;
    uint16 public constant MAX_IMPACT_BPS = 10_000;
    uint32 public constant MAX_LIQUIDITY_AGE = 30 days;

    IERC721 public immutable identityRegistry;

    mapping(PoolId => PoolConfig) public poolConfig;
    mapping(PoolId => bool) public configured;
    mapping(PoolId => address) public poolAdmin;
    mapping(address => AgentLink) public agentLink;
    mapping(address => uint16) public maxImpactBpsOf;
    mapping(PoolId => mapping(address => AgentStats)) public stats;

    event PoolConfigured(PoolId indexed poolId, PoolConfig config);
    event PoolAdminSet(PoolId indexed poolId, address indexed admin);
    event AgentLinked(address indexed agent, uint256 indexed agentId);
    event MaxImpactSet(address indexed agent, uint16 maxImpactBps);
    event FeeApplied(PoolId indexed poolId, address indexed agent, uint256 agentId, uint24 fee);
    event VolumeRecorded(PoolId indexed poolId, address indexed agent, uint128 volume0, uint128 totalVolume0);
    event LiquidityCommitted(PoolId indexed poolId, address indexed agent, uint128 liquidity, uint64 since);
    event LiquidityWithdrawn(PoolId indexed poolId, address indexed agent, uint128 liquidity, uint64 cooldownUntil);

    error NotAgentOwner();
    error PoolNotConfigured();
    error MustBeDynamicFee();
    error InvalidConfig();
    error NotPoolAdmin();
    error WrongHook();
    error PriceImpactTooHigh(uint256 impactBps, uint256 maxImpactBps);

    constructor(IPoolManager _poolManager, IERC721 _identityRegistry) BaseHook(_poolManager) {
        identityRegistry = _identityRegistry;
    }

    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: true,
            afterInitialize: false,
            beforeAddLiquidity: false,
            afterAddLiquidity: true,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: true,
            beforeSwap: true,
            afterSwap: true,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    // ------------------------------------------------------------------ pool admins

    /// @notice Configure a pool that uses this hook. The first caller for a pool becomes its admin; after that only the
    /// admin can change it. Configure before initializing: the pool cannot be initialized without a config.
    function setPoolConfig(PoolKey calldata key, PoolConfig calldata config) external {
        if (address(key.hooks) != address(this)) revert WrongHook();
        if (
            config.baseFee > MAX_BASE_FEE || config.minFee > config.baseFee || config.defaultMaxImpactBps > MAX_IMPACT_BPS
                || config.minLiquidityAge > MAX_LIQUIDITY_AGE
        ) revert InvalidConfig();
        PoolId id = key.toId();
        address admin = poolAdmin[id];
        if (admin == address(0)) {
            poolAdmin[id] = msg.sender;
            emit PoolAdminSet(id, msg.sender);
        } else if (admin != msg.sender) {
            revert NotPoolAdmin();
        }
        poolConfig[id] = config;
        configured[id] = true;
        emit PoolConfigured(id, config);
    }

    /// @notice Hand a pool's admin role to another address (a multisig, a DAO). address(0) is refused.
    function setPoolAdmin(PoolKey calldata key, address newAdmin) external {
        PoolId id = key.toId();
        if (poolAdmin[id] != msg.sender) revert NotPoolAdmin();
        if (newAdmin == address(0)) revert InvalidConfig();
        poolAdmin[id] = newAdmin;
        emit PoolAdminSet(id, newAdmin);
    }

    // ------------------------------------------------------------------ agents

    /// @notice Link the caller to an ERC-8004 identity it owns. The caller is the address that will swap.
    function linkAgent(uint256 agentId) external {
        if (identityRegistry.ownerOf(agentId) != msg.sender) revert NotAgentOwner();
        agentLink[msg.sender] = AgentLink(true, agentId);
        emit AgentLinked(msg.sender, agentId);
    }

    /// @notice An agent can tighten (or relax) its own price-impact guardrail. 0 = use the pool default.
    function setMaxImpactBps(uint16 maxImpactBps) external {
        maxImpactBpsOf[msg.sender] = maxImpactBps;
        emit MaxImpactSet(msg.sender, maxImpactBps);
    }

    function isAgent(address trader) public view returns (bool) {
        AgentLink memory l = agentLink[trader];
        if (!l.linked) return false;
        try identityRegistry.ownerOf(l.agentId) returns (address o) {
            return o == trader;
        } catch {
            return false;
        }
    }

    /// @notice The LP fee `trader` would pay right now in this pool.
    function quoteFee(PoolKey calldata key, address trader) public view returns (uint24) {
        return _quoteFee(key.toId(), trader, isAgent(trader));
    }

    function liquidityCounts(PoolKey calldata key, address trader) external view returns (bool) {
        PoolId id = key.toId();
        return _liquidityCounts(poolConfig[id], stats[id][trader]);
    }

    // ------------------------------------------------------------------ hooks

    function _beforeInitialize(address, PoolKey calldata key, uint160) internal view override returns (bytes4) {
        if (!key.fee.isDynamicFee()) revert MustBeDynamicFee();
        if (!configured[key.toId()]) revert PoolNotConfigured();
        return this.beforeInitialize.selector;
    }

    function _beforeSwap(address sender, PoolKey calldata key, SwapParams calldata, bytes calldata)
        internal
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        bool agent = isAgent(sender);
        uint24 fee = _quoteFee(id, sender, agent);
        if (agent) {
            (uint160 sqrtPriceX96,,,) = poolManager.getSlot0(id);
            assembly ("memory-safe") {
                tstore(PRICE_BEFORE_SLOT, sqrtPriceX96)
            }
            emit FeeApplied(id, sender, agentLink[sender].agentId, fee);
        }
        return (this.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function _afterSwap(address sender, PoolKey calldata key, SwapParams calldata, BalanceDelta delta, bytes calldata)
        internal
        override
        returns (bytes4, int128)
    {
        uint160 before;
        assembly ("memory-safe") {
            before := tload(PRICE_BEFORE_SLOT)
            tstore(PRICE_BEFORE_SLOT, 0)
        }
        // Only agents had their price recorded in beforeSwap.
        if (before == 0) return (this.afterSwap.selector, 0);

        PoolId id = key.toId();
        int128 a0 = delta.amount0();
        uint128 volume = uint128(a0 < 0 ? -a0 : a0);
        AgentStats storage s = stats[id][sender];
        s.volume0 += volume;
        emit VolumeRecorded(id, sender, volume, s.volume0);

        uint256 maxBps = maxImpactBpsOf[sender];
        if (maxBps == 0) maxBps = poolConfig[id].defaultMaxImpactBps;
        if (maxBps != 0) {
            (uint160 afterPrice,,,) = poolManager.getSlot0(id);
            uint256 impact = _impactBps(before, afterPrice);
            if (impact > maxBps) revert PriceImpactTooHigh(impact, maxBps);
        }
        return (this.afterSwap.selector, 0);
    }

    function _afterAddLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata params,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) internal override returns (bytes4, BalanceDelta) {
        if (params.liquidityDelta > 0 && _isFullRange(key, params) && isAgent(sender)) {
            PoolId id = key.toId();
            AgentStats storage s = stats[id][sender];
            if (s.liquidity == 0) s.liquiditySince = uint64(block.timestamp);
            s.liquidity += uint128(uint256(params.liquidityDelta));
            emit LiquidityCommitted(id, sender, s.liquidity, s.liquiditySince);
        }
        return (this.afterAddLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);
    }

    function _afterRemoveLiquidity(
        address sender,
        PoolKey calldata key,
        ModifyLiquidityParams calldata params,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) internal override returns (bytes4, BalanceDelta) {
        if (params.liquidityDelta < 0 && _isFullRange(key, params)) {
            PoolId id = key.toId();
            AgentStats storage s = stats[id][sender];
            if (s.liquidity > 0) {
                uint128 removed = uint128(uint256(-params.liquidityDelta));
                if (removed > s.liquidity) removed = s.liquidity;
                s.liquidity -= removed;
                PoolConfig memory c = poolConfig[id];
                // Pulling liquidity before it matured costs the discount for another full period.
                if (block.timestamp < uint256(s.liquiditySince) + c.minLiquidityAge) {
                    s.cooldownUntil = uint64(block.timestamp + c.minLiquidityAge);
                }
                if (s.liquidity == 0) s.liquiditySince = 0;
                emit LiquidityWithdrawn(id, sender, s.liquidity, s.cooldownUntil);
            }
        }
        return (this.afterRemoveLiquidity.selector, BalanceDeltaLibrary.ZERO_DELTA);
    }

    // ------------------------------------------------------------------ internals

    function _quoteFee(PoolId id, address trader, bool agent) internal view returns (uint24) {
        PoolConfig memory c = poolConfig[id];
        if (!agent) return c.baseFee;
        AgentStats memory s = stats[id][trader];
        uint256 discount = c.identityDiscount;
        if (s.volume0 >= c.volumeThreshold) discount += c.volumeDiscount;
        if (_liquidityCounts(c, s)) discount += c.liquidityDiscount;
        if (discount >= c.baseFee || c.baseFee - discount < c.minFee) return c.minFee;
        return uint24(c.baseFee - discount);
    }

    function _liquidityCounts(PoolConfig memory c, AgentStats memory s) internal view returns (bool) {
        return s.liquidity > 0 && s.liquidity >= c.liquidityThreshold
            && block.timestamp >= uint256(s.liquiditySince) + c.minLiquidityAge && block.timestamp >= s.cooldownUntil;
    }

    /// @dev Only full-range positions count as commitment: a far out-of-range sliver carries no risk.
    function _isFullRange(PoolKey calldata key, ModifyLiquidityParams calldata params) internal pure returns (bool) {
        return params.tickLower <= TickMath.minUsableTick(key.tickSpacing)
            && params.tickUpper >= TickMath.maxUsableTick(key.tickSpacing);
    }

    /// @dev |priceAfter / priceBefore - 1| in bps, from sqrt prices.
    function _impactBps(uint160 sqrtBefore, uint160 sqrtAfter) internal pure returns (uint256) {
        uint256 r = FullMath.mulDiv(sqrtAfter, 1e18, sqrtBefore);
        uint256 ratio = FullMath.mulDiv(r, r, 1e18);
        uint256 dev = ratio > 1e18 ? ratio - 1e18 : 1e18 - ratio;
        return (dev * 10_000) / 1e18;
    }
}
