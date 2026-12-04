// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {MonetaHook} from "../src/MonetaHook.sol";
import {MonetaVault, IIdentityRegistry} from "../src/MonetaVault.sol";

interface IAggregatorV3 {
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

/// Deploys MonetaHook + a dynamic-fee pool of mUSD against the network's volatile asset + a MonetaVault,
/// and registers the vault in the official ERC-8004 IdentityRegistry.
///   Hedera testnet (296): mUSD/mHBAR. Reuses the PoolManager we deployed (no official v4 there) and the spike tokens.
///   Ethereum Sepolia (11155111): mUSD/mETH on Uniswap's official PoolManager, opened at Chainlink's ETH/USD price.
contract Deploy is Script {
    // Same address on every chain where the 8004 team deployed (testnets).
    address constant IDENTITY_REGISTRY = 0x8004A818BFB912233c491871b3d84c89A494BD9e;
    address constant CHAINLINK_ETH_USD_SEPOLIA = 0x694AA1769357215DE4FAC081bf1f309aDC325306;
    int24 constant SPACING = 60;
    uint256 constant Q96 = 1 << 96;
    uint256 constant Q192 = 1 << 192;
    uint256 constant USD_DECIMALS = 6;
    uint256 constant POOL_DEPTH_USD = 50_000; // per side of the deployer's full-range position

    struct Net {
        string name;
        IPoolManager manager;
        MockERC20 musd;
        MockERC20 asset;
        string symbol;
        uint8 assetDecimals;
        uint256 priceE8; // USD per 1 asset, 8 decimals
    }

    function _network() internal returns (Net memory n) {
        if (block.chainid == 296) {
            n.name = "hedera-testnet";
            n.manager = IPoolManager(0x534e6C40D12df26E6944d6e0ca9970C983eD2210);
            n.musd = MockERC20(0x032150D1A97B9e172e744eF88D3a56c29A8a677D);
            n.asset = MockERC20(0xBB39Ced367E30C46ab2B4a84ad177808B2882d80);
            n.symbol = "HBAR";
            n.assetDecimals = 8;
            n.priceE8 = 0.25e8; // the keeper aligns it to the mirror node rate afterwards
        } else if (block.chainid == 11155111) {
            n.name = "sepolia";
            n.manager = IPoolManager(0xE03A1074c86CFeDd5C142C4F04F1a1536e203543); // official Uniswap v4
            n.musd = new MockERC20("Moneta Test USD", "mUSD", 6);
            n.asset = new MockERC20("Moneta Test ETH", "mETH", 18);
            n.symbol = "ETH";
            n.assetDecimals = 18;
            (, int256 answer,,,) = IAggregatorV3(CHAINLINK_ETH_USD_SEPOLIA).latestRoundData();
            n.priceE8 = uint256(answer);
        } else {
            revert("unsupported chain");
        }
    }

    /// Raw asset units worth `usd` dollars.
    function _assetFor(Net memory n, uint256 usd) internal pure returns (uint256) {
        return FullMath.mulDiv(usd * 1e8, 10 ** n.assetDecimals, n.priceE8);
    }

    /// sqrtPriceX96 of token1/token0 in raw units at n.priceE8.
    function _sqrtPrice(Net memory n, bool musdIs0) internal pure returns (uint160) {
        uint256 scale = 1e8 * 10 ** (n.assetDecimals - USD_DECIMALS);
        uint256 rawX192 = musdIs0 ? FullMath.mulDiv(scale, Q192, n.priceE8) : FullMath.mulDiv(n.priceE8, Q192, scale);
        return uint160(Math.sqrt(rawX192));
    }

    /// Full-range liquidity that holds `usd` dollars on each side at sqrtPriceX96.
    function _liquidityFor(uint256 usd, uint160 sqrtP, bool musdIs0) internal pure returns (uint128) {
        uint256 usdRaw = usd * 10 ** USD_DECIMALS;
        return uint128(musdIs0 ? FullMath.mulDiv(usdRaw, sqrtP, Q96) : FullMath.mulDiv(usdRaw, Q96, sqrtP));
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        address agent = vm.envOr("AGENT_ADDRESS", me);

        uint160 flags = uint160(
            Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG
                | Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG
        );

        vm.startBroadcast(pk);
        Net memory n = _network();

        bytes memory args = abi.encode(n.manager, IDENTITY_REGISTRY, me);
        (address hookAddr, bytes32 salt) = HookMiner.find(CREATE2_FACTORY, flags, type(MonetaHook).creationCode, args);
        MonetaHook hook = new MonetaHook{salt: salt}(n.manager, IERC721(IDENTITY_REGISTRY), me);
        require(address(hook) == hookAddr, "hook address mismatch");

        bool musdIs0 = address(n.musd) < address(n.asset);
        PoolKey memory key = musdIs0
            ? PoolKey(Currency.wrap(address(n.musd)), Currency.wrap(address(n.asset)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SPACING, hook)
            : PoolKey(Currency.wrap(address(n.asset)), Currency.wrap(address(n.musd)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SPACING, hook);
        uint160 sqrtP = _sqrtPrice(n, musdIs0);

        hook.setPoolConfig(
            key,
            MonetaHook.PoolConfig({
                baseFee: 3000, // 0.30%
                identityDiscount: 1000, // -0.10% with an ERC-8004 identity
                volumeDiscount: 500, // -0.05% after 1,000 USD of volume
                liquidityDiscount: 1000, // -0.10% with committed full-range liquidity
                minFee: 600, // 0.06% floor
                defaultMaxImpactBps: 100, // agents can't move the price more than 1% in one swap
                minLiquidityAge: 10 minutes, // short for the demo
                volumeThreshold: uint128(musdIs0 ? 1_000 * 10 ** USD_DECIMALS : _assetFor(n, 1_000)), // token0 units
                liquidityThreshold: _liquidityFor(250, sqrtP, musdIs0) // ~500 USD of full-range liquidity
            })
        );
        n.manager.initialize(key, sqrtP);

        // Deep full-range liquidity from the deployer: POOL_DEPTH_USD on each side.
        n.musd.mint(me, 2 * POOL_DEPTH_USD * 10 ** USD_DECIMALS);
        n.asset.mint(me, _assetFor(n, 2 * POOL_DEPTH_USD));
        PoolModifyLiquidityTest lpRouter = new PoolModifyLiquidityTest(n.manager);
        n.musd.approve(address(lpRouter), type(uint256).max);
        n.asset.approve(address(lpRouter), type(uint256).max);
        lpRouter.modifyLiquidity(
            key,
            ModifyLiquidityParams(
                TickMath.minUsableTick(SPACING),
                TickMath.maxUsableTick(SPACING),
                int256(uint256(_liquidityFor(POOL_DEPTH_USD, sqrtP, musdIs0))),
                bytes32(0)
            ),
            ""
        );

        // The owner's portfolio: 5,000 USD in cash and ~1,000 USD in the asset. Limits get replaced by the profile.
        MonetaVault vault = new MonetaVault(
            n.manager, hook, IIdentityRegistry(IDENTITY_REGISTRY), me, agent, IERC20(address(n.musd)), vm.envOr("TREASURY_ADDRESS", me)
        );
        n.musd.mint(address(vault), 5_000 * 10 ** USD_DECIMALS);
        n.asset.mint(address(vault), _assetFor(n, 1_000));
        vault.setPoolAllowed(key, true);
        vault.setLimits(
            address(n.musd), MonetaVault.Limits({maxPerTrade: 500e6, dailyCap: 2_000e6, approvalAbove: 200e6})
        );
        vault.setLimits(
            address(n.asset),
            MonetaVault.Limits({
                maxPerTrade: uint128(_assetFor(n, 500)),
                dailyCap: uint128(_assetFor(n, 2_000)),
                approvalAbove: uint128(_assetFor(n, 200))
            })
        );
        vault.registerIdentity("https://moneta.local/agents/investor.json");
        vm.stopBroadcast();

        string memory o = "deploy";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "poolManager", address(n.manager));
        vm.serializeAddress(o, "identityRegistry", IDENTITY_REGISTRY);
        vm.serializeAddress(o, "mUSD", address(n.musd));
        vm.serializeAddress(o, "asset", address(n.asset));
        vm.serializeString(o, "assetSymbol", n.symbol);
        vm.serializeUint(o, "assetDecimals", n.assetDecimals);
        vm.serializeAddress(o, "token0", Currency.unwrap(key.currency0));
        vm.serializeAddress(o, "token1", Currency.unwrap(key.currency1));
        vm.serializeAddress(o, "hook", address(hook));
        vm.serializeAddress(o, "lpRouter", address(lpRouter));
        vm.serializeUint(o, "agentId", vault.agentId());
        vm.serializeAddress(o, "agent", agent);
        string memory json = vm.serializeAddress(o, "vault", address(vault));
        vm.writeJson(json, string.concat("./deployments/", n.name, ".json"));

        console2.log("network", n.name);
        console2.log("hook", address(hook));
        console2.log("vault", address(vault));
        console2.log("agentId", vault.agentId());
        console2.log("priceE8", n.priceE8);
    }
}
