// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {EntryPoint} from "account-abstraction/contracts/core/EntryPoint.sol";

/// Deploys ERC-4337 EntryPoint v0.7 through the QMS CREATE2 proxy so the
/// address is identical even after a testnet genesis restart.
contract DeployEntryPointV07 is Script {
    address internal constant CREATE2_PROXY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 internal constant SALT = keccak256("liber-wallet/entrypoint-v0.7");

    function run() external {
        address entryPoint;
        bytes memory code = type(EntryPoint).creationCode;
        entryPoint = address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(bytes1(0xff), CREATE2_PROXY, SALT, keccak256(code))
                    )
                )
            )
        );

        if (entryPoint.code.length == 0) {
            uint256 deployerKey = vm.envUint("PRIVATE_KEY");
            vm.startBroadcast(deployerKey);
            (bool ok,) = CREATE2_PROXY.call(abi.encodePacked(SALT, code));
            require(ok, "entrypoint: CREATE2 call failed");
            vm.stopBroadcast();
        }

        // Address is written to deployments/qms-testnet.json by the shell step.
    }
}
