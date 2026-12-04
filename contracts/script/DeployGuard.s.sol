// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {ZKNOX_falcon} from "ETHFALCON/ZKNOX_falcon.sol";
import {MonetaGuard, IFalconVerifier} from "../src/MonetaGuard.sol";

/// Deploys ZKNOX's Falcon-512 verifier and the MonetaGuard that uses it. One guard per network serves every vault.
/// Writes deployments/<network>-guard.json; merge it into deployments/<network>.json.
contract DeployGuard is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        string memory network = vm.envString("MONETA_NETWORK");
        vm.startBroadcast(pk);
        ZKNOX_falcon falcon = new ZKNOX_falcon();
        MonetaGuard guard = new MonetaGuard(IFalconVerifier(address(falcon)));
        vm.stopBroadcast();

        string memory o = "guard";
        vm.serializeUint(o, "guardBlock", block.number);
        vm.serializeAddress(o, "falcon", address(falcon));
        string memory out = vm.serializeAddress(o, "guard", address(guard));
        vm.writeJson(out, string.concat("./deployments/", network, "-guard.json"));
        console2.log("falcon", address(falcon));
        console2.log("guard", address(guard));
    }
}
