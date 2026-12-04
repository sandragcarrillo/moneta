// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MonetaHook} from "../src/MonetaHook.sol";
import {IIdentityRegistry} from "../src/MonetaVault.sol";
import {MonetaFactory} from "../src/MonetaFactory.sol";

/// Deploys MonetaFactory against a network's existing hook and pool. Owners then create vaults from the web app.
/// Writes deployments/<network>-factory.json; the runtime merges it into deployments/<network>.json.
contract DeployFactory is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        string memory network = vm.envString("MONETA_NETWORK");
        string memory json = vm.readFile(string.concat("./deployments/", network, ".json"));
        address hook = vm.parseJsonAddress(json, ".hook");
        PoolKey memory key = PoolKey(
            Currency.wrap(vm.parseJsonAddress(json, ".token0")),
            Currency.wrap(vm.parseJsonAddress(json, ".token1")),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            60,
            IHooks(hook)
        );

        vm.startBroadcast(pk);
        MonetaFactory factory = new MonetaFactory(
            IPoolManager(vm.parseJsonAddress(json, ".poolManager")),
            MonetaHook(hook),
            IIdentityRegistry(vm.parseJsonAddress(json, ".identityRegistry")),
            key,
            IERC20(vm.parseJsonAddress(json, ".mUSD")),
            vm.envAddress("TREASURY_ADDRESS"),
            vm.envAddress("AGENT_ADDRESS"), // Moneta's runner key operates every vault the factory creates
            1e6 // 1 USD creation fee, covers the ENS name and the setup gas
        );
        vm.stopBroadcast();

        string memory o = "factory";
        vm.serializeUint(o, "factoryBlock", block.number);
        string memory out = vm.serializeAddress(o, "factory", address(factory));
        vm.writeJson(out, string.concat("./deployments/", network, "-factory.json"));
        console2.log("factory", address(factory));
    }
}
