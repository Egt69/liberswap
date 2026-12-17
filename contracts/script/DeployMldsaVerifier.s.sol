// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {MLDSAVerifier} from "mldsa-solidity/MLDSAVerifier.sol";

/// Deploys the ML-DSA-44 verifier without a precomputation factory. Every
/// verification therefore takes the full FIPS 204 path.
contract DeployMldsaVerifier is Script {
    function run() external returns (MLDSAVerifier verifier) {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(deployerKey);
        verifier = new MLDSAVerifier(address(0));
        vm.stopBroadcast();
        console2.log("MLDSAVerifier", address(verifier));
    }
}
