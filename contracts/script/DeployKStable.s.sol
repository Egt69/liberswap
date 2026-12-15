// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TestERC20} from "../src/tokens/TestERC20.sol";
import {LUSDToken} from "../src/stablecoin/LUSDToken.sol";
import {Vault} from "../src/stablecoin/Vault.sol";
import {IUniswapV2Factory} from "../src/dex/interfaces/IUniswapV2Factory.sol";
import {IUniswapV2Router02} from "../src/dex/interfaces/IUniswapV2Router02.sol";
import {StableSwapFactory} from "../src/stable/StableSwapFactory.sol";
import {StableSwapPair} from "../src/stable/StableSwapPair.sol";
import {TestTokenFaucet} from "../src/faucet/TestTokenFaucet.sol";

/// @notice Replaces the earlier tUSDC/tUSDT test stables with kUSDC + kUSDT (1B supply each, 18 decimals).
/// kUSDC is a fixed test token. kUSDT is the Vault-minted stablecoin (18 decimals, required
/// by Vault debt accounting) with a 1B initial float to the deployer for liquidity seeding.
/// Creates the DEX pair, the StableSwap pool, deploys a new Vault + faucet, and rewrites
/// ../deployments/qms-testnet.json with keys kUSDC / kUSDT / pair_kUSDC_kUSDT / vault.
/// Testnet only.
contract DeployKStableScript is Script {
    uint256 internal constant SUPPLY_1B = 1_000_000_000 ether;
    uint256 internal constant DEX_SEED = 100_000 ether;
    uint256 internal constant STABLE_SEED = 50_000 ether;
    uint256 internal constant FAUCET_STOCK = 100_000 ether;

    address internal factoryAddr;
    address internal routerAddr;
    address internal tcolAddr;
    address internal tcolOracleAddr;
    address internal nativeOracleAddr;
    address internal launchFactoryAddr;
    address internal stableFactoryAddr;

    address internal kusdc;
    address internal kusdt;
    address internal vaultAddr;
    address internal dexPair;
    address internal stablePair;
    address internal testFaucet;

    function _deployTokens() internal {
        kusdc = address(new TestERC20("kUSDC", "kUSDC", 18, SUPPLY_1B));
        kusdt = address(new LUSDToken("kUSDT", "kUSDT", SUPPLY_1B));
    }

    function _deployVault(address deployer) internal {
        vaultAddr = address(new Vault(kusdt, tcolAddr, tcolOracleAddr, nativeOracleAddr, deployer));
        LUSDToken(kusdt).grantRole(LUSDToken(kusdt).MINTER_ROLE(), vaultAddr);
    }

    function _seedDex(address deployer) internal {
        dexPair = IUniswapV2Factory(factoryAddr).createPair(kusdc, kusdt);
        IERC20(kusdc).approve(routerAddr, DEX_SEED);
        IERC20(kusdt).approve(routerAddr, DEX_SEED);
        IUniswapV2Router02(routerAddr).addLiquidity(
            kusdc, kusdt, DEX_SEED, DEX_SEED, 0, 0, deployer, block.timestamp + 3600
        );
    }

    function _seedStable(address deployer) internal {
        stablePair = StableSwapFactory(stableFactoryAddr).createStablePair(kusdc, kusdt, 100, 4);
        IERC20(kusdc).approve(stablePair, STABLE_SEED);
        IERC20(kusdt).approve(stablePair, STABLE_SEED);
        StableSwapPair(stablePair).addLiquidity(STABLE_SEED, STABLE_SEED, 0, deployer);
    }

    function _deployFaucet() internal {
        address[] memory toks = new address[](2);
        toks[0] = kusdc;
        toks[1] = kusdt;
        uint256[] memory amts = new uint256[](2);
        amts[0] = 5 ether;
        amts[1] = 5 ether;
        testFaucet = address(new TestTokenFaucet(toks, amts));
        IERC20(kusdc).transfer(testFaucet, FAUCET_STOCK);
        IERC20(kusdt).transfer(testFaucet, FAUCET_STOCK);
    }

    function _headPart(string memory existing, address deployer) internal pure returns (string memory) {
        return string.concat(
            '  "chainId": ', vm.toString(vm.parseJsonUint(existing, ".chainId")), ",\n",
            '  "rpcUrl": "', vm.parseJsonString(existing, ".rpcUrl"), '",\n',
            '  "explorerUrl": "', vm.parseJsonString(existing, ".explorerUrl"), '",\n',
            '  "deployer": "', vm.toString(deployer), '",\n'
        );
    }

    function _dexPart(string memory existing) internal view returns (string memory) {
        return string.concat(
            '  "kUSDC": "', vm.toString(kusdc), '",\n',
            '  "kUSDT": "', vm.toString(kusdt), '",\n',
            '  "factory": "', vm.toString(factoryAddr), '",\n',
            '  "router": "', vm.toString(routerAddr), '",\n',
            '  "weth": "', vm.toString(vm.parseJsonAddress(existing, ".weth")), '",\n',
            '  "wethNote": "', vm.parseJsonString(existing, ".wethNote"), '",\n',
            '  "pair_kUSDC_kUSDT": "', vm.toString(dexPair), '",\n'
        );
    }

    function _midPart(string memory existing) internal view returns (string memory) {
        return string.concat(
            '  "tcol": "', vm.toString(tcolAddr), '",\n',
            '  "tcolOracle": "', vm.toString(tcolOracleAddr), '",\n',
            '  "nativeOracle": "', vm.toString(nativeOracleAddr), '",\n',
            '  "mockPriceTcolUsd8": "', vm.parseJsonString(existing, ".mockPriceTcolUsd8"), '",\n',
            '  "mockPriceNativeUsd8": "', vm.parseJsonString(existing, ".mockPriceNativeUsd8"), '",\n',
            '  "mockPriceNote": "', vm.parseJsonString(existing, ".mockPriceNote"), '",\n'
        );
    }

    function _tailPart() internal view returns (string memory) {
        return string.concat(
            '  "vault": "', vm.toString(vaultAddr), '",\n',
            '  "launchFactory": "', vm.toString(launchFactoryAddr), '",\n',
            '  "stableFactory": "', vm.toString(stableFactoryAddr), '",\n',
            '  "stablePair": "', vm.toString(stablePair), '",\n',
            '  "testFaucet": "', vm.toString(testFaucet), '",\n',
            '  "sourceVerifiedBlockscout": false\n',
            "}\n"
        );
    }

    function _writeJson(address deployer) internal {
        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        string memory json = string.concat(
            "{\n", _headPart(existing, deployer), _dexPart(existing), _midPart(existing), _tailPart()
        );
        vm.writeFile("../deployments/qms-testnet.json", json);
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeployKStableScript: QMS Testnet only");

        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        factoryAddr = vm.parseJsonAddress(existing, ".factory");
        routerAddr = vm.parseJsonAddress(existing, ".router");
        tcolAddr = vm.parseJsonAddress(existing, ".tcol");
        tcolOracleAddr = vm.parseJsonAddress(existing, ".tcolOracle");
        nativeOracleAddr = vm.parseJsonAddress(existing, ".nativeOracle");
        launchFactoryAddr = vm.parseJsonAddress(existing, ".launchFactory");
        stableFactoryAddr = vm.parseJsonAddress(existing, ".stableFactory");

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);

        vm.startBroadcast(privateKey);
        _deployTokens();
        _deployVault(deployer);
        _seedDex(deployer);
        _seedStable(deployer);
        _deployFaucet();
        vm.stopBroadcast();

        _writeJson(deployer);

        console.log("kUSDC:", kusdc);
        console.log("kUSDT:", kusdt);
        console.log("Vault:", vaultAddr);
        console.log("DEX pair kUSDC/kUSDT:", dexPair);
        console.log("Stable pair kUSDC/kUSDT:", stablePair);
        console.log("TestFaucet:", testFaucet);
        console.log("Wrote ../deployments/qms-testnet.json");
    }
}
