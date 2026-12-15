# Deploying LiberSwap

LiberSwap deploys as a static frontend. Market, token, chart, trade, and holder data load directly in the browser from QMS RPC and the public QMSScan API, so **no indexer, database, or paid backend host is required**.

The Rust indexer remains optional. It can serve the same data from a local SQLite cache, which reduces QMSScan traffic and latency. It is not part of the required Vercel path.

For Cloudflare Pages hosting or a Cloudflare proxy/WAF in front of Vercel, see [`CLOUDFLARE.md`](CLOUDFLARE.md). The repo includes `_redirects` and `_headers` for Cloudflare Pages, but Bot Fight Mode, WAF rules, and rate limits are account-level settings and must be enabled after the domain is on Cloudflare.

## Vercel (frontend)

### What is already configured

- `vercel.json` at the repository root runs `npm --prefix frontend ci --include=dev`, builds `frontend`, and publishes `frontend/dist`.
- The same file rewrites unknown paths to `index.html`, so refreshing `/stablecoin`, `/dex`, or `/market/<pair>` does not return 404.
- The app imports public contract addresses from `deployments/qms-testnet.json` at build time, so that folder must stay in the upload. `.vercelignore` keeps `.env`, contracts, the indexer, and local scripts out, but not `deployments`.
- `frontend/vercel.json` only adds the SPA rewrite for the optional `frontend` Root Directory; it does not change the install or build command.
- A missing `VITE_INDEXER_URL` is valid. The frontend uses direct QMS RPC plus QMSScan mode. If a URL is supplied, it must be public HTTPS and must not point to localhost.

### Steps

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Leave **Root Directory** empty (repository root). The root `vercel.json` handles the frontend build, and the build needs the sibling `deployments/` folder. If you set the Root Directory to `frontend` anyway, also enable **Include source files outside of the Root Directory in the Build Step** in the project settings, otherwise the build cannot find `deployments/qms-testnet.json`.
4. Do **not** add `VITE_INDEXER_URL`. Direct mode is the recommended production setup.
5. Keep the project on Node 22.12+ or 24 (Vite 8 requirement). Vercel's current default satisfies this.
6. Deploy.
7. Open `/stablecoin` and refresh the page. It should load directly, not 404.
8. Connect a wallet, switch to QMS Testnet (chain ID `19480`), and check Swap, Liquidity, and Stablecoin.
9. Open `/market`, `/market/0x0e41877405fd3928dde82390065b10be004954e7`, `/dex`, and `/liquidity` and confirm live data appears.
10. Check the browser console for errors and confirm the footer disclaimer is visible on every page.

### Optional indexer URL

| Name | Value | Required |
| --- | --- | --- |
| `VITE_INDEXER_URL` | Public HTTPS indexer URL, no trailing slash | No |
| `VITE_*` | Any other public build-time value | No |

If the indexer is deployed later, add `VITE_INDEXER_URL` for Production and Preview, then redeploy the frontend. Without it, the app continues to use direct QMS RPC and QMSScan.

Never put a private key in Vercel. The frontend only needs public data. Testnet deployment keys stay in the root `.env`, which is git-ignored.

## Optional indexer

The repository still includes the Rust indexer and Dockerfile. Use it only if you want cached market data or want to reduce reliance on QMSScan.

### Requirements

- A long-running process with a persistent disk for `indexer.db`
- A public HTTPS endpoint
- CORS allowing the Vercel domain

### Environment

```text
RPC_URL=https://rpc.testnet.qms.finance
DEPLOYMENTS_PATH=/app/deployments/qms-testnet.json
DATABASE_PATH=/data/indexer.db
API_ADDR=0.0.0.0:8080
CORS_ORIGIN=https://your-project.vercel.app
START_BLOCK=85800
CONFIRMATIONS=2
BATCH_BLOCKS=50
POLL_SECS=5
```

Notes:

- `API_ADDR` must bind `0.0.0.0` (not `127.0.0.1`) to accept traffic from outside the host. If `API_ADDR` is unset and `PORT` is set, the indexer binds `0.0.0.0:$PORT`.
- `CORS_ORIGIN` is an exact, comma-separated allowlist. Add the production domain and any preview domains. A public read-only API can use `*`.
- `DEPLOYMENTS_PATH` must point to `deployments/qms-testnet.json` inside the deployed container or server.
- The first start backfills history from `START_BLOCK`, so the first sync can take a while.
- Do not point `DATABASE_PATH` inside an ephemeral filesystem; the index resets on every deploy.

### Minimal container

Build from the repository root so the indexer can read the deployment JSON:

```dockerfile
FROM rust:1-slim-bookworm AS build
# rustls/aws-lc-sys and bundled SQLite need a C/C++ toolchain, CMake, make, and Perl.
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential cmake make perl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY indexer/Cargo.toml indexer/Cargo.lock ./indexer/
COPY indexer/src ./indexer/src
RUN cd indexer && cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libgcc-s1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/indexer/target/release/indexer /usr/local/bin/indexer
COPY deployments/qms-testnet.json /app/deployments/qms-testnet.json
ENV DEPLOYMENTS_PATH=/app/deployments/qms-testnet.json \
    DATABASE_PATH=/data/indexer.db \
    PORT=8080 \
    CORS_ORIGIN=*
EXPOSE 8080
VOLUME ["/data"]
CMD ["indexer"]
```

Build and run:

```bash
docker build -f indexer/Dockerfile -t liberswap-indexer .
docker run -p 8080:8080 -v liberswap-data:/data liberswap-indexer
```

Serve it behind HTTPS (Caddy, nginx, Cloudflare Tunnel, or the platform TLS). The Vercel app is HTTPS, so a plain HTTP indexer is blocked as mixed content.

`render.yaml` remains in the repository as an optional blueprint, but Render is not required and no paid host is part of the submission path.

## Deployment checklist

- [ ] Vercel build succeeds without `VITE_INDEXER_URL`
- [ ] `/stablecoin`, `/dex`, and a `/market/<pair>` URL load after a hard refresh
- [ ] Wallet connects and is on chain ID `19480`
- [ ] Swap and Stablecoin reads work
- [ ] Market shows pairs and the lUSD/WETH row
- [ ] Charts, trades, and holders load from QMSScan
- [ ] No private key or `.env` file is committed

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Market data fails to load | QMSScan or RPC unreachable from the browser | Open `https://testnet.qmsscan.io` and retry. If QMSScan rate-limits, deploy the optional indexer and set `VITE_INDEXER_URL`. |
| Vercel build: `must use HTTPS` or `points to localhost` | A configured indexer URL is not public HTTPS | Remove `VITE_INDEXER_URL` for direct mode, or use a public HTTPS indexer URL |
| Direct route returns 404 | Root Directory changed to `frontend` | Keep the repository root. If you must use `frontend`, add the SPA rewrite yourself and enable access to files outside the Root Directory |
| Wallet connect works but reads fail | Wallet or RPC is on the wrong network | Switch to QMS Testnet, chain ID `19480` |
| Charts are empty | The pair has no swaps yet | Use a pool with swap history, or add liquidity and make a small swap |
