// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "forge-std/Test.sol";
import "../src/dex/UniswapV2Factory.sol";
import "../src/dex/UniswapV2Router02.sol";
import "../src/dex/interfaces/IUniswapV2Pair.sol";
import "../src/tokens/TestERC20.sol";

contract DexTest is Test {
    uint256 internal constant DEADLINE = type(uint256).max;

    UniswapV2Factory internal factory;
    UniswapV2Router02 internal router;
    TestERC20 internal tokenA;
    TestERC20 internal tokenB;

    function setUp() public {
        tokenA = new TestERC20("Test A", "tA", 18, 1_000_000 ether);
        tokenB = new TestERC20("Test B", "tB", 18, 1_000_000 ether);
        factory = new UniswapV2Factory(address(this));
        // Router only stores the WETH address. ERC20-only tests below never call WETH functions.
        router = new UniswapV2Router02(address(factory), address(tokenA));
        tokenA.approve(address(router), type(uint256).max);
        tokenB.approve(address(router), type(uint256).max);
    }

    function _path(address token0, address token1) internal pure returns (address[] memory path) {
        path = new address[](2);
        path[0] = token0;
        path[1] = token1;
    }

    function _pair() internal view returns (IUniswapV2Pair) {
        return IUniswapV2Pair(factory.getPair(address(tokenA), address(tokenB)));
    }

    function _reservesAB() internal view returns (uint256 reserveA, uint256 reserveB) {
        IUniswapV2Pair pair = _pair();
        (uint112 reserve0, uint112 reserve1,) = pair.getReserves();
        if (pair.token0() == address(tokenA)) {
            return (uint256(reserve0), uint256(reserve1));
        }
        return (uint256(reserve1), uint256(reserve0));
    }

    function _addLiquidity() internal returns (uint256 liquidity) {
        (, , liquidity) = router.addLiquidity(
            address(tokenA), address(tokenB), 10_000 ether, 10_000 ether, 0, 0, address(this), DEADLINE
        );
    }

    function test_createPair() public {
        address pair = factory.createPair(address(tokenA), address(tokenB));
        assertTrue(pair != address(0));
        assertEq(factory.getPair(address(tokenA), address(tokenB)), pair);
        assertEq(factory.getPair(address(tokenB), address(tokenA)), pair);
        assertEq(factory.allPairsLength(), 1);
    }

    function test_createPairRevertsForIdenticalTokens() public {
        vm.expectRevert(bytes("UniswapV2: IDENTICAL_ADDRESSES"));
        factory.createPair(address(tokenA), address(tokenA));
    }

    function test_addLiquidity() public {
        uint256 liquidity = _addLiquidity();
        assertEq(liquidity, 10_000 ether - 1_000);
        (uint256 reserveA, uint256 reserveB) = _reservesAB();
        assertEq(reserveA, 10_000 ether);
        assertEq(reserveB, 10_000 ether);
        assertEq(tokenA.balanceOf(address(_pair())), 10_000 ether);
    }

    function test_swapBothDirections() public {
        _addLiquidity();

        uint256 expectedOut1 = router.getAmountOut(100 ether, 10_000 ether, 10_000 ether);
        uint256 balanceBBefore = tokenB.balanceOf(address(this));
        uint256[] memory amounts1 = router.swapExactTokensForTokens(
            100 ether, 0, _path(address(tokenA), address(tokenB)), address(this), DEADLINE
        );
        assertEq(amounts1[1], expectedOut1);
        assertEq(tokenB.balanceOf(address(this)) - balanceBBefore, expectedOut1);

        (uint256 reserveA, uint256 reserveB) = _reservesAB();
        uint256 expectedOut2 = router.getAmountOut(50 ether, reserveB, reserveA);
        uint256 balanceABefore = tokenA.balanceOf(address(this));
        uint256[] memory amounts2 = router.swapExactTokensForTokens(
            50 ether, 0, _path(address(tokenB), address(tokenA)), address(this), DEADLINE
        );
        assertEq(amounts2[1], expectedOut2);
        assertEq(tokenA.balanceOf(address(this)) - balanceABefore, expectedOut2);
    }

    function test_removeLiquidity() public {
        uint256 liquidity = _addLiquidity();
        _pair().approve(address(router), liquidity);

        uint256 balanceABefore = tokenA.balanceOf(address(this));
        uint256 balanceBBefore = tokenB.balanceOf(address(this));
        (uint256 amountA, uint256 amountB) =
            router.removeLiquidity(address(tokenA), address(tokenB), liquidity / 2, 0, 0, address(this), DEADLINE);

        assertTrue(amountA > 0);
        assertTrue(amountB > 0);
        assertEq(tokenA.balanceOf(address(this)) - balanceABefore, amountA);
        assertEq(tokenB.balanceOf(address(this)) - balanceBBefore, amountB);
        (uint256 reserveA, uint256 reserveB) = _reservesAB();
        assertTrue(reserveA < 10_000 ether);
        assertTrue(reserveB < 10_000 ether);
    }

    function test_feeMath() public view {
        // 0.3% fee: (1000 * 997 * 10000) / (10000 * 1000 + 1000 * 997) = 906
        assertEq(router.getAmountOut(1000, 10_000, 10_000), 906);
        assertEq(router.getAmountIn(906, 10_000, 10_000), 1000);
    }

    function test_swapRevertsWhenOutputBelowMinimum() public {
        _addLiquidity();
        vm.expectRevert(bytes("UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT"));
        router.swapExactTokensForTokens(
            100 ether, 10_000 ether, _path(address(tokenA), address(tokenB)), address(this), DEADLINE
        );
    }
}
