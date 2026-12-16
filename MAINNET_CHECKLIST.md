# Mainnet readiness checklist

LiberSwap is deployed on QMS **Testnet** only. Every item below is **open**. Nothing in this repository is an audit, and no production deployment should be treated as safe until these items are completed and reviewed.

## Critical — must be done before mainnet

1. **Replace the mock oracle.** The Vault currently reads two `MockOracle` feeds that are updated by an administrator. Move to a decentralized feed (Chainlink, Pyth, or a community oracle), keep the 8-decimal interface, and add explicit checks for staleness, outliers, and manipulation.
2. **Add timelock or multisig for admin actions.** All admin functions in the Vault and related contracts are currently role-gated to a single deployer account. Put upgrades, oracle changes, parameter changes, and emergency actions behind a timelock and/or a multisig, with documented roles and recovery steps.
3. **Get an independent security audit.** Commission a third-party review of the DEX port, Vault, liquidation path, and deployment scripts. Publish the scope, findings, and fixes. Do not describe the protocol as audited until that review is complete.

## High — do before mainnet

4. **Shorten `maxPriceAge`.** It is currently `1 days`. Reduce it to 1–2 hours so a stale price cannot keep a position open for a full day. This parameter has **not** been changed on testnet yet.
5. **Expand liquidation tests.** Cover extreme price drops, bad-debt write-off, partial liquidation boundaries, and rounding at small amounts. Include assertions for collateral accounting and debt invariants after each scenario.
6. **Fork test the DEX port.** Run a fork test against the deployed Uniswap V2 reference and verify that the computed init code hash matches the `UniswapV2Pair` bytecode used by the factory.

## Current testnet state

- Oracle: administrator-updated `MockOracle`, 8 decimals.
- Admin control: single deployer account; no timelock or multisig.
- `maxPriceAge`: `1 days`.
- Audit: none. The contracts are experimental and unaudited.

See [`contracts/STABLECOIN_NOTES.md`](contracts/STABLECOIN_NOTES.md) for the CDP design and [`contracts/PORTING_NOTES.md`](contracts/PORTING_NOTES.md) for DEX provenance.
