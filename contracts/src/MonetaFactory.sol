// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MonetaHook} from "./MonetaHook.sol";
import {MonetaVault, IIdentityRegistry} from "./MonetaVault.sol";

/// @title MonetaFactory
/// @notice Creates an owner's investor agent in one transaction: a MonetaVault wired to Moneta's pool, the limits
/// that came out of the owner's profile, the operating budget, and an ERC-8004 identity owned by the vault.
/// The owner's deposit is split into capital and budget; a flat creation fee goes to Moneta's treasury.
/// The owner's choices (profile answers, team, tier, pace, ENS label) travel in the event, so Moneta's runner
/// and the ENS naming are driven by chain data alone.
contract MonetaFactory {
    using SafeERC20 for IERC20;

    uint256 public constant DAILY_CHARGE_CYCLES = 4;

    struct Terms {
        MonetaVault.Limits usdLimits;
        MonetaVault.Limits assetLimits;
        uint16 maxImpactBps;
        uint256 budgetCap;
        uint256 maxChargePerCycle;
    }

    IPoolManager public immutable poolManager;
    MonetaHook public immutable hook;
    IIdentityRegistry public immutable identityRegistry;
    IERC20 public immutable usd;
    address public immutable asset;
    address public immutable treasury;
    address public immutable runner;
    uint256 public immutable creationFee;
    PoolKey public poolKey;

    mapping(address => address[]) internal _vaultsOf;
    address[] public allVaults;

    event VaultCreated(
        address indexed owner,
        address indexed vault,
        uint256 indexed agentId,
        string label,
        uint256 capital,
        uint256 budget,
        string config
    );

    error BudgetAboveCap(uint256 budget, uint256 cap);
    error EmptyLabel();

    constructor(
        IPoolManager _poolManager,
        MonetaHook _hook,
        IIdentityRegistry _identityRegistry,
        PoolKey memory _poolKey,
        IERC20 _usd,
        address _treasury,
        address _runner,
        uint256 _creationFee
    ) {
        poolManager = _poolManager;
        hook = _hook;
        identityRegistry = _identityRegistry;
        poolKey = _poolKey;
        usd = _usd;
        address c0 = Currency.unwrap(_poolKey.currency0);
        asset = c0 == address(_usd) ? Currency.unwrap(_poolKey.currency1) : c0;
        treasury = _treasury;
        runner = _runner;
        creationFee = _creationFee;
    }

    /// @param terms Limits and budget terms computed from the owner's profile.
    /// @param capital USD the agent may invest.
    /// @param budget USD set aside to pay for cycles; must fit under terms.budgetCap.
    /// @param label The ENS label the owner asked for (<label>.moneta.eth).
    /// @param agentURI ERC-8004 registration file for the new identity.
    /// @param config The owner's choices as JSON (answers, team, tier, pace), for the runner.
    function createVault(
        Terms calldata terms,
        uint256 capital,
        uint256 budget,
        string calldata label,
        string calldata agentURI,
        string calldata config
    ) external returns (MonetaVault vault, uint256 agentId) {
        if (bytes(label).length == 0) revert EmptyLabel();
        if (budget > terms.budgetCap) revert BudgetAboveCap(budget, terms.budgetCap);

        vault = new MonetaVault(poolManager, hook, identityRegistry, address(this), runner, usd);
        if (creationFee > 0) usd.safeTransferFrom(msg.sender, treasury, creationFee);
        usd.safeTransferFrom(msg.sender, address(vault), capital + budget);

        PoolKey memory key = poolKey;
        vault.setPoolAllowed(key, true);
        vault.setLimits(address(usd), terms.usdLimits);
        vault.setLimits(asset, terms.assetLimits);
        vault.setMaxImpactBps(terms.maxImpactBps);
        vault.setBudgetTerms(terms.budgetCap, terms.maxChargePerCycle);
        // A day of reimbursements is capped at four full cycles: enough for a busy day, a hard stop for a stolen key.
        vault.setMaxChargePerDay(terms.maxChargePerCycle * DAILY_CHARGE_CYCLES);
        if (budget > 0) vault.allocateBudget(budget);
        vault.registerIdentity(agentURI);
        agentId = vault.agentId();
        vault.setOwner(msg.sender);

        _vaultsOf[msg.sender].push(address(vault));
        allVaults.push(address(vault));
        emit VaultCreated(msg.sender, address(vault), agentId, label, capital, budget, config);
    }

    function vaultsOf(address owner) external view returns (address[] memory) {
        return _vaultsOf[owner];
    }

    function vaultCount() external view returns (uint256) {
        return allVaults.length;
    }
}
