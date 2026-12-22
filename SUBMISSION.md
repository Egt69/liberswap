# LiberSwap — QMS Builder Program Cohort II

**Testnet only. Experimental and unaudited. Tokens have no real value.**

LiberSwap is a working DeFi application on QMS Testnet: a Uniswap V2-style DEX with native QMS support, a live token launch flow, a market screener that reads QMS directly, and an lUSD collateralized debt position (CDP) stablecoin with a real Vault, administrator-managed testnet price feeds, and a seeded lUSD/WETH pool.

## What is live

- Chain: QMS Testnet, chain ID `19480`
- App: React frontend with Swap, Liquidity, Market, Stablecoin, Launch, Faucet, Docs, and Disclaimer pages
- Data: direct browser reads from QMS RPC and the public QMSScan API for pools, candles, trades, volume, and holders. An optional Rust indexer can serve the same data from a cache.
- Contracts: DEX factory/router, WETH9 wrapper for native QMS, kUSDC/kUSDT, launch factory, faucet, lUSD token, Vault, two administrator-managed testnet price feeds, and the lUSD/WETH pair

All active addresses are in [`deployments/qms-testnet.json`](deployments/qms-testnet.json). The app reads swap, liquidity, Vault, and Market state directly from QMS Testnet, so a static Vercel deployment needs no separate data server.

## The lUSD stablecoin

lUSD is an ERC-20 minted only by the Vault. A user deposits WETH or native QMS as collateral and mints lUSD against it.

- Minimum collateral ratio: 150%
- Liquidation threshold: 130%, with a 5% liquidation bonus
- Partial liquidations must repay at least 1% of the debt
- No interest, no governance token, no real-world backing
- WETH and lUSD repayments use exact-amount approvals; swaps use `MAX_UINT`
- Prices come from two owner-updated `MockOracle` contracts, explicitly labeled testnet price feeds
- Vault rejects prices older than 30 days
- The Stablecoin page reads the token, Vault, price feeds, supply, and pool reserves directly from chain

Example state at deployment: 1 WETH collateral and 600 lUSD debt in the deployer vault, an lUSD/WETH pool seeded with 500 lUSD and 0.5 WETH, and 100 lUSD left in the deployer wallet for swaps and liquidity tests.

## Why it fits QMS

- Native QMS is a first-class asset: it can be swapped, pooled, and used as Vault collateral
- The app integrates the predeployed QWAP pools with their real tokens, routers, and wrapping rules
- The frontend handles QMS as the native asset while still using standard WETH9/WQMS wrappers under the hood
- The optional indexer follows QMS finality and only processes finalized blocks
- Contracts are deployed and exercised on QMS Testnet, not a local fork

## Run locally

```powershell
npm --prefix frontend run dev
```

Open `http://localhost:5173`. Market data loads directly from QMS RPC and QMSScan, so no indexer is required. The app uses only the built-in Liber Wallet smart-account connector; browser extensions are hidden to avoid conflicts. A testnet key belongs in the root `.env` only; it is ignored by git and never printed by the app.

To run the optional indexer anyway:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-indexer.ps1
```

## Demo in five minutes

1. Landing page → **Open app** → Market: show live pairs and the lUSD/WETH row (labeled LiberUSD/QMS in the UI).
2. Swap: trade kUSDC → kUSDT, then open the lUSD link and quote QMS → lUSD.
3. Liquidity: add and remove a small amount from kUSDC/kUSDT or lUSD/WETH.
4. Stablecoin: show the live supply, example vault health, both testnet price feeds, and the seeded pool; deposit a little QMS, mint lUSD, repay it, and withdraw.
5. Faucet and Launch: claim test tokens and walk through the guided token launch review flow.

The longer script and known limitations are in [`DEMO_NOTES.md`](DEMO_NOTES.md). Vercel and optional indexer hosting steps are in [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Engineering notes

- 35 Foundry tests cover the DEX, launch, faucet, and Vault/CDP logic
- Frontend production build and TypeScript checks pass
- The swap UI blocks invalid slippage (over 50%), invalid deadlines, insufficient balances, and missing direct pools
- The app never auto-switches the selected token; it shows suggested direct-pool partners instead
- Built-in tokens, including lUSD, have bundled logos; launched tokens use their uploaded logo or a deterministic fallback
- The app has no verification badges and no verified-only filtering

## Honest limitations

- Everything is testnet software with no monetary value and no audit
- The two lUSD price feeds are administrator-managed testnet feeds, not market prices; the deployer can change them
- Market history, candles, and volume work without an indexer through QMSScan. The optional indexer reduces latency and keeps a private database, but it is not required for the Vercel deployment.
- The app is deployed at https://liberswap.vercel.app (wallet entry: https://liberswap.vercel.app/wallet)
- The frontend bundle is not route-split yet

## Verifiable identity

- X: https://x.com/CryptoYef
- Live demo: https://liberswap.vercel.app/
- Wallet entry: https://liberswap.vercel.app/wallet

## 90-day plan (dated)

- **2026-12-22 → 2027-01-20 (days 1–30):** independent review of Vault and liquidation math; finish the fresh-wallet demo flow; label all USD values as testnet mock values.
- **2027-01-21 → 2027-02-19 (days 31–60):** design a production-grade oracle with multiple independent feeds; remove mock-price displays from the public UI; expand signing-prompt decoding.
- **2027-02-20 → 2027-03-22 (days 61–90):** route-level code splitting, deployment hardening, more launch/liquidity analytics in the optional indexer, and documentation aligned with code.

This is a plan, not a claim that the work is complete or audited.
