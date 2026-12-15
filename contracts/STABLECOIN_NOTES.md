# lUSD CDP Design

lUSD is a testnet-only collateralized debt position (CDP) stablecoin. It is an
ERC-20 minted exclusively by the Vault and backed by WETH and native QMS.

## Contracts

- `LUSDToken.sol`: OpenZeppelin ERC-20. Minting and burning require
  `MINTER_ROLE`, granted to the Vault at deployment.
- `Vault.sol`: one position per address. Tracks WETH collateral, native QMS
  collateral, and lUSD debt.
- `IOracle.sol`: USD price interface with 8 decimals.
- `MockOracle.sol`: owner-updated testnet price feed. It is not a production
  oracle and does not read DEX spot prices.

OpenZeppelin Contracts v5.7.0 is used under the MIT license.

## Vault mechanics

- Collateral value is the sum of WETH and native QMS value, normalized to 18
  decimals in USD.
- The deployment script sets a 150% minimum collateral ratio, a 130%
  liquidation threshold, a 5% liquidation bonus, a 0% mint fee, and a 30-day
  maximum oracle age. The admin can update these parameters within their
  bounds.
- Users deposit and withdraw WETH or native QMS, mint lUSD, and repay lUSD.
  Withdrawals are rejected if the position would fall below the minimum ratio.
- A position becomes liquidatable below the 130% threshold. Partial
  liquidations must repay at least 1% of the debt.
- Liquidation repays debt and transfers collateral plus the bonus to the
  liquidator, taking WETH first and then native QMS.
- If all collateral is seized and debt remains, the Vault writes off the bad
  debt and emits `BadDebtWrittenOff`.
- Pause blocks deposits, withdrawals, and minting. Repayments and liquidations
  remain available.

## Approvals and safety

- lUSD repayment uses an exact-amount allowance to the Vault. Swap approvals in
  the frontend use `MAX_UINT`; Vault and liquidity approvals use exact amounts.
- Every user-facing state-changing function uses `ReentrancyGuard` and follows
  checks-effects-interactions.
- `SafeERC20` is used for WETH transfers.
- Zero prices and stale prices are rejected. Oracle freshness is checked before
  every collateral valuation.
- The Vault has no `receive` function. Native QMS must enter through
  `depositNative()`.
- Liquidation is public and does not depend on the frontend.

## Testnet limitations

- Prices are administrator-managed mocks. The owner can change them, including
  in a way that makes positions liquidatable.
- There is one position per address, no dynamic stability fee, and no
  liquidation auction.
- Fee-on-transfer collateral is not supported.
- The contracts are experimental and unaudited. lUSD has no real value.
