// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {TokenLaunchFactory} from "../src/launch/TokenLaunchFactory.sol";

/// @notice Deploys only TokenLaunchFactory and merges its address into
/// ../deployments/qms-testnet.json. Existing DEX and stablecoin addresses stay unchanged.
/// Khusus testnet.
contract DeployLaunchScript is Script {
    address internal launchFactory;

    function _dexPart(string memory json) internal pure returns (string memory) {
        return string.concat(
            '  "kUSDC": "', vm.toString(vm.parseJsonAddress(json, ".kUSDC")), '",\n',
            '  "kUSDT": "', vm.toString(vm.parseJsonAddress(json, ".kUSDT")), '",\n',
            '  "factory": "', vm.toString(vm.parseJsonAddress(json, ".factory")), '",\n',
            '  "router": "', vm.toString(vm.parseJsonAddress(json, ".router")), '",\n',
            '  "weth": "', vm.toString(vm.parseJsonAddress(json, ".weth")), '",\n',
            '  "wethNote": "', vm.parseJsonString(json, ".wethNote"), '",\n',
            '  "pair_kUSDC_kUSDT": "', vm.toString(vm.parseJsonAddress(json, ".pair_kUSDC_kUSDT")), '",\n'
        );
    }

    function _tcolPart(string memory json) internal pure returns (string memory) {
        return string.concat(
            '  "tcol": "', vm.toString(vm.parseJsonAddress(json, ".tcol")), '",\n',
            '  "tcolOracle": "', vm.toString(vm.parseJsonAddress(json, ".tcolOracle")), '",\n',
            '  "nativeOracle": "', vm.toString(vm.parseJsonAddress(json, ".nativeOracle")), '",\n',
            '  "mockPriceTcolUsd8": "', vm.parseJsonString(json, ".mockPriceTcolUsd8"), '",\n',
            '  "mockPriceNativeUsd8": "', vm.parseJsonString(json, ".mockPriceNativeUsd8"), '",\n',
            '  "mockPriceNote": "', vm.parseJsonString(json, ".mockPriceNote"), '",\n'
        );
    }

    function _kusdPart(string memory json) internal returns (string memory) {
        return string.concat(
            '  "kUSDT": "', vm.toString(vm.parseJsonAddress(json, ".kusd")), '",\n',
            '  "vault": "', vm.toString(vm.parseJsonAddress(json, ".vault")), '",\n',
            '  "launchFactory": "', vm.toString(launchFactory), '",\n',
            '  "sourceVerifiedBlockscout": false\n'
        );
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeployLaunchScript: QMS Testnet only");

        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        address dexFactory = vm.parseJsonAddress(existing, ".factory");
        address routerAddr = vm.parseJsonAddress(existing, ".router");
        uint256 chainId = vm.parseJsonUint(existing, ".chainId");

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);
        console.log("DEX Factory:", dexFactory);
        console.log("Router:", routerAddr);

        vm.startBroadcast(privateKey);
        launchFactory = address(new TokenLaunchFactory(dexFactory, routerAddr));
        vm.stopBroadcast();

        string memory json = string.concat(
            "{\n",
            '  "chainId": ',
            vm.toString(chainId),
            ",\n",
            '  "rpcUrl": "',
            vm.parseJsonString(existing, ".rpcUrl"),
            '",\n',
            '  "explorerUrl": "',
            vm.parseJsonString(existing, ".explorerUrl"),
            '",\n',
            '  "deployer": "',
            vm.toString(deployer),
            '",\n',
            _dexPart(existing),
            _tcolPart(existing),
            _kusdPart(existing),
            "}\n"
        );
        vm.writeFile("../deployments/qms-testnet.json", json);

        console.log("TokenLaunchFactory:", launchFactory);
        console.log("Wrote ../deployments/qms-testnet.json");
    }
}
