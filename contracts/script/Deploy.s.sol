// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {UniswapV2Factory} from "../src/dex/UniswapV2Factory.sol";
import {UniswapV2Router02} from "../src/dex/UniswapV2Router02.sol";
import {TestERC20} from "../src/tokens/TestERC20.sol";
import {LUSDToken} from "../src/stablecoin/LUSDToken.sol";
import {MockOracle} from "../src/stablecoin/MockOracle.sol";
import {Vault} from "../src/stablecoin/Vault.sol";

/// @notice One-command deploy: DEX + kUSDT vault system to QMS Testnet (chain 19480).
/// Writes ../deployments/qms-testnet.json. Khusus testnet.
contract DeployScript is Script {
    address internal constant WETH_EXISTING = 0x43D7c8434A5290a32C8725224870ad6f85132a31;
    uint256 internal constant DEX_TOKEN_SUPPLY = 1_000_000_000 ether; // 1B kUSDC, 18 decimals
    uint256 internal constant DEX_LIQUIDITY = 100_000 ether;
    uint256 internal constant TCOL_SUPPLY = 1000000 * 1000000;
    uint256 internal constant MOCK_PRICE_USD8 = 1e8; // $1.00 demo price for both mocks

    TestERC20 internal tokenA;
    UniswapV2Factory internal factory;
    UniswapV2Router02 internal router;
    address internal pair;

    TestERC20 internal tcol;
    MockOracle internal tcolOracle;
    MockOracle internal nativeOracle;
    LUSDToken internal kusd;
    Vault internal vault;

    function _deployDex(address deployer) internal {
        tokenA = new TestERC20("kUSDC", "kUSDC", 18, DEX_TOKEN_SUPPLY);
        factory = new UniswapV2Factory(deployer);
        router = new UniswapV2Router02(address(factory), WETH_EXISTING);
    }

    function _deployStablecoin(address deployer) internal {
        tcol = new TestERC20("Test Collateral", "tCOL", 6, TCOL_SUPPLY);
        tcolOracle = new MockOracle(deployer, MOCK_PRICE_USD8);
        nativeOracle = new MockOracle(deployer, MOCK_PRICE_USD8);
        kusd = new LUSDToken("kUSDT", "kUSDT", 1_000_000_000 ether);
        vault = new Vault(address(kusd), address(tcol), address(tcolOracle), address(nativeOracle), deployer);
        kusd.grantRole(kusd.MINTER_ROLE(), address(vault));

        pair = factory.createPair(address(tokenA), address(kusd));
        tokenA.approve(address(router), DEX_LIQUIDITY);
        kusd.approve(address(router), DEX_LIQUIDITY);
        router.addLiquidity(
            address(tokenA),
            address(kusd),
            DEX_LIQUIDITY,
            DEX_LIQUIDITY,
            0,
            0,
            deployer,
            block.timestamp + 3600
        );
    }

    function _dexJson() internal returns (string memory) {
        return string.concat(
            '  "kUSDC": "', vm.toString(address(tokenA)), '",\n',
            '  "factory": "', vm.toString(address(factory)), '",\n',
            '  "router": "', vm.toString(address(router)), '",\n',
            '  "weth": "', vm.toString(WETH_EXISTING), '",\n',
            '  "wethNote": "existing WETH on QMS Testnet, not deployed by this script",\n',
            '  "pair_kUSDC_kUSDT": "', vm.toString(pair), '",\n'
        );
    }

    function _tcolJson() internal returns (string memory) {
        return string.concat(
            '  "tcol": "', vm.toString(address(tcol)), '",\n',
            '  "tcolOracle": "', vm.toString(address(tcolOracle)), '",\n',
            '  "nativeOracle": "', vm.toString(address(nativeOracle)), '",\n',
            '  "mockPriceTcolUsd8": "100000000",\n',
            '  "mockPriceNativeUsd8": "100000000",\n',
            '  "mockPriceNote": "demo mock prices USD 8 decimals, both $1.00",\n'
        );
    }

    function _kusdJson() internal returns (string memory) {
        return string.concat(
            '  "kUSDT": "', vm.toString(address(kusd)), '",\n',
            '  "vault": "', vm.toString(address(vault)), '",\n',
            '  "sourceVerifiedBlockscout": false\n'
        );
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeployScript: QMS Testnet only");

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);

        vm.startBroadcast(privateKey);
        _deployDex(deployer);
        _deployStablecoin(deployer);
        vm.stopBroadcast();

        string memory json = string.concat(
            "{\n",
            '  "chainId": 19480,\n',
            '  "rpcUrl": "https://rpc.testnet.qms.finance",\n',
            '  "explorerUrl": "https://testnet.qmsscan.io",\n',
            '  "deployer": "',
            vm.toString(deployer),
            '",\n',
            _dexJson(),
            _tcolJson(),
            _kusdJson(),
            "}\n"
        );
        vm.writeFile("../deployments/qms-testnet.json", json);

        console.log("kUSDC:", address(tokenA));
        console.log("Factory:", address(factory));
        console.log("Router:", address(router));
        console.log("Pair kUSDC/kUSDT:", pair);
        console.log("tCOL:", address(tcol));
        console.log("tCOL Oracle:", address(tcolOracle));
        console.log("Native Oracle:", address(nativeOracle));
        console.log("kUSDT:", address(kusd));
        console.log("Vault:", address(vault));
        console.log("Wrote ../deployments/qms-testnet.json");
    }
}
