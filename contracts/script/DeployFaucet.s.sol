// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TestTokenFaucet} from "../src/faucet/TestTokenFaucet.sol";

/// @notice Deploys TestTokenFaucet, funds it from the deployer, and merges
/// testFaucet into ../deployments/qms-testnet.json. Khusus testnet.
contract DeployFaucetScript is Script {
    address internal testFaucet;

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

    function _kusdPart(string memory json) internal pure returns (string memory) {
        return string.concat(
            '  "kUSDT": "', vm.toString(vm.parseJsonAddress(json, ".kusd")), '",\n',
            '  "vault": "', vm.toString(vm.parseJsonAddress(json, ".vault")), '",\n',
            '  "launchFactory": "', vm.toString(vm.parseJsonAddress(json, ".launchFactory")), '",\n'
        );
    }

    function _stablePart(string memory json) internal pure returns (string memory) {
        return string.concat(
            '  "stableFactory": "', vm.toString(vm.parseJsonAddress(json, ".stableFactory")), '",\n',
            '  "stablePair": "', vm.toString(vm.parseJsonAddress(json, ".stablePair")), '",\n'
        );
    }

    function _faucetPart() internal view returns (string memory) {
        return string.concat(
            '  "testFaucet": "', vm.toString(testFaucet), '",\n',
            '  "sourceVerifiedBlockscout": false\n'
        );
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeployFaucetScript: QMS Testnet only");

        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        address kusdc = vm.parseJsonAddress(existing, ".kUSDC");
        address kusdt = vm.parseJsonAddress(existing, ".kUSDT");
        address tcol = vm.parseJsonAddress(existing, ".tcol");
        uint256 chainId = vm.parseJsonUint(existing, ".chainId");

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);

        vm.startBroadcast(privateKey);
        address[] memory toks = new address[](2);
        toks[0] = kusdc;
        toks[1] = kusdt;
        uint256[] memory amts = new uint256[](2);
        amts[0] = 5 ether;
        amts[1] = 5 ether;
        testFaucet = address(new TestTokenFaucet(toks, amts));
        IERC20(kusdc).transfer(testFaucet, 100_000 ether);
        IERC20(kusdt).transfer(testFaucet, 100_000 ether);
        IERC20(tcol).transfer(testFaucet, 500000000);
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
            _stablePart(existing),
            _faucetPart(),
            "}\n"
        );
        vm.writeFile("../deployments/qms-testnet.json", json);

        console.log("TestTokenFaucet:", testFaucet);
        console.log("Wrote ../deployments/qms-testnet.json");
    }
}
