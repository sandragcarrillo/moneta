// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {MonetaHook} from "../src/MonetaHook.sol";
import {MonetaVault, IIdentityRegistry} from "../src/MonetaVault.sol";

/// Deploys a new MonetaVault (with the operating budget) against the existing hook and pool of a network.
/// Funds it with 5,000 USD of capital, ~1,000 USD of the asset at the pool price, and a 20 USD operating budget.
/// Writes deployments/<network>-vault.json; the runtime merges it into deployments/<network>.json.
contract DeployVault is Script {
    using StateLibrary for IPoolManager;
    using PoolIdLibrary for PoolKey;

    uint256 constant Q96 = 1 << 96;

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address me = vm.addr(pk);
        address agent = vm.envAddress("AGENT_ADDRESS");
        address treasury = vm.envAddress("TREASURY_ADDRESS");
        string memory network = vm.envString("MONETA_NETWORK");
        string memory json = vm.readFile(string.concat("./deployments/", network, ".json"));

        IPoolManager manager = IPoolManager(vm.parseJsonAddress(json, ".poolManager"));
        MonetaHook hook = MonetaHook(vm.parseJsonAddress(json, ".hook"));
        address musd = vm.parseJsonAddress(json, ".mUSD");
        address asset = vm.parseJsonAddress(json, ".asset");
        address registry = vm.parseJsonAddress(json, ".identityRegistry");
        PoolKey memory key = PoolKey(
            Currency.wrap(vm.parseJsonAddress(json, ".token0")),
            Currency.wrap(vm.parseJsonAddress(json, ".token1")),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            60,
            IHooks(address(hook))
        );
        bool musdIs0 = Currency.unwrap(key.currency0) == musd;
        (uint160 sqrtP,,,) = manager.getSlot0(key.toId());

        uint256 usd = 10 ** 6;
        // Asset raw units per USD raw unit at the pool price.
        uint256 assetPer1kUsd = musdIs0
            ? FullMath.mulDiv(FullMath.mulDiv(1_000 * usd, sqrtP, Q96), sqrtP, Q96)
            : FullMath.mulDiv(FullMath.mulDiv(1_000 * usd, Q96, sqrtP), Q96, sqrtP);

        vm.startBroadcast(pk);
        MonetaVault vault = new MonetaVault(manager, hook, IIdentityRegistry(registry), me, agent, IERC20(musd), treasury);
        MockERC20(musd).mint(address(vault), 5_020 * usd);
        MockERC20(asset).mint(address(vault), assetPer1kUsd);
        vault.setPoolAllowed(key, true);
        vault.setLimits(musd, MonetaVault.Limits({maxPerTrade: uint128(250 * usd), dailyCap: uint128(800 * usd), approvalAbove: uint128(150 * usd)}));
        vault.setLimits(
            asset,
            MonetaVault.Limits({
                maxPerTrade: uint128(assetPer1kUsd / 4),
                dailyCap: uint128((assetPer1kUsd * 4) / 5),
                approvalAbove: uint128((assetPer1kUsd * 3) / 20)
            })
        );
        vault.setBudgetTerms(50 * usd, usd / 2); // refill up to 50 USD, at most 0.50 USD per cycle
        vault.allocateBudget(20 * usd);
        vault.registerIdentity("https://moneta.local/agents/investor.json");
        vm.stopBroadcast();

        string memory o = "vault";
        vm.serializeAddress(o, "vault", address(vault));
        vm.serializeAddress(o, "treasury", treasury);
        vm.serializeAddress(o, "agent", agent);
        string memory out = vm.serializeUint(o, "agentId", vault.agentId());
        vm.writeJson(out, string.concat("./deployments/", network, "-vault.json"));
        console2.log("vault", address(vault));
        console2.log("agentId", vault.agentId());
    }
}
