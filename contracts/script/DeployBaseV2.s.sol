// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TestERC20} from "../src/tokens/TestERC20.sol";
import {IUniswapV2Factory} from "../src/dex/interfaces/IUniswapV2Factory.sol";
import {IUniswapV2Router02} from "../src/dex/interfaces/IUniswapV2Router02.sol";
import {TestTokenFaucet} from "../src/faucet/TestTokenFaucet.sol";

/// @notice Redeploys kUSDC and kUSDT with 2B supply each on the existing DEX.
/// Reuses the deployed factory / router / WETH and the existing launch factory.
/// Seeds kUSDC/kUSDT and both native QMS pools, then deploys a faucet that
/// gives 25 of each token every 6 hours. Rewrites ../deployments/qms-testnet.json.
/// Testnet only.
contract DeployBaseV2Script is Script {
    uint256 internal constant SUPPLY_2B = 2_000_000_000 ether;
    uint256 internal constant SEED_STABLE = 100_000 ether;
    uint256 internal constant SEED_TOKEN_ETH = 1_000 ether;
    uint256 internal constant SEED_QMS = 1 ether;
    uint256 internal constant FAUCET_AMOUNT = 25 ether;
    uint256 internal constant FAUCET_STOCK = 1_000_000 ether;

    address internal factoryAddr;
    address internal routerAddr;
    address internal wethAddr;
    address internal launchFactoryAddr;

    address internal kusdc;
    address internal kusdt;
    address internal pairStable;
    address internal pairWethKusdc;
    address internal pairWethKusdt;
    address internal testFaucet;

    function _deployTokensAndPairs(address deployer) internal {
        kusdc = address(new TestERC20("kUSDC", "kUSDC", 18, SUPPLY_2B));
        kusdt = address(new TestERC20("kUSDT", "kUSDT", 18, SUPPLY_2B));

        pairStable = IUniswapV2Factory(factoryAddr).createPair(kusdc, kusdt);
        IERC20(kusdc).approve(routerAddr, SEED_STABLE);
        IERC20(kusdt).approve(routerAddr, SEED_STABLE);
        IUniswapV2Router02(routerAddr).addLiquidity(
            kusdc, kusdt, SEED_STABLE, SEED_STABLE, 0, 0, deployer, block.timestamp + 3600
        );

        pairWethKusdc = IUniswapV2Factory(factoryAddr).createPair(wethAddr, kusdc);
        IERC20(kusdc).approve(routerAddr, SEED_TOKEN_ETH);
        IUniswapV2Router02(routerAddr).addLiquidityETH{value: SEED_QMS}(
            kusdc, SEED_TOKEN_ETH, 0, 0, deployer, block.timestamp + 3600
        );

        pairWethKusdt = IUniswapV2Factory(factoryAddr).createPair(wethAddr, kusdt);
        IERC20(kusdt).approve(routerAddr, SEED_TOKEN_ETH);
        IUniswapV2Router02(routerAddr).addLiquidityETH{value: SEED_QMS}(
            kusdt, SEED_TOKEN_ETH, 0, 0, deployer, block.timestamp + 3600
        );
    }

    function _deployFaucet() internal {
        address[] memory toks = new address[](2);
        toks[0] = kusdc;
        toks[1] = kusdt;
        uint256[] memory amts = new uint256[](2);
        amts[0] = FAUCET_AMOUNT;
        amts[1] = FAUCET_AMOUNT;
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

    function _tokenPart(string memory existing) internal view returns (string memory) {
        return string.concat(
            '  "kUSDC": "', vm.toString(kusdc), '",\n',
            '  "kUSDT": "', vm.toString(kusdt), '",\n',
            '  "factory": "', vm.toString(factoryAddr), '",\n',
            '  "router": "', vm.toString(routerAddr), '",\n',
            '  "weth": "', vm.toString(wethAddr), '",\n',
            '  "wethNote": "', vm.parseJsonString(existing, ".wethNote"), '",\n'
        );
    }

    function _pairPart() internal view returns (string memory) {
        return string.concat(
            '  "pair_kUSDC_kUSDT": "', vm.toString(pairStable), '",\n',
            '  "pair_weth_kusdc": "', vm.toString(pairWethKusdc), '",\n',
            '  "pair_weth_kusdt": "', vm.toString(pairWethKusdt), '",\n'
        );
    }

    function _tailPart() internal view returns (string memory) {
        return string.concat(
            '  "launchFactory": "', vm.toString(launchFactoryAddr), '",\n',
            '  "testFaucet": "', vm.toString(testFaucet), '",\n',
            '  "sourceVerifiedBlockscout": false\n',
            "}\n"
        );
    }

    function _writeJson(address deployer) internal {
        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        string memory json = string.concat(
            "{\n", _headPart(existing, deployer), _tokenPart(existing), _pairPart(), _tailPart()
        );
        vm.writeFile("../deployments/qms-testnet.json", json);
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeployBaseV2Script: QMS Testnet only");

        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        factoryAddr = vm.parseJsonAddress(existing, ".factory");
        routerAddr = vm.parseJsonAddress(existing, ".router");
        wethAddr = vm.parseJsonAddress(existing, ".weth");
        launchFactoryAddr = vm.parseJsonAddress(existing, ".launchFactory");

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);

        vm.startBroadcast(privateKey);
        _deployTokensAndPairs(deployer);
        _deployFaucet();
        vm.stopBroadcast();

        _writeJson(deployer);

        console.log("kUSDC:", kusdc);
        console.log("kUSDT:", kusdt);
        console.log("Pair kUSDC/kUSDT:", pairStable);
        console.log("Pair WETH/kUSDC:", pairWethKusdc);
        console.log("Pair WETH/kUSDT:", pairWethKusdt);
        console.log("TestFaucet:", testFaucet);
        console.log("Wrote ../deployments/qms-testnet.json");
    }
}
