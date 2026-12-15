# LiberSwap Indexer

The indexer is an optional Rust service that reads QMS Testnet events from RPC,
stores derived state in SQLite, and serves it over a small HTTP API. The
frontend can read market data directly without it; the indexer is useful when
you want lower latency, cached history, or a private data source.

## Configuration

Defaults when the corresponding environment variable is unset:

- RPC: `https://rpc.testnet.qms.finance`
- Deployments: `../deployments/qms-testnet.json`
- Database: `indexer.db` in this folder
- API: `127.0.0.1:8080`; if `API_ADDR` is unset and `PORT` is set, binds
  `0.0.0.0:$PORT`
- CORS: `http://localhost:5173,http://127.0.0.1:5173`
- Start block: `85800`
- Confirmations: `2`
- Batch: `50` blocks
- Poll interval: `5` seconds

Variable names are documented in `.env.example`. The process reads environment
variables directly and does not load `.env` automatically.

## Run

From the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-indexer.ps1
```

Build without running:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-indexer.ps1 -BuildOnly
```

On a standard Rust installation:

```bash
cd indexer
cargo run --release
```

The Windows wrapper uses `cargo` from `PATH`. Set the `CARGO` environment
variable to use a specific Cargo executable.

## API

- `GET /health`
- `GET /pairs`
- `GET /pairs/{address}`
- `GET /pairs/{address}/swaps?limit=100`
- `GET /pairs/{address}/volume`
- `GET /pairs/{address}/candles?timeframe=5m&limit=200`
- `GET /pairs/{address}/trades?limit=100`
- `GET /lusd/supply`
- `GET /vaults`
- `GET /vaults/{address}`
- `GET /prices`
- `GET /stats`
- `GET /markets`
- `GET /tokens`
- `GET /tokens/{address}`
- `GET /tokens/{address}/holders`
- `GET /search?q=name-or-symbol-or-address`

## Behavior

- On first start, historical backfill begins at `START_BLOCK`.
- Processing stops at the latest block minus the configured confirmations.
- If the deployment fingerprint changes, cached state is rebuilt.
- The nested `stablecoin` object supplies the active lUSD token, Vault, WETH
  collateral, and mock oracles. Its lUSD/WETH pair is watched alongside factory
  pairs.
- A block-hash change triggers a rebuild from stored raw logs.
- Vault prices are read from the on-chain oracles, never from DEX spot prices.
- Market USD prices use the testnet policy: kUSDC, kUSDT, and lUSD are assumed
  to be $1; WETH and native QMS use the mock oracle; other tokens derive a price
  from a pair with a known quote side.
