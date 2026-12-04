// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {MonetaHook} from "../src/MonetaHook.sol";
import {MonetaVault, IIdentityRegistry} from "../src/MonetaVault.sol";

/// Deploys MonetaHook + a dynamic-fee mUSD/mHBAR pool + a MonetaVault, and registers the vault in the
/// official ERC-8004 IdentityRegistry.
///   Hedera testnet (296): reuses the PoolManager we deployed (no official v4 there) and the spike tokens.
///   Ethereum Sepolia (11155111): uses Uniswap's official PoolManager and deploys fresh test tokens.
contract Deploy is Script {
    // Same address on every chain where the 8004 team deployed (testnets).
    address constant IDENTITY_REGISTRY = 0x8004A818BFB912233c491871b3d84c89A494BD9e;
    int24 constant SPACING = 60;
    // 1 mUSD = 4 mHBAR. Raw price token1/token0 is 400 if mUSD is token0, 1/400 otherwise.
    uint160 constant SQRT_PRICE_MUSD_TOKEN0 = 1584563250285286751870879006720; // 20 * 2^96
    uint160 constant SQRT_PRICE_MHBAR_TOKEN0 = 3961408125713216879677197516; // 2^96 / 20

    struct Net {
        string name;
        IPoolManager manager;
        MockERC20 musd;
        MockERC20 mhbar;
    }

    function _network() internal returns (Net memory n) {
        if (block.chainid == 296) {
            n.name = "hedera-testnet";
            n.manager = IPoolManager(0x534e6C40D12df26E6944d6e0ca9970C983eD2210);
            n.musd = MockERC20(0x032150D1A97B9e172e744eF88D3a56c29A8a677D);
            n.mhbar = MockERC20(0xBB39Ced367E30C46ab2B4a84ad177808B2882d80);
        } else if (block.chainid == 11155111) {
            n.name = "sepolia";
            n.manager = IPoolManager(0xE03A1074c86CFeDd5C142C4F04F1a1536e203543); // official Uniswap v4
            n.musd = new MockERC20("Moneta Test USD", "mUSD", 6);
            n.mhbar = new MockERC20("Moneta Test HBAR", "mHBAR", 8);
        } else {
            revert("unsupported chain");
        }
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

        bool musdIs0 = address(n.musd) < address(n.mhbar);
        PoolKey memory key = musdIs0
            ? PoolKey(Currency.wrap(address(n.musd)), Currency.wrap(address(n.mhbar)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SPACING, hook)
            : PoolKey(Currency.wrap(address(n.mhbar)), Currency.wrap(address(n.musd)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SPACING, hook);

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
                volumeThreshold: musdIs0 ? 1_000e6 : 4_000e8, // token0 units
                liquidityThreshold: 1e10 // ~500 USD of full-range liquidity at this price
            })
        );
        n.manager.initialize(key, musdIs0 ? SQRT_PRICE_MUSD_TOKEN0 : SQRT_PRICE_MHBAR_TOKEN0);

        // Deep full-range liquidity from the deployer (~100k mUSD + 400k mHBAR).
        n.musd.mint(me, 1_000_000e6);
        n.mhbar.mint(me, 4_000_000e8);
        PoolModifyLiquidityTest lpRouter = new PoolModifyLiquidityTest(n.manager);
        n.musd.approve(address(lpRouter), type(uint256).max);
        n.mhbar.approve(address(lpRouter), type(uint256).max);
        lpRouter.modifyLiquidity(
            key,
            ModifyLiquidityParams(TickMath.minUsableTick(SPACING), TickMath.maxUsableTick(SPACING), 2e12, bytes32(0)),
            ""
        );

        MonetaVault vault = new MonetaVault(n.manager, hook, IIdentityRegistry(IDENTITY_REGISTRY), me, agent);
        n.musd.mint(address(vault), 5_000e6);
        n.mhbar.mint(address(vault), 20_000e8);
        vault.setPoolAllowed(key, true);
        vault.setLimits(
            address(n.musd), MonetaVault.Limits({maxPerTrade: 500e6, dailyCap: 2_000e6, approvalAbove: 200e6})
        );
        vault.setLimits(
            address(n.mhbar), MonetaVault.Limits({maxPerTrade: 2_000e8, dailyCap: 8_000e8, approvalAbove: 800e8})
        );
        vault.registerIdentity("https://moneta.local/agents/inversor.json");
        vm.stopBroadcast();

        string memory o = "deploy";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "poolManager", address(n.manager));
        vm.serializeAddress(o, "identityRegistry", IDENTITY_REGISTRY);
        vm.serializeAddress(o, "mUSD", address(n.musd));
        vm.serializeAddress(o, "mHBAR", address(n.mhbar));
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
    }
}
