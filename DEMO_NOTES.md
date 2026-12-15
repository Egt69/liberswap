# Demo Notes and Known Limitations

## Demo script

1. Open `/` (landing page), then press **Open app**.
2. Open `/market`. Show the real pairs (kUSDC/kUSDT, QMS/kUSDC, QMS/kUSDT, lUSD/WETH, plus launched tokens), timeframe switch, and search.
3. Open the SMKT token page. Show the chart, holders tab, token info, and risk summary. SMKT is the smoke-test launch created through the factory.
4. On `/dex`, swap a small amount between kUSDC and kUSDT, then try native QMS → kUSDC. The trade list, candles, and volume update automatically after the swap is indexed by QMSScan.
5. On `/liquidity`, add a small amount to the kUSDC/kUSDT pool (approve first if asked), then remove a small amount.
6. On `/faucet`, claim 25 kUSDC and 25 kUSDT with a fresh wallet.
7. On `/stablecoin`, show the live lUSD token, the deployed Vault, the example vault (1 WETH collateral / 600 lUSD debt), both administrator-managed testnet price feeds, and the seeded lUSD/WETH pool. Deposit a small amount of native QMS, mint lUSD, then repay it. Use the owner-only price feed panel only in a controlled test.
8. On `/launch`, create a throwaway token with a small kUSDC liquidity amount. Click **Approve & Launch token**, confirm both transactions in the wallet, then open the new pair from the Done step or find the token on `/dex` under "Launched tokens".

## Public deployment

- The frontend works without an indexer: Market, charts, volume, holders, and trade history load directly from QMS RPC and QMSScan. See [`DEPLOYMENT.md`](DEPLOYMENT.md).
- `VITE_INDEXER_URL` is optional. A build without it uses direct mode and never falls back to localhost.
- The optional Rust indexer can cache the same data, but no Render, database, or paid backend host is required.
- Swap, Liquidity, and Stablecoin read contracts directly from QMS Testnet.

## Known limitations

- Testnet only. Contracts are experimental and unaudited. Tokens have no real value.
- Only kUSDC and kUSDT (2B supply each) plus native QMS are the base tokens. Both stables use a labeled $1 testnet assumption in the indexer.
- lUSD is a testnet CDP token with no real value. Its two price feeds are administrator-managed `MockOracle` contracts, not market feeds. Lowering a price can make vaults liquidatable, and the administrator controls the testnet prices. This is not a production stablecoin.
- Candles come from swap execution prices. A pair with no swaps shows an empty chart state.
- Direct mode asks QMSScan for holders and token transfers. The public explorer can rate-limit heavy use; the optional indexer is a fallback for that case.
- When the optional indexer is running, holders are tracked from start block 85800 and new pairs are discovered in a second pass inside the same batch.
- The launch flow stores the logo URL and description on the token contract. The website field is display-only in the current UI and is not stored on-chain.
- Launched token source is not automatically verified on QMSScan. The factory gates the code shape, but each token instance still needs its own verification step if the source should be published on the explorer.
- The main frontend bundle is large and route-level code splitting is not done yet.
- Live updates are polled automatically. Timers are never treated as exact because QMS block time is probabilistic. The optional indexer only processes finalized blocks.
- If QMS Testnet restarts from a new genesis, redeploy with the scripts in the root README and restart the optional indexer against the new JSON addresses.
