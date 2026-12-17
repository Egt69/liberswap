// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {IMLDSAVerifier} from "mldsa-solidity/IMLDSAVerifier.sol";
import {HybridAccountFactory} from "../src/wallet/HybridAccountFactory.sol";

/// Deploys the counterfactual factory for Liber Wallet accounts.
contract DeployHybridWallet is Script {
    uint256 internal constant ROTATION_DELAY = 1 hours;

    function run() external returns (HybridAccountFactory factory) {
        string memory path = "../deployments/qms-testnet.json";
        string memory json = vm.readFile(path);
        address entryPoint = vm.parseJsonAddress(json, ".entryPointV07");
        address verifier = vm.parseJsonAddress(json, ".pqMldsa44Verifier");

        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(deployerKey);
        factory = new HybridAccountFactory(
            IEntryPoint(entryPoint),
            IMLDSAVerifier(verifier),
            ROTATION_DELAY
        );
        vm.stopBroadcast();

        json = vm.readFile(path);
        if (!vm.keyExistsJson(json, ".hybridAccountFactory")) {
            vm.writeJson(vm.toString(address(factory)), path, ".hybridAccountFactory");
        }
        console2.log("HybridAccountFactory", address(factory));
    }
}
