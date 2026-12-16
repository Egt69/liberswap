# LiberSwap — QMS Testnet

**Testnet only. Experimental and unaudited. Tokens have no real value.**

LiberSwap is a working DeFi application on QMS Testnet:

- **DEX** — a Solidity 0.8.30 port of Uniswap V2 with a factory, router, native
  QMS support through WETH9, and seeded kUSDC/kUSDT and QMS pools. The interface
  uses LiberSwap pools and routers only.
- **LiberUSD** — a testnet collateralized debt position (CDP) stablecoin minted by a
  Vault against WETH and native QMS collateral, with two administrator-managed
  testnet price feeds and a seeded LiberUSD/WETH pool. The deployed token keeps its
  original on-chain symbol; the interface displays it as LiberUSD.
- **Market data** — direct browser reads from QMS RPC and the public QMSScan API
  for pairs, candles, trades, volume, and holders. An optional Rust indexer can
  serve the same data from a SQLite cache.
- **Frontend** — Swap, Liquidity, Market, Token, Stablecoin, Launch, Faucet,
  Docs, and Disclaimer pages in a responsive React application.

For the program submission summary, see [`SUBMISSION.md`](SUBMISSION.md). For the
demo script and limitations, see [`DEMO_NOTES.md`](DEMO_NOTES.md). Mainnet
readiness items are tracked in [`MAINNET_CHECKLIST.md`](MAINNET_CHECKLIST.md).

## Active deployment

All active contract addresses live in
[`deployments/qms-testnet.json`](deployments/qms-testnet.json). The indexer and
frontend read from that file.

- Chain: QMS Testnet, chain ID `19480`
- RPC: `https://rpc.testnet.qms.finance`
- Explorer: `https://testnet.qmsscan.io`

If QMS Testnet restarts from a new genesis, rerun the deployment scripts. They
write the new addresses back to the deployment file.

## Quick start

### Contracts

Foundry is required. Copy `.env.example` to `.env` and set a throwaway testnet
key in `PRIVATE_KEY`. Never commit `.env` or paste a private key into logs.

```powershell
cd contracts
forge test
cd ..
powershell -ExecutionPolicy Bypass -File scripts/deploy.ps1
```

Deployment scripts:

- `script/DeploySimple.s.sol` — initial DEX, WETH9, and Router bootstrap.
- `script/DeployBaseV2.s.sol` — base tokens, seeded pools, and faucet.
- `script/DeployLaunch.s.sol` — token launch factory.
- `script/DeployStablecoin.s.sol` — lUSD token, Vault, testnet oracles,
  example position, and lUSD/WETH pool. It is testnet-only and rejects other
  chain IDs. Set `STABLE_DRY_RUN=true` to simulate without writing the JSON.

### Frontend

Node 22.12 or newer is required.

```powershell
npm --prefix frontend run dev
```

Open `http://localhost:5173`. Market, chart, trade, volume, and holder data load
directly from QMS RPC and QMSScan, so the indexer is optional.

### Optional indexer

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-indexer.ps1
```

On a standard Rust installation, run `cargo run --release` inside `indexer/`.
The API listens on `http://127.0.0.1:8080` by default. See
[`indexer/README.md`](indexer/README.md) for configuration and endpoints.

## Frontend pages

- `/` — home with live network status and module entry points.
- `/dex` — swap any pair with a direct pool on LiberSwap or QWAP, including
  native QMS, with slippage and deadline controls, price impact, pool stats, and
  recent swaps.
- `/liquidity` — add or remove liquidity for any pair, including native QMS
  pairs. QWAP pairs use the QWAP router; pairs without a pool get a new
  LiberSwap pool on first deposit.
- `/market` — screener backed by QMS RPC and QMSScan with tabs, timeframes,
  filters, watchlist, recent views, sparklines, and quick actions.
- `/market/:pairAddress` — token page with Lightweight Charts, stats, trades,
  liquidity events, holders, token info, and a compact swap box.
- `/stablecoin` — lUSD CDP dashboard: vault health, deposit WETH or native QMS,
  mint, repay, withdraw, liquidate, and testnet price feeds.
- `/launch` — guided token launch: details, pool and liquidity, review, done.
  Launched tokens are detected on the Swap page.
- `/faucet` — claim 25 kUSDC and 25 kUSDT every 6 hours per wallet.
- `/docs` and `/disclaimer` — full English documentation and risk disclosure.

## Design and safety rules

- Swap approvals use `MAX_UINT`; liquidity and Vault approvals use exact
  amounts.
- Slippage is capped at 50% (`5000` bps) with an inline error and blocked
  submit. The default deadline is 20 minutes and can be set from 1 to 180
  minutes.
- The app never silently switches a selected token. When no direct pool exists,
  it suggests direct-pool partners instead.
- There is no multi-hop routing. QWAP pools use the QWAP router and WQMS;
  LiberSwap pools use the LiberSwap router and WETH.
- lUSD is an ERC-20 with `MINTER_ROLE` held by the Vault. The Vault enforces a
  150% minimum collateral ratio, a 130% liquidation threshold, a 5% liquidation
  bonus, a 1% minimum partial liquidation, and a 30-day maximum oracle age.
- The two lUSD price feeds are owner-updated testnet mocks, clearly labeled in
  the interface. They are not production market oracles.
- Tokens from QWAP are imported with their on-chain symbols, decimals, and
  bundled logos. Every known token shows a logo.
- When enabled, the indexer processes only finalized blocks and resets derived
  state when the deployment fingerprint changes.
- Launch tokens have a fixed supply with no post-deployment mint, transfer tax,
  or blacklist.
- The chain definition uses the predeployed Multicall3 address. The WETH9
  wrapper is deployed by the project because the pre-existing external WETH on
  QMS Testnet is not compatible with the standard deposit flow.

## Deployment

The frontend is a static build. Vercel and Cloudflare Pages configurations are
included:

- [`DEPLOYMENT.md`](DEPLOYMENT.md) — Vercel, optional indexer, and checklist.
- [`CLOUDFLARE.md`](CLOUDFLARE.md) — Cloudflare Pages, proxy/WAF setup, and
  Turnstile guidance.

The repository includes `_headers` and `_redirects` for Cloudflare Pages. Bot
Fight Mode, WAF rules, and rate limits are account/zone settings and must be
enabled after the site is connected to Cloudflare.

## Licenses

- DEX contracts are a Uniswap V2 port under GPL-3.0-only. See
  [`contracts/PORTING_NOTES.md`](contracts/PORTING_NOTES.md) for upstream
  sources and changes. If you share modified DEX code, keep it under GPL-3.0 and
  document your changes.
- Launch, indexer, and frontend code is MIT unless a folder says otherwise.
- OpenZeppelin Contracts is MIT. forge-std is Apache-2.0 or MIT.

## Known limits

See [`DEMO_NOTES.md`](DEMO_NOTES.md) for the complete list. The main points:

- Everything is testnet software with no audit and no real value.
- lUSD prices are centrally managed testnet mocks.
- Direct mode relies on the public QMSScan API and can be rate-limited.
- The frontend bundle is not route-split yet.
- A Docker image for the indexer is provided but has not been tested yet.
