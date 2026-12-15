// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "forge-std/Test.sol";
import {StableSwapFactory} from "../src/stable/StableSwapFactory.sol";
import {StableSwapPair} from "../src/stable/StableSwapPair.sol";
import "../src/tokens/TestERC20.sol";

contract StableSwapTest is Test {
    StableSwapFactory internal stableFactory;
    StableSwapPair internal pair;
    TestERC20 internal tokenA;
    TestERC20 internal tokenB;

    function setUp() public {
        tokenA = new TestERC20("Stable A", "tSTA", 6, 10000000 * 1000000);
        tokenB = new TestERC20("Stable B", "tSTB", 6, 10000000 * 1000000);
        stableFactory = new StableSwapFactory();
        address pairAddr = stableFactory.createStablePair(address(tokenA), address(tokenB), 100, 4);
        pair = StableSwapPair(pairAddr);

        tokenA.approve(address(pair), 1000000 * 1000000);
        tokenB.approve(address(pair), 1000000 * 1000000);
        pair.addLiquidity(100000 * 1000000, 100000 * 1000000, 0, address(this));
    }

    function test_seedLiquidityMint() public view {
        (uint256 r0, uint256 r1) = pair.getReserves();
        assertEq(r0, 100000 * 1000000);
        assertEq(r1, 100000 * 1000000);
        assertGt(pair.totalSupply(), 0);
        assertEq(pair.balanceOf(address(this)), pair.totalSupply() - 1000);
    }

    function test_balancedSwapNearPeg() public {
        address tokenIn = pair.token0() == address(tokenA) ? address(tokenA) : address(tokenB);
        uint256 quoted = pair.getAmountOut(tokenIn, 1000 * 1000000);
        assertGt(quoted, 990 * 1000000);
        assertLt(quoted, 1000 * 1000000);

        tokenA.approve(address(pair), 1000 * 1000000);
        // tokenIn may be tokenB depending on address ordering. Approve the actual input token.
        if (tokenIn == address(tokenB)) {
            // tokenB allowance was set in setUp for a larger amount, so this is still fine.
        }
        uint256 out = pair.swapExactIn(tokenIn, 1000 * 1000000, quoted, address(this));
        assertEq(out, quoted);
    }

    function test_largeSwapSlippageBeatsV2() public {
        // 10% of the pool. V2 with 0.3% fee would return about 9060 of 10000.
        address tokenIn = pair.token0();
        uint256 amountIn = 10000 * 1000000;
        uint256 quoted = pair.getAmountOut(tokenIn, amountIn);
        // StableSwap with A=100 should keep slippage far below V2 here.
        assertGt(quoted, 9500 * 1000000);
        assertLt(quoted, amountIn);
    }

    function test_removeLiquidityProportional() public {
        uint256 lp = pair.balanceOf(address(this)) / 4;
        (uint256 amount0, uint256 amount1) = pair.removeLiquidity(lp, address(this));
        assertGt(amount0, 0);
        assertGt(amount1, 0);
        (uint256 r0, uint256 r1) = pair.getReserves();
        assertLt(r0, 100000 * 1000000);
        assertLt(r1, 100000 * 1000000);
    }

    function test_swapRevertsBelowMinimum() public {
        address tokenIn = pair.token0();
        vm.expectRevert(bytes("StableSwap: insufficient output amount"));
        pair.swapExactIn(tokenIn, 1000 * 1000000, 999999 * 1000000, address(this));
    }
}
