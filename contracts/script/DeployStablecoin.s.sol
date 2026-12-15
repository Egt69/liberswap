// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {LUSDToken} from "../src/stablecoin/LUSDToken.sol";
import {MockOracle} from "../src/stablecoin/MockOracle.sol";
import {Vault} from "../src/stablecoin/Vault.sol";
import {IWETH} from "../src/dex/interfaces/IWETH.sol";
import {IUniswapV2Factory} from "../src/dex/interfaces/IUniswapV2Factory.sol";
import {IUniswapV2Router02} from "../src/dex/interfaces/IUniswapV2Router02.sol";

/// @notice Deploys the live testnet lUSD CDP on top of the existing LiberSwap
/// deployment: lUSD token, two administrator-managed testnet oracles, a Vault
/// with WETH + native QMS collateral, and a seeded lUSD/WETH pool. Merges a
/// `stablecoin` object into ../deployments/qms-testnet.json without touching
/// the DEX/QWAP entries. Testnet only.
contract DeployStablecoinScript is Script {
    // Match the existing WETH/kUSDC pool: 1 WETH and 1 native QMS are both
    // worth 1,000 kUSDC, so the testnet oracle starts aligned with the DEX.
    uint256 internal constant WETH_PRICE_USD8 = 1000e8;
    uint256 internal constant NATIVE_PRICE_USD8 = 1000e8;

    uint256 internal constant WRAP_TOTAL = 1.5 ether;
    uint256 internal constant TCOL_DEPOSIT = 1 ether;
    uint256 internal constant LUSD_MINT = 600 ether;
    uint256 internal constant LUSD_LIQUIDITY = 500 ether;
    uint256 internal constant WETH_LIQUIDITY = 0.5 ether;
    uint256 internal constant MAX_PRICE_AGE = 30 days;

    LUSDToken internal lusd;
    MockOracle internal wethOracle;
    MockOracle internal nativeOracle;
    Vault internal vault;
    address internal pair;

    function _deployContracts(address deployer, address weth) internal {
        lusd = new LUSDToken("Liber USD", "lUSD", 0);
        wethOracle = new MockOracle(deployer, WETH_PRICE_USD8);
        nativeOracle = new MockOracle(deployer, NATIVE_PRICE_USD8);
        vault = new Vault(address(lusd), weth, address(wethOracle), address(nativeOracle), deployer);
        lusd.grantRole(lusd.MINTER_ROLE(), address(vault));
        vault.setMaxPriceAge(MAX_PRICE_AGE);
    }

    function _seedVault(address weth) internal {
        IWETH(weth).deposit{value: WRAP_TOTAL}();
        IERC20(weth).approve(address(vault), TCOL_DEPOSIT);
        vault.depositTcol(TCOL_DEPOSIT);
        vault.mintLusd(LUSD_MINT);
    }

    function _createPair(address factory, address weth) internal {
        pair = IUniswapV2Factory(factory).createPair(address(lusd), weth);
    }

    function _addLiquidity(address deployer, address router, address weth) internal {
        lusd.approve(router, LUSD_LIQUIDITY);
        IERC20(weth).approve(router, WETH_LIQUIDITY);
        IUniswapV2Router02(router)
            .addLiquidity(address(lusd), weth, LUSD_LIQUIDITY, WETH_LIQUIDITY, 0, 0, deployer, block.timestamp + 3600);
    }

    function run() public {
        uint256 privateKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(privateKey);
        require(block.chainid == 19480, "DeployStablecoin: QMS Testnet only");

        string memory existing = vm.readFile("../deployments/qms-testnet.json");
        address factory = vm.parseJsonAddress(existing, ".factory");
        address router = vm.parseJsonAddress(existing, ".router");
        address weth = vm.parseJsonAddress(existing, ".weth");
        bool dryRun = vm.envOr("STABLE_DRY_RUN", false);

        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);
        console.log("WETH collateral:", weth);
        console.log("DEX factory:", factory);

        vm.startBroadcast(privateKey);
        _deployContracts(deployer, weth);
        _seedVault(weth);
        _createPair(factory, weth);
        _addLiquidity(deployer, router, weth);
        vm.stopBroadcast();

        string memory obj = "stablecoin";
        vm.serializeAddress(obj, "lUSD", address(lusd));
        vm.serializeAddress(obj, "vault", address(vault));
        vm.serializeAddress(obj, "tcol", weth);
        vm.serializeAddress(obj, "tcolOracle", address(wethOracle));
        vm.serializeAddress(obj, "nativeOracle", address(nativeOracle));
        vm.serializeAddress(obj, "pair_lUSD_weth", pair);
        vm.serializeUint(obj, "wethPriceUsd8", WETH_PRICE_USD8);
        vm.serializeUint(obj, "nativePriceUsd8", NATIVE_PRICE_USD8);
        string memory out = vm.serializeString(
            obj,
            "note",
            "Testnet CDP. WETH + native QMS collateral. Admin-updated mock oracles. Not a production stablecoin."
        );
        if (!dryRun) {
            vm.writeJson(out, "../deployments/qms-testnet.json", ".stablecoin");
        } else {
            console.log("Dry run: deployment JSON not modified.");
        }

        console.log("lUSD:", address(lusd));
        console.log("Vault:", address(vault));
        console.log("WETH oracle:", address(wethOracle));
        console.log("QMS oracle:", address(nativeOracle));
        console.log("Pair lUSD/WETH:", pair);
        console.log("Wrote stablecoin object to ../deployments/qms-testnet.json");
    }
}
