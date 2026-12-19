# LiberSwap Frontend

React + TypeScript interface for LiberSwap on QMS Testnet. Testnet only.

## Run

From the repository root:

```powershell
npm --prefix frontend run dev
```

Open `http://localhost:5173`.

Production build:

```powershell
npm --prefix frontend run build
```

Market, chart, trade, volume, and holder data load directly from QMS RPC and
QMSScan. The optional Rust indexer can be enabled with `VITE_INDEXER_URL`; it is
not required for the app to work.

## Pages

- `/` — home with live network status and module entry points.
- `/dex` — swap with direct-pool routing, slippage and deadline controls, price
  impact, pool stats, and recent swaps.
- `/liquidity` — add or remove liquidity, with exact-amount approvals and
  native QMS support.
- `/market` — screener with pairs, timeframes, filters, watchlist, recent
  views, sparklines, and QWAP pools.
- `/market/:pairAddress` — token page with charts, stats, trades, liquidity
  events, holders, token info, and a compact swap box.
- `/stablecoin` — lUSD CDP: vault health, WETH or native QMS collateral, mint,
  repay, withdraw, liquidate, and testnet price feeds.
- `/launch` — guided token launch with review and liquidity steps.
- `/faucet` — claim 25 kUSDC and 25 kUSDT every 6 hours per wallet.
- `/docs` and `/disclaimer` — documentation and risk disclosures.

## Configuration

- Chain: QMS Testnet `19480`
- RPC: `https://rpc.testnet.qms.finance`
- Wallet: built-in Liber Wallet only (hybrid ECDSA + ML-DSA-44 smart account); browser extensions are hidden
- Contract addresses: imported from `../deployments/qms-testnet.json`
- `VITE_INDEXER_URL`: optional; when unset, market data is read directly in the
  browser
- `VITE_RPC_URL` / `VITE_EXPLORER_URL`: optional overrides for the defaults in
  the deployment file
- Theme: dark by default, with a light theme toggle. The choice persists in
  `localStorage` under `liberswap-theme`.

## Transaction handling

- Gas limit is the estimate multiplied by 120%.
- `maxFeePerGas` is twice the base fee plus the priority fee, with a 0.1 gwei
  fallback when the chain estimate is unavailable.
- Swap approvals use `MAX_UINT`; liquidity and Vault approvals use exact
  amounts.
- Slippage is capped at 50% (`5000` bps) with an inline error and blocked
  submit. The default deadline is 20 minutes and can be set from 1 to 180
  minutes.
- The app never silently switches the selected token. When a direct pool is
  missing, it shows suggested direct-pool partners instead.
- Contract reverts are translated into plain English, including stale price,
  ratio below minimum, low allowance, low balance, pool-curve rejection, and
  wallet rejection.

## Known limits

- The main bundle is not route-split yet.
- The build warns that `node:worker_threads` is externalized from a wagmi
  dependency. The injected browser wallet does not depend on that worker.
- QMS block time is probabilistic, so timers and live updates are approximate.
- lUSD is a testnet CDP token. Its two price feeds are administrator-managed
  mocks, not market feeds.
- Manual wallet transactions still require a browser wallet smoke test.
