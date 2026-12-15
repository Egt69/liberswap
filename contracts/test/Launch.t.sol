// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "forge-std/Test.sol";
import "../src/dex/UniswapV2Factory.sol";
import "../src/dex/UniswapV2Router02.sol";
import "../src/dex/interfaces/IUniswapV2Pair.sol";
import {LaunchToken} from "../src/launch/LaunchToken.sol";
import {TokenLaunchFactory} from "../src/launch/TokenLaunchFactory.sol";
import "../src/tokens/TestERC20.sol";

contract LaunchTest is Test {
    UniswapV2Factory internal factory;
    UniswapV2Router02 internal router;
    TokenLaunchFactory internal launchFactory;
    TestERC20 internal quote;

    address internal creator;
    address internal creator2;

    function setUp() public {
        creator = makeAddr("creator");
        creator2 = makeAddr("creator2");
        quote = new TestERC20("Quote Stable", "tUSDC", 6, 1000000 * 1000000);
        factory = new UniswapV2Factory(address(this));
        router = new UniswapV2Router02(address(factory), address(quote));
        launchFactory = new TokenLaunchFactory(address(factory), address(router));
        quote.transfer(creator, 10000 * 1000000);
        quote.transfer(creator2, 10000 * 1000000);
    }

    function test_launchCreatesPoolAndReturnsRemainingSupply() public {
        vm.startPrank(creator);
        quote.approve(address(launchFactory), 1000 * 1000000);
        (address token, address pair) = launchFactory.launchToken(
            TokenLaunchFactory.LaunchParams({
                name: "Demo Coin",
                symbol: "DEMO",
                decimals: 18,
                totalSupply: 1000000 ether,
                logoUrl: "https://example.com/logo.png",
                description: "Demo description",
                quoteToken: address(quote),
                tokenLiquidity: 100000 ether,
                quoteLiquidity: 1000 * 1000000,
                tokenMinimum: 99000 ether,
                quoteMinimum: 990 * 1000000,
                renounceOwnership: false
            })
        );
        vm.stopPrank();

        LaunchToken launched = LaunchToken(token);
        assertEq(launched.name(), "Demo Coin");
        assertEq(launched.symbol(), "DEMO");
        assertEq(launched.decimals(), 18);
        assertEq(launched.totalSupply(), 1000000 ether);
        assertEq(launched.logoUrl(), "https://example.com/logo.png");
        assertEq(launched.description(), "Demo description");
        assertEq(launched.owner(), address(launchFactory));
        assertEq(launched.balanceOf(creator), 900000 ether);

        IUniswapV2Pair pairContract = IUniswapV2Pair(pair);
        (uint112 r0, uint112 r1,) = pairContract.getReserves();
        uint256 tokenReserve = pairContract.token0() == token ? uint256(r0) : uint256(r1);
        uint256 quoteReserve = pairContract.token0() == address(quote) ? uint256(r0) : uint256(r1);
        assertEq(tokenReserve, 100000 ether);
        assertEq(quoteReserve, 1000 * 1000000);
        assertEq(factory.getPair(token, address(quote)), pair);
        assertEq(launchFactory.launchedCount(), 1);
        assertEq(launchFactory.lastLaunchedBy(creator), token);
    }

    function test_launchWithRenounce() public {
        vm.startPrank(creator2);
        quote.approve(address(launchFactory), 500 * 1000000);
        (address token,) = launchFactory.launchToken(
            TokenLaunchFactory.LaunchParams({
                name: "Renounced Coin",
                symbol: "REN",
                decimals: 6,
                totalSupply: 500000 * 1000000,
                logoUrl: "",
                description: "",
                quoteToken: address(quote),
                tokenLiquidity: 50000 * 1000000,
                quoteLiquidity: 500 * 1000000,
                tokenMinimum: 49000 * 1000000,
                quoteMinimum: 490 * 1000000,
                renounceOwnership: true
            })
        );
        vm.stopPrank();

        assertEq(LaunchToken(token).owner(), address(0));
        assertEq(LaunchToken(token).balanceOf(creator2), 450000 * 1000000);
    }

    function test_launchRevertsWhenLiquidityExceedsSupply() public {
        vm.startPrank(creator);
        quote.approve(address(launchFactory), 1000 * 1000000);
        vm.expectRevert(bytes("LaunchFactory: bad token liquidity"));
        launchFactory.launchToken(
            TokenLaunchFactory.LaunchParams({
                name: "Bad Coin",
                symbol: "BAD",
                decimals: 18,
                totalSupply: 1000 ether,
                logoUrl: "",
                description: "",
                quoteToken: address(quote),
                tokenLiquidity: 1001 ether,
                quoteLiquidity: 1000 * 1000000,
                tokenMinimum: 0,
                quoteMinimum: 0,
                renounceOwnership: false
            })
        );
        vm.stopPrank();
    }
}
