// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "forge-std/Test.sol";
import {TestTokenFaucet} from "../src/faucet/TestTokenFaucet.sol";
import "../src/tokens/TestERC20.sol";

contract FaucetTest is Test {
    TestTokenFaucet internal faucet;
    TestERC20 internal tokenA;
    TestERC20 internal tokenB;
    TestERC20 internal tokenC;
    address internal user;

    function setUp() public {
        user = makeAddr("user");
        tokenA = new TestERC20("Token A", "tA", 6, 1000000 * 1000000);
        tokenB = new TestERC20("Token B", "tB", 6, 1000000 * 1000000);
        tokenC = new TestERC20("Token C", "tC", 6, 1000000 * 1000000);
        address[] memory toks = new address[](3);
        toks[0] = address(tokenA);
        toks[1] = address(tokenB);
        toks[2] = address(tokenC);
        uint256[] memory amts = new uint256[](3);
        amts[0] = 25 * 1000000;
        amts[1] = 25 * 1000000;
        amts[2] = 25 * 1000000;
        faucet = new TestTokenFaucet(toks, amts);
        tokenA.transfer(address(faucet), 100000 * 1000000);
        tokenB.transfer(address(faucet), 100000 * 1000000);
        tokenC.transfer(address(faucet), 100000 * 1000000);
    }

    function test_claimOneToken() public {
        vm.prank(user);
        faucet.claim(address(tokenA));
        assertEq(tokenA.balanceOf(user), 25 * 1000000);
        assertEq(faucet.lastClaim(address(tokenA), user), block.timestamp);
        assertEq(faucet.claimAmount(address(tokenA)), 25 * 1000000);
        assertEq(faucet.nextClaimAt(address(tokenA), user), block.timestamp + 6 hours);
        assertFalse(faucet.canClaim(address(tokenA), user));
    }

    function test_doubleClaimReverts() public {
        vm.startPrank(user);
        faucet.claim(address(tokenA));
        vm.expectRevert(bytes("Faucet: cooldown active"));
        faucet.claim(address(tokenA));
        vm.stopPrank();
    }

    function test_claimAgainAfterCooldown() public {
        vm.startPrank(user);
        faucet.claim(address(tokenA));
        vm.warp(block.timestamp + 6 hours);
        assertTrue(faucet.canClaim(address(tokenA), user));
        faucet.claim(address(tokenA));
        vm.stopPrank();
        assertEq(tokenA.balanceOf(user), 50 * 1000000);
    }

    function test_claimAll() public {
        vm.prank(user);
        faucet.claimAll();
        assertEq(tokenA.balanceOf(user), 25 * 1000000);
        assertEq(tokenB.balanceOf(user), 25 * 1000000);
        assertEq(tokenC.balanceOf(user), 25 * 1000000);
    }

    function test_claimAllTwiceReverts() public {
        vm.startPrank(user);
        faucet.claimAll();
        vm.expectRevert(bytes("Faucet: nothing to claim"));
        faucet.claimAll();
        vm.stopPrank();
    }

    function test_claimAllAgainAfterCooldown() public {
        vm.startPrank(user);
        faucet.claimAll();
        vm.warp(block.timestamp + 6 hours);
        faucet.claimAll();
        vm.stopPrank();
        assertEq(tokenA.balanceOf(user), 50 * 1000000);
        assertEq(tokenB.balanceOf(user), 50 * 1000000);
        assertEq(tokenC.balanceOf(user), 50 * 1000000);
    }

    function test_unsupportedTokenReverts() public {
        vm.expectRevert(bytes("Faucet: token not supported"));
        faucet.claim(address(0xdead));
    }
}
