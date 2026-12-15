// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TestERC20} from "../src/tokens/TestERC20.sol";
import {WETH9} from "../src/dex/WETH9.sol";
import {UniswapV2Router02} from "../src/dex/UniswapV2Router02.sol";
import {IUniswapV2Factory} from "../src/dex/interfaces/IUniswapV2Factory.sol";
import {IUniswapV2Router02} from "../src/dex/interfaces/IUniswapV2Router02.sol";
import {TestTokenFaucet} from "../src/faucet/TestTokenFaucet.sol";

/// @notice Clean redeploy: ONLY kUSDC + kUSDT (1B supply each, 18 decimals).
/// Seeds DEX pairs: kUSDC/kUSDT, WETH(kUSDC) with native QMS, WETH(kUSDT) with native QMS.
/// Deploys a 2-token faucet (claim 5 each) and rewrites ../deployments/qms-testnet.json
/// with only the simple keys. No tCOL, no vault. Testnet only.
contract DeploySimpleScript is Script {
    uint256 internal constant SUPPLY_1B = 1_000_000_000 ether;
    uint256 internal constant SEED_TOKEN = 100_000 ether;
    uint256 internal constant SEED_TOKEN_ETH = 10_000 ether;
    uint256 internal constant SEED_QMS = 10 ether;
    uint256 internal constant FAUCET_STOCK = 100_000 ether;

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
        // The pre-existing external WETH reverts on deposit(), so deploy our own
        // standard WETH9 and a fresh router pointing at it (same DEX factory).
        wethAddr = address(new WETH9());
        routerAddr = address(new UniswapV2Router02(factoryAddr, wethAddr));

        kusdc = address(new TestERC20("kUSDC", "kUSDC", 18, SUPPLY_1B));
        kusdt = address(new TestERC20("kUSDT", "kUSDT", 18, SUPPLY_1B));

        pairStable = IUniswapV2Factory(factoryAddr).createPair(kusdc, kusdt);
        IERC20(kusdc).approve(routerAddr, SEED_TOKEN);
        IERC20(kusdt).approve(routerAddr, SEED_TOKEN);
        IUniswapV2Router02(routerAddr).addLiquidity(
            kusdc, kusdt, SEED_TOKEN, SEED_TOKEN, 0, 0, deployer, block.timestamp + 3600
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

    function _tokenPart(string memory existing) internal view returns (string memory) {
        return string.concat(
            '  "kUSDC": "', vm.toString(kusdc), '",\n',
            '  "kUSDT": "', vm.toString(kusdt), '",\n',
            '  "factory": "', vm.toString(factoryAddr), '",\n',
            '  "router": "', vm.toString(routerAddr), '",\n',
            '  "weth": "', vm.toString(wethAddr), '",\n',
            '  "wethNote": "WETH9 deployed by DeploySimpleScript (standard wrapper for native QMS)",\n',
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
            "{\n", _headPart(existing, deployer), _tokenPart(existing), _tailPart()
        );
        vm.writeFile("../deployments/qms-testnet.json", json);
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeploySimpleScript: QMS Testnet only");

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
