// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "forge-std/Test.sol";
import "../src/stablecoin/LUSDToken.sol";
import "../src/stablecoin/MockOracle.sol";
import "../src/stablecoin/Vault.sol";
import "../src/tokens/TestERC20.sol";

contract StablecoinTest is Test {
    LUSDToken internal lusd;
    TestERC20 internal tcol;
    MockOracle internal tcolOracle;
    MockOracle internal nativeOracle;
    Vault internal vault;

    address internal alice;
    address internal liquidator;

    function setUp() public {
        vm.warp(1_700_000_000);
        alice = makeAddr("alice");
        liquidator = makeAddr("liquidator");

        lusd = new LUSDToken("lUSD", "lUSD", 0);
        // Test-only faucet. Production deploy script does not grant the deployer this role.
        lusd.grantRole(lusd.MINTER_ROLE(), address(this));

        tcol = new TestERC20("Test Collateral", "tCOL", 6, 1000000 * 1000000);
        tcolOracle = new MockOracle(address(this), 1e8); // $1 per tCOL
        nativeOracle = new MockOracle(address(this), 2e8); // $2 per QMS
        vault = new Vault(address(lusd), address(tcol), address(tcolOracle), address(nativeOracle), address(this));
        lusd.grantRole(lusd.MINTER_ROLE(), address(vault));
    }

    function _depositTcolAs(address user, uint256 amount) internal {
        tcol.transfer(user, amount);
        vm.startPrank(user);
        tcol.approve(address(vault), amount);
        vault.depositTcol(amount);
        vm.stopPrank();
    }

    function _depositNativeAs(address user, uint256 amount) internal {
        vm.deal(user, user.balance + amount);
        vm.prank(user);
        vault.depositNative{value: amount}();
    }

    function _mintAs(address user, uint256 amount) internal {
        vm.prank(user);
        vault.mintLusd(amount);
    }

    function _repayAs(address user, uint256 amount) internal {
        vm.startPrank(user);
        lusd.approve(address(vault), amount);
        vault.repay(amount);
        vm.stopPrank();
    }

    function _fundLiquidator(uint256 amount) internal {
        lusd.mint(liquidator, amount);
    }

    function _liquidateAs(uint256 repayAmount) internal returns (uint256 seizedTcol, uint256 seizedNative) {
        vm.startPrank(liquidator);
        lusd.approve(address(vault), repayAmount);
        (seizedTcol, seizedNative) = vault.liquidate(alice, repayAmount);
        vm.stopPrank();
    }

    function _underwaterAlice() internal {
        _depositTcolAs(alice, 10 * 1000000); // $10 at $1
        _depositNativeAs(alice, 10 ether); // $20 at $2
        _mintAs(alice, 20 ether); // exactly 150% ratio
        tcolOracle.setPrice(10000000); // $0.10
        nativeOracle.setPrice(50000000); // $0.50
    }

    function test_depositBothCollaterals() public {
        _depositTcolAs(alice, 150 * 1000000);
        _depositNativeAs(alice, 50 ether);

        (uint256 tcolAmount, uint256 nativeAmount, uint256 debtAmount) = vault.getVaultAccount(alice);
        assertEq(tcolAmount, 150 * 1000000);
        assertEq(nativeAmount, 50 ether);
        assertEq(debtAmount, 0);
        // $150 from tCOL + $100 from native QMS.
        assertEq(vault.getCollateralValue18(alice), 250 ether);
        assertEq(vault.getCollateralRatioBps(alice), type(uint256).max);
    }

    function test_mintRepayAndWithdraw() public {
        _depositTcolAs(alice, 300 * 1000000); // $300, max debt $200
        _mintAs(alice, 120 ether);

        assertEq(lusd.balanceOf(alice), 120 ether);
        assertEq(vault.getCollateralRatioBps(alice), 25000);

        _repayAs(alice, 20 ether);
        (, , uint256 debtAfterRepay) = vault.getVaultAccount(alice);
        assertEq(debtAfterRepay, 100 ether);
        assertEq(lusd.balanceOf(alice), 100 ether);

        vm.startPrank(alice);
        vault.withdrawTcol(100 * 1000000); // leaves $200 vs $100 debt = 200%
        vm.stopPrank();

        vm.expectRevert(bytes("Vault: below minimum collateral ratio"));
        vm.prank(alice);
        vault.withdrawTcol(100 * 1000000);
    }

    function test_mintExceedsLimitReverts() public {
        _depositTcolAs(alice, 100 * 1000000); // $100, max debt about $66.67
        vm.expectRevert(bytes("Vault: exceeds max debt"));
        _mintAs(alice, 67 ether);
    }

    function test_liquidationSeizesTcolFirst() public {
        _depositTcolAs(alice, 200 * 1000000);
        _depositNativeAs(alice, 50 ether); // total $300
        _mintAs(alice, 200 ether); // exactly 150%

        tcolOracle.setPrice(50000000); // tCOL $0.50, total value $200, ratio 100%
        assertTrue(vault.isLiquidatable(alice));

        _fundLiquidator(50 ether);
        (uint256 seizedTcol, uint256 seizedNative) = _liquidateAs(50 ether);

        assertEq(seizedTcol, 105 * 1000000); // $52.50 at $0.50
        assertEq(seizedNative, 0);
        assertEq(tcol.balanceOf(liquidator), 105 * 1000000);
        (uint256 aliceTcol, uint256 aliceNative, uint256 aliceDebt) = vault.getVaultAccount(alice);
        assertEq(aliceTcol, 95 * 1000000);
        assertEq(aliceNative, 50 ether);
        assertEq(aliceDebt, 150 ether);
    }

    function test_liquidationFallsBackToNative() public {
        _underwaterAlice();
        assertTrue(vault.isLiquidatable(alice));

        _fundLiquidator(20 ether);
        (uint256 seizedTcol, uint256 seizedNative) = _liquidateAs(20 ether);

        assertEq(seizedTcol, 10 * 1000000);
        assertEq(seizedNative, 10 ether);
        assertEq(tcol.balanceOf(liquidator), 10 * 1000000);
        assertEq(liquidator.balance, 10 ether);
        (uint256 aliceTcol, uint256 aliceNative, uint256 aliceDebt) = vault.getVaultAccount(alice);
        assertEq(aliceTcol, 0);
        assertEq(aliceNative, 0);
        assertEq(aliceDebt, 0);
    }

    function test_badDebtWrittenOff() public {
        _underwaterAlice();

        _fundLiquidator(100 ether);
        vm.startPrank(liquidator); // approve before expectEmit so Approval log does not interfere
        lusd.approve(address(vault), 6 ether);
        vm.stopPrank();
        vm.expectEmit(true, false, false, true);
        emit Vault.BadDebtWrittenOff(alice, 14 ether);
        vm.prank(liquidator);
        vault.liquidate(alice, 6 ether);

        (uint256 aliceTcol, uint256 aliceNative, uint256 aliceDebt) = vault.getVaultAccount(alice);
        assertEq(aliceTcol, 0);
        assertEq(aliceNative, 0);
        assertEq(aliceDebt, 0);
        assertEq(lusd.balanceOf(liquidator), 94 ether);
    }

    function test_dustLiquidationReverts() public {
        _underwaterAlice();
        _fundLiquidator(20 ether);

        vm.prank(liquidator);
        lusd.approve(address(vault), 1);
        vm.expectRevert(bytes("Vault: repay too small"));
        vm.prank(liquidator);
        vault.liquidate(alice, 1);
    }

    function test_partialLiquidationMinimum() public {
        _underwaterAlice();
        _fundLiquidator(20 ether);

        // Debt is 20 lUSD, so a partial liquidation must repay at least 1% (0.2).
        vm.prank(liquidator);
        lusd.approve(address(vault), 0.199 ether);
        vm.expectRevert(bytes("Vault: repay too small"));
        vm.prank(liquidator);
        vault.liquidate(alice, 0.199 ether);

        (uint256 seizedTcol, uint256 seizedNative) = _liquidateAs(0.2 ether);
        // 0.2 repaid + 5% bonus = 0.21 USD. tCOL is $0.10, so 2.1 tCOL.
        assertEq(seizedTcol, 2_100_000);
        assertEq(seizedNative, 0);
    }

    function test_liquidationRoundsSeizedCollateralDown() public {
        _depositTcolAs(alice, 200 * 1000000);
        _mintAs(alice, 100 ether);
        tcolOracle.setPrice(63000000); // $0.63 => $126 collateral vs $100 debt
        assertTrue(vault.isLiquidatable(alice));

        _fundLiquidator(1 ether);
        (uint256 seizedTcol, uint256 seizedNative) = _liquidateAs(1 ether);

        // 1 USD + 5% bonus at $0.63 = 1.666666... tCOL; rounding must be down.
        assertEq(seizedTcol, 1_666_666);
        assertEq(seizedNative, 0);
        assertLe(seizedTcol * 1e12 * 63000000 / 1e8, 1.05 ether);
    }

    function test_stalePriceRevertsMint() public {
        _depositTcolAs(alice, 300 * 1000000);
        vm.warp(block.timestamp + 1 days + 1);

        vm.expectRevert(bytes("Vault: stale price"));
        _mintAs(alice, 10 ether);

        tcolOracle.setPrice(1e8);
        nativeOracle.setPrice(2e8);
        _mintAs(alice, 10 ether);
        assertEq(lusd.balanceOf(alice), 10 ether);
    }

    function test_pauseBlocksMintButAllowsRepay() public {
        _depositTcolAs(alice, 300 * 1000000);
        _mintAs(alice, 100 ether);

        vault.pause();

        vm.expectRevert();
        _mintAs(alice, 1 ether);

        _repayAs(alice, 40 ether);
        (, , uint256 debtAfterRepay) = vault.getVaultAccount(alice);
        assertEq(debtAfterRepay, 60 ether);

        vault.unpause();
        _mintAs(alice, 1 ether);
        assertEq(lusd.balanceOf(alice), 61 ether);
    }

    function test_liquidationPrices() public {
        _depositTcolAs(alice, 150 * 1000000); // $150
        _mintAs(alice, 100 ether);

        // Required tCOL value at 130% = $130. $130 / 150 tCOL = $0.86666666.
        assertEq(vault.getLiquidationPriceTcol(alice), 86666666);
        assertEq(vault.getLiquidationPriceNative(alice), 0); // tCOL alone already covers the $130 required value
    }

    function testFuzz_mintKeepsMinimumRatio(uint256 depositAmount, uint256 fractionSeed) public {
        depositAmount = bound(depositAmount, 150 * 1000000, 100000 * 1000000);
        tcol.approve(address(vault), depositAmount);
        vault.depositTcol(depositAmount);

        uint256 maxDebt = (depositAmount * 1e12) * 10000 / 15000;
        uint256 fractionBps = 1 + (fractionSeed % 10000);
        uint256 mintAmount = maxDebt * fractionBps / 10000;

        vault.mintLusd(mintAmount);

        (, , uint256 debtAmount) = vault.getVaultAccount(address(this));
        assertEq(debtAmount, mintAmount);
        assertGe(vault.getCollateralRatioBps(address(this)), 15000);
    }
}
