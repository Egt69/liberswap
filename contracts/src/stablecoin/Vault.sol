// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "./IOracle.sol";
import "./LUSDToken.sol";

/// @notice CDP vault for lUSD.
/// One account per address. Collateral can be tCOL (ERC20) and native QMS.
/// Collateral value is the sum of both assets valued in USD (18 decimals).
/// Khusus testnet.
contract Vault is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using Math for uint256;

    struct VaultAccount {
        uint256 tcolAmount;
        uint256 nativeAmount;
        uint256 debtAmount;
    }

    uint256 public constant BPS_DENOMINATOR = 10000;
    /// @notice Partial liquidations must repay at least this share of the debt (1%).
    /// Full liquidations (repayAmount >= debt) are always allowed. This prevents
    /// dust repayments from seizing a disproportionate amount of collateral.
    uint256 public constant MIN_PARTIAL_LIQUIDATION_BPS = 100;

    LUSDToken public immutable lusd;
    IERC20 public immutable tcol;
    uint8 public immutable tcolDecimals;

    IOracle public tcolOracle;
    IOracle public nativeOracle;

    uint256 public minCollateralRatioBps = 15000;
    uint256 public liquidationThresholdBps = 13000;
    uint256 public liquidationBonusBps = 500;
    uint256 public mintFeeBps = 0;
    uint256 public maxPriceAge = 1 days;
    address public feeReceiver;

    mapping(address => VaultAccount) private _vaults;

    event TcolDeposited(address indexed user, uint256 amount);
    event NativeDeposited(address indexed user, uint256 amount);
    event TcolWithdrawn(address indexed user, uint256 amount);
    event NativeWithdrawn(address indexed user, uint256 amount);
    event LusdMinted(address indexed user, uint256 grossAmount, uint256 feeAmount, uint256 netAmount);
    event DebtRepaid(address indexed user, uint256 amount);
    event VaultLiquidated(
        address indexed owner,
        address indexed liquidator,
        uint256 repayAmount,
        uint256 seizedTcol,
        uint256 seizedNative
    );
    event BadDebtWrittenOff(address indexed owner, uint256 writtenOffDebt);
    event MinCollateralRatioUpdated(uint256 newRatioBps);
    event LiquidationThresholdUpdated(uint256 newThresholdBps);
    event LiquidationBonusUpdated(uint256 newBonusBps);
    event MintFeeUpdated(uint256 newFeeBps);
    event FeeReceiverUpdated(address newFeeReceiver);
    event MaxPriceAgeUpdated(uint256 newMaxPriceAge);
    event TcolOracleUpdated(address newOracle);
    event NativeOracleUpdated(address newOracle);

    constructor(
        address lusd_,
        address tcol_,
        address tcolOracle_,
        address nativeOracle_,
        address feeReceiver_
    ) {
        require(lusd_ != address(0), "Vault: zero lusd");
        require(tcol_ != address(0), "Vault: zero tcol");
        require(tcolOracle_ != address(0), "Vault: zero tcol oracle");
        require(nativeOracle_ != address(0), "Vault: zero native oracle");
        require(IOracle(tcolOracle_).decimals() == 8, "Vault: tcol oracle decimals");
        require(IOracle(nativeOracle_).decimals() == 8, "Vault: native oracle decimals");

        uint8 decimals = IERC20Metadata(tcol_).decimals();
        require(decimals <= 38, "Vault: tcol decimals too large");

        lusd = LUSDToken(lusd_);
        tcol = IERC20(tcol_);
        tcolDecimals = decimals;
        tcolOracle = IOracle(tcolOracle_);
        nativeOracle = IOracle(nativeOracle_);
        feeReceiver = feeReceiver_;

        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // ---------- Views ----------

    function getVaultAccount(address owner) external view returns (uint256, uint256, uint256) {
        VaultAccount storage account = _vaults[owner];
        return (account.tcolAmount, account.nativeAmount, account.debtAmount);
    }

    function getCollateralValue18(address owner) external view returns (uint256) {
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        return _collateralValue18(_vaults[owner], tcolPrice, nativePrice);
    }

    function getMaxAdditionalDebt(address owner) external view returns (uint256) {
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        VaultAccount storage account = _vaults[owner];
        uint256 value18 = _collateralValue18(account, tcolPrice, nativePrice);
        uint256 maxDebt = Math.mulDiv(value18, BPS_DENOMINATOR, minCollateralRatioBps);
        return maxDebt > account.debtAmount ? maxDebt - account.debtAmount : 0;
    }

    function getCollateralRatioBps(address owner) external view returns (uint256) {
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        VaultAccount storage account = _vaults[owner];
        if (account.debtAmount == 0) return type(uint256).max;
        uint256 value18 = _collateralValue18(account, tcolPrice, nativePrice);
        return Math.mulDiv(value18, BPS_DENOMINATOR, account.debtAmount);
    }

    function isLiquidatable(address owner) external view returns (bool) {
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        VaultAccount storage account = _vaults[owner];
        if (account.debtAmount == 0) return false;
        uint256 value18 = _collateralValue18(account, tcolPrice, nativePrice);
        uint256 ratioBps = Math.mulDiv(value18, BPS_DENOMINATOR, account.debtAmount);
        return ratioBps < liquidationThresholdBps;
    }

    /// @notice tCOL price (8 decimals) where this vault hits the liquidation threshold.
    /// Returns 0 if native collateral alone is enough. Returns max if no tCOL is held.
    function getLiquidationPriceTcol(address owner) external view returns (uint256) {
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        VaultAccount storage account = _vaults[owner];
        if (account.debtAmount == 0) return 0;
        uint256 requiredValue18 = Math.mulDiv(account.debtAmount, liquidationThresholdBps, BPS_DENOMINATOR);
        uint256 nativeValue18 = _value18(account.nativeAmount, 18, nativePrice);
        if (requiredValue18 <= nativeValue18) return 0;
        if (account.tcolAmount == 0) return type(uint256).max;
        uint256 requiredTcolValue18 = requiredValue18 - nativeValue18;
        return _priceForValue18(requiredTcolValue18, account.tcolAmount, tcolDecimals);
    }

    /// @notice Native QMS price (8 decimals) where this vault hits the liquidation threshold.
    /// Returns 0 if tCOL collateral alone is enough. Returns max if no native QMS is held.
    function getLiquidationPriceNative(address owner) external view returns (uint256) {
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        VaultAccount storage account = _vaults[owner];
        if (account.debtAmount == 0) return 0;
        uint256 requiredValue18 = Math.mulDiv(account.debtAmount, liquidationThresholdBps, BPS_DENOMINATOR);
        uint256 tcolValue18 = _value18(account.tcolAmount, tcolDecimals, tcolPrice);
        if (requiredValue18 <= tcolValue18) return 0;
        if (account.nativeAmount == 0) return type(uint256).max;
        uint256 requiredNativeValue18 = requiredValue18 - tcolValue18;
        return _priceForValue18(requiredNativeValue18, account.nativeAmount, 18);
    }

    // ---------- Collateral ----------

    function depositTcol(uint256 amount) external whenNotPaused nonReentrant {
        require(amount > 0, "Vault: zero amount");
        _vaults[msg.sender].tcolAmount += amount;
        emit TcolDeposited(msg.sender, amount);
        tcol.safeTransferFrom(msg.sender, address(this), amount);
    }

    function depositNative() external payable whenNotPaused nonReentrant {
        require(msg.value > 0, "Vault: zero amount");
        _vaults[msg.sender].nativeAmount += msg.value;
        emit NativeDeposited(msg.sender, msg.value);
    }

    function withdrawTcol(uint256 amount) external whenNotPaused nonReentrant {
        require(amount > 0, "Vault: zero amount");
        VaultAccount storage account = _vaults[msg.sender];
        require(account.tcolAmount >= amount, "Vault: insufficient tcol");
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        uint256 newTcolAmount = account.tcolAmount - amount;
        _requireHealthy(account.debtAmount, newTcolAmount, account.nativeAmount, tcolPrice, nativePrice);

        account.tcolAmount = newTcolAmount;
        emit TcolWithdrawn(msg.sender, amount);
        tcol.safeTransfer(msg.sender, amount);
    }

    function withdrawNative(uint256 amount) external whenNotPaused nonReentrant {
        require(amount > 0, "Vault: zero amount");
        VaultAccount storage account = _vaults[msg.sender];
        require(account.nativeAmount >= amount, "Vault: insufficient native");
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        uint256 newNativeAmount = account.nativeAmount - amount;
        _requireHealthy(account.debtAmount, account.tcolAmount, newNativeAmount, tcolPrice, nativePrice);

        account.nativeAmount = newNativeAmount;
        emit NativeWithdrawn(msg.sender, amount);
        (bool success,) = msg.sender.call{value: amount}("");
        require(success, "Vault: native transfer failed");
    }

    // ---------- Debt ----------

    function mintLusd(uint256 amount) external whenNotPaused nonReentrant {
        require(amount > 0, "Vault: zero amount");
        VaultAccount storage account = _vaults[msg.sender];
        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        uint256 value18 = _collateralValue18(account, tcolPrice, nativePrice);
        uint256 maxDebt = Math.mulDiv(value18, BPS_DENOMINATOR, minCollateralRatioBps);
        require(account.debtAmount + amount <= maxDebt, "Vault: exceeds max debt");

        uint256 feeAmount = Math.mulDiv(amount, mintFeeBps, BPS_DENOMINATOR);
        if (feeAmount > 0) {
            require(feeReceiver != address(0), "Vault: zero fee receiver");
        }
        uint256 netAmount = amount - feeAmount;

        account.debtAmount += amount;
        emit LusdMinted(msg.sender, amount, feeAmount, netAmount);
        lusd.mint(msg.sender, netAmount);
        if (feeAmount > 0) {
            lusd.mint(feeReceiver, feeAmount);
        }
    }

    function repay(uint256 amount) external nonReentrant {
        require(amount > 0, "Vault: zero amount");
        VaultAccount storage account = _vaults[msg.sender];
        require(account.debtAmount > 0, "Vault: no debt");
        uint256 repayAmount = amount < account.debtAmount ? amount : account.debtAmount;

        account.debtAmount -= repayAmount;
        emit DebtRepaid(msg.sender, repayAmount);
        lusd.burnFrom(msg.sender, repayAmount);
    }

    /// @notice Liquidate an underwater vault. Seizes tCOL first, then native QMS.
    /// If all collateral is seized and debt remains, remaining debt is written off.
    function liquidate(address owner, uint256 repayAmount) external nonReentrant returns (uint256, uint256) {
        require(owner != msg.sender, "Vault: cannot liquidate own vault");
        require(repayAmount > 0, "Vault: zero amount");
        VaultAccount storage account = _vaults[owner];
        require(account.debtAmount > 0, "Vault: no debt");

        (uint256 tcolPrice, uint256 nativePrice) = _freshPrices();
        uint256 value18 = _collateralValue18(account, tcolPrice, nativePrice);
        uint256 ratioBps = Math.mulDiv(value18, BPS_DENOMINATOR, account.debtAmount);
        require(ratioBps < liquidationThresholdBps, "Vault: not liquidatable");

        uint256 actualRepay = repayAmount < account.debtAmount ? repayAmount : account.debtAmount;
        if (actualRepay < account.debtAmount) {
            uint256 minPartialRepay = Math.mulDiv(
                account.debtAmount,
                MIN_PARTIAL_LIQUIDATION_BPS,
                BPS_DENOMINATOR
            );
            require(actualRepay >= minPartialRepay, "Vault: repay too small");
        }
        uint256 targetValue18 = Math.mulDiv(actualRepay, BPS_DENOMINATOR + liquidationBonusBps, BPS_DENOMINATOR);

        // Round seized amounts down: the liquidator must never receive more
        // collateral value than repay * (1 + bonus). Rounding up would let a
        // 1-wei repayment seize a whole collateral unit worth far more.
        uint256 seizedTcol = _amountForValueFloor(targetValue18, tcolPrice, tcolDecimals);
        if (seizedTcol > account.tcolAmount) seizedTcol = account.tcolAmount;
        uint256 seizedTcolValue18 = _value18(seizedTcol, tcolDecimals, tcolPrice);

        uint256 seizedNative = 0;
        if (seizedTcolValue18 < targetValue18) {
            uint256 remainingValue18 = targetValue18 - seizedTcolValue18;
            seizedNative = _amountForValueFloor(remainingValue18, nativePrice, 18);
            if (seizedNative > account.nativeAmount) seizedNative = account.nativeAmount;
        }

        account.tcolAmount -= seizedTcol;
        account.nativeAmount -= seizedNative;
        account.debtAmount -= actualRepay;

        uint256 writtenOffDebt = 0;
        if (account.tcolAmount == 0 && account.nativeAmount == 0 && account.debtAmount > 0) {
            writtenOffDebt = account.debtAmount;
            account.debtAmount = 0;
        }

        if (writtenOffDebt > 0) {
            emit BadDebtWrittenOff(owner, writtenOffDebt);
        }
        emit VaultLiquidated(owner, msg.sender, actualRepay, seizedTcol, seizedNative);

        lusd.burnFrom(msg.sender, actualRepay);
        if (seizedTcol > 0) {
            tcol.safeTransfer(msg.sender, seizedTcol);
        }
        if (seizedNative > 0) {
            (bool success,) = msg.sender.call{value: seizedNative}("");
            require(success, "Vault: native transfer failed");
        }

        return (seizedTcol, seizedNative);
    }

    // ---------- Admin ----------

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function setMinCollateralRatioBps(uint256 newRatioBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newRatioBps > liquidationThresholdBps, "Vault: ratio must exceed threshold");
        require(newRatioBps <= 100000, "Vault: ratio too high");
        minCollateralRatioBps = newRatioBps;
        emit MinCollateralRatioUpdated(newRatioBps);
    }

    function setLiquidationThresholdBps(uint256 newThresholdBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newThresholdBps >= BPS_DENOMINATOR, "Vault: threshold below 100%");
        require(newThresholdBps < minCollateralRatioBps, "Vault: threshold must be below min ratio");
        liquidationThresholdBps = newThresholdBps;
        emit LiquidationThresholdUpdated(newThresholdBps);
    }

    function setLiquidationBonusBps(uint256 newBonusBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newBonusBps <= 5000, "Vault: bonus too high");
        liquidationBonusBps = newBonusBps;
        emit LiquidationBonusUpdated(newBonusBps);
    }

    function setMintFeeBps(uint256 newFeeBps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newFeeBps <= 1000, "Vault: fee too high");
        if (newFeeBps > 0) {
            require(feeReceiver != address(0), "Vault: zero fee receiver");
        }
        mintFeeBps = newFeeBps;
        emit MintFeeUpdated(newFeeBps);
    }

    function setFeeReceiver(address newFeeReceiver) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newFeeReceiver != address(0), "Vault: zero fee receiver");
        feeReceiver = newFeeReceiver;
        emit FeeReceiverUpdated(newFeeReceiver);
    }

    function setMaxPriceAge(uint256 newMaxPriceAge) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newMaxPriceAge >= 60, "Vault: price age too small");
        require(newMaxPriceAge <= 30 days, "Vault: price age too large");
        maxPriceAge = newMaxPriceAge;
        emit MaxPriceAgeUpdated(newMaxPriceAge);
    }

    function setTcolOracle(address newOracle) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newOracle != address(0), "Vault: zero oracle");
        require(IOracle(newOracle).decimals() == 8, "Vault: oracle decimals");
        tcolOracle = IOracle(newOracle);
        emit TcolOracleUpdated(newOracle);
    }

    function setNativeOracle(address newOracle) external onlyRole(DEFAULT_ADMIN_ROLE) {
        require(newOracle != address(0), "Vault: zero oracle");
        require(IOracle(newOracle).decimals() == 8, "Vault: oracle decimals");
        nativeOracle = IOracle(newOracle);
        emit NativeOracleUpdated(newOracle);
    }

    // ---------- Internal ----------

    function _freshPrices() internal view returns (uint256 tcolPrice, uint256 nativePrice) {
        tcolPrice = _freshPrice(tcolOracle);
        nativePrice = _freshPrice(nativeOracle);
    }

    function _freshPrice(IOracle oracle) internal view returns (uint256) {
        (uint256 price, uint256 updatedAt) = oracle.latestPrice();
        require(price > 0, "Vault: invalid price");
        require(updatedAt > 0 && updatedAt <= block.timestamp, "Vault: invalid price time");
        require(block.timestamp - updatedAt <= maxPriceAge, "Vault: stale price");
        return price;
    }

    function _collateralValue18(
        VaultAccount storage account,
        uint256 tcolPrice,
        uint256 nativePrice
    ) internal view returns (uint256) {
        return _value18(account.tcolAmount, tcolDecimals, tcolPrice) + _value18(account.nativeAmount, 18, nativePrice);
    }

    function _requireHealthy(
        uint256 debtAmount,
        uint256 tcolAmount,
        uint256 nativeAmount,
        uint256 tcolPrice,
        uint256 nativePrice
    ) internal view {
        if (debtAmount == 0) return;
        uint256 value18 = _value18(tcolAmount, tcolDecimals, tcolPrice) + _value18(nativeAmount, 18, nativePrice);
        uint256 ratioBps = Math.mulDiv(value18, BPS_DENOMINATOR, debtAmount);
        require(ratioBps >= minCollateralRatioBps, "Vault: below minimum collateral ratio");
    }

    function _value18(uint256 amount, uint256 decimals, uint256 price8) internal pure returns (uint256) {
        if (decimals <= 18) {
            return Math.mulDiv(amount, price8 * (10 ** (18 - decimals)), 1e8);
        }
        return Math.mulDiv(amount, price8, 10 ** (decimals - 10));
    }

    function _amountForValueFloor(
        uint256 value18,
        uint256 price8,
        uint256 decimals
    ) internal pure returns (uint256) {
        if (decimals <= 18) {
            return Math.mulDiv(value18, 10 ** (decimals + 8), price8 * 1e18, Math.Rounding.Floor);
        }
        return Math.mulDiv(value18, 10 ** (decimals - 10), price8, Math.Rounding.Floor);
    }

    function _priceForValue18(uint256 value18, uint256 amount, uint256 decimals) internal pure returns (uint256) {
        if (decimals <= 18) {
            return Math.mulDiv(value18, 1e8, amount * (10 ** (18 - decimals)));
        }
        return Math.mulDiv(value18, 10 ** (decimals - 10), amount);
    }
}
