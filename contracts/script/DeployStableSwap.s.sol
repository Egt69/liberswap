// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {StableSwapFactory} from "../src/stable/StableSwapFactory.sol";
import {StableSwapPair} from "../src/stable/StableSwapPair.sol";

/// @notice Deploys StableSwapFactory, creates the kUSDC/kUSDT stable pool, seeds it,
/// and merges the new addresses into ../deployments/qms-testnet.json.
/// Khusus testnet.
contract DeployStableSwapScript is Script {
    address internal stableFactory;
    address internal stablePair;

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

    function _stablePart() internal view returns (string memory) {
        return string.concat(
            '  "stableFactory": "', vm.toString(stableFactory), '",\n',
            '  "stablePair": "', vm.toString(stablePair), '",\n',
            '  "sourceVerifiedBlockscout": false\n'
        );
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeployStableSwapScript: QMS Testnet only");

        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        address kusdc = vm.parseJsonAddress(existing, ".kUSDC");
        address kusdt = vm.parseJsonAddress(existing, ".kUSDT");
        uint256 chainId = vm.parseJsonUint(existing, ".chainId");

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);

        vm.startBroadcast(privateKey);
        stableFactory = address(new StableSwapFactory());
        stablePair = StableSwapFactory(stableFactory).createStablePair(kusdc, kusdt, 100, 4);
        IERC20(kusdc).approve(stablePair, 50_000 ether);
        IERC20(kusdt).approve(stablePair, 50_000 ether);
        StableSwapPair(stablePair).addLiquidity(50_000 ether, 50_000 ether, 0, deployer);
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
            _stablePart(),
            "}\n"
        );
        vm.writeFile("../deployments/qms-testnet.json", json);

        console.log("StableSwapFactory:", stableFactory);
        console.log("StablePair kUSDC/kUSDT:", stablePair);
        console.log("Wrote ../deployments/qms-testnet.json");
    }
}
