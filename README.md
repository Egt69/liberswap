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
- **Liber Wallet** — a built-in, non-custodial smart-account wallet for QMS
  Testnet using ERC-4337 v0.7 and experimental hybrid ECDSA + ML-DSA-44
  authorization. It is the only wallet connector in the app. See
  [Liber Wallet](#liber-wallet).
- **Market data** — direct browser reads from QMS RPC and the public QMSScan API
  for pairs, candles, trades, volume, and holders. An optional Rust indexer can
  serve the same data from a SQLite cache.
- **Frontend** — Swap, Liquidity, Market, Token, Stablecoin, Launch, Faucet,
  Wallet, Docs, and Disclaimer pages in a responsive React application.

Live demo: https://liberswap.vercel.app/ (wallet: https://liberswap.vercel.app/wallet).
Maintainer on X: https://x.com/CryptoYef.

Related docs: [`SUBMISSION.md`](SUBMISSION.md) for the program submission summary,
[`DEMO_NOTES.md`](DEMO_NOTES.md) for the demo script and limitations,
[`MAINNET_CHECKLIST.md`](MAINNET_CHECKLIST.md) for mainnet readiness, and
[`SECURITY.md`](SECURITY.md) for the wallet threat model. Legacy bundler notes are
in [`BUNDLER.md`](BUNDLER.md); no bundler is used by the current app.

## Active deployment

All active contract addresses live in
[`deployments/qms-testnet.json`](deployments/qms-testnet.json). The indexer and
frontend read from that file.

- Chain: QMS Testnet, chain ID `19480`
- RPC: `https://rpc.testnet.qms.finance`
- Explorer: `https://testnet.qmsscan.io`

If QMS Testnet restarts from a new genesis, rerun the deployment scripts. They
write the new addresses back to the deployment file.

## Liber Wallet

Liber Wallet is a built-in, non-custodial smart-account wallet for Liber Swap ( QMS Testnet).
It uses ERC-4337 v0.7 with experimental hybrid ECDSA + ML-DSA-44 authorization.
**ML-DSA-44 is the NIST FIPS 204 (final) parameter set at Category 2**, using a
32-byte seed, 1,312-byte public key, and 2,420-byte signature. It is the **only**
connector in the app; browser extensions are hidden so they cannot conflict with it.

Allowed claim: *"Experimental hybrid post-quantum signature authorization for
smart accounts on QMS Testnet."* Liber Wallet is **not** a quantum-safe wallet or
chain, the code is **unaudited**, and the chain transaction itself is still sent
by an ECDSA account.

No bundler, VPS, backend, or local service is required. The signed operation is
submitted as a normal transaction through the QMS RPC.

### Two addresses from one phrase

A 24-word BIP-39 phrase produces one seed. Each account index derives:

```
seed
 ├─ ECDSA key at m/44'/60'/0'/0/{index} → Owner address (EOA)
 └─ ML-DSA-44 key via HKDF-SHA256 (label liber-wallet/ml-dsa-44/v1)
Owner address + ML public key → HybridAccountFactory → Smart account address
```

- **Smart account** — a deployed contract. It holds the tokens and QMS, and is
  the address shown in the header and used by dApps. It has **no private key**;
  it accepts a call only when both hybrid signatures are valid.
- **Owner address** — a normal EOA derived from the same phrase. It submits the
  transaction and pays the gas up front. It has its own ECDSA private key. The
  smart account repays that gas from its prefund in the same transaction, so the
  owner only needs a small QMS float (about 0.05 QMS).

Importing the same phrase recreates both addresses exactly. Adding an account
creates another owner/smart-account pair.

### How a transaction works

1. The dApp calls `writeContract`; the custom wagmi connector receives an
   `eth_sendTransaction` request.
2. An in-page prompt shows the action, destination, amount, fee, and any token
   approval. The local password is re-entered and checked by decrypting the
   saved wallet; it never leaves the browser.
3. The app builds a UserOperation: EntryPoint nonce, `execute` or `executeBatch`
   call data, explicit gas limits, and both signatures over the `userOpHash`.
   Gas limits are explicit because estimating with an empty signature fails
   `AA21` on this account.
4. The owner EOA signs a normal transaction:
   `entryPoint.handleOps([userOp], owner)` and sends it to the QMS RPC. This is
   why the owner needs a little QMS and appears as the sender on the explorer.
5. `HybridAccount.validateUserOp` verifies ECDSA + ML-DSA-44 (FIPS 204). The
   smart account pays `missingAccountFunds` from its own QMS balance to the
   EntryPoint.
6. EntryPoint executes the call through the smart account, pays the owner back
   from the prefund, and the app waits for the chain receipt. The explorer link
   uses the real transaction hash.

Because of step 4, fund **both** addresses from the QMS testnet faucet: the
smart account for the actual cost, and the owner address as the gas float.

### Keys, recovery, and safety

- The phrase is encrypted with PBKDF2-SHA256 (310,000 iterations) and AES-256-GCM.
  Only ciphertext, salt, and nonce are stored in IndexedDB. Nothing secret goes
  to localStorage, logs, or analytics.
- Auto-lock is an idle timeout (1–60 minutes). It pauses while the tab is hidden
  and resets on activity. Decrypted key bytes are wiped on lock.
- Multiple wallets and HD addresses are supported: create, import, rename,
  reveal with password, rotate keys, and forget. The picker asks which account
  to use when several are available.
- Payments: receive QR, send native QMS and ERC-20 tokens, add custom tokens,
  and view activity. Activity merges token transfers for the smart account and
  `handleOps` transactions from the owner address.
- Batched calls such as approve + swap use `executeBatch`.

### Deploy and run

The frontend is a static Vite build. Push to GitHub and import your fork in
Vercel; `vercel.json` already sets the install command, build command and
`frontend/dist` output directory. Open the Vercel URL, create or import a wallet,
fund the two addresses, and transact. Nothing has to run on your computer.

`localhost:5173` is only for development:

```powershell
npm --prefix frontend run dev
```

Then open `http://localhost:5173/wallet`, create or import a wallet, and connect
**Liber Wallet** from the picker.

### Wallet contracts and tests

Wallet deployment addresses live in
[`deployments/qms-testnet.json`](deployments/qms-testnet.json) (ML-DSA verifier,
EntryPoint v0.7, SenderCreator, and the HybridAccountFactory). Deployment scripts:

- `script/DeployMldsaVerifier.s.sol` — deploys the ML-DSA-44 verifier.
- `script/DeployEntryPointV07.s.sol` — deploys EntryPoint v0.7 and SenderCreator.
- `script/DeployHybridWallet.s.sol` — deploys the HybridAccountFactory.

Run the contract tests from `contracts/`:

```powershell
forge test
$env:FOUNDRY_PROFILE = 'pq'
forge test
```

Local browser self-checks (from the dev server console) cover BIP-39/HD vectors,
ML-DSA vectors, encryption, packing, and formatting:

```js
const m = await import('/src/lib/wallet/selftest.ts')
await m.runSelfTests()
```

They are self-checks, not an audit.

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
- `script/DeployMldsaVerifier.s.sol`, `script/DeployEntryPointV07.s.sol`,
  `script/DeployHybridWallet.s.sol` — Liber Wallet contracts.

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
- `/wallet` — Liber Wallet: create, unlock, back up, receive, send, tokens, and
  account management.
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
  amounts. The in-page signing prompt warns before any approval and flags
  unlimited allowances.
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
- Liber Wallet is browser-only: no backend, VPS, analytics, or third-party
  scripts. Never use real seed phrases, private keys, or funds; chain ID `19480`
  only. Browser wallet extensions are hidden to avoid connection conflicts.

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
- OpenZeppelin Contracts is MIT. forge-std is Apache-2.0 or MIT. The ML-DSA
  verifier (`skalenetwork/mldsa-solidity`), RustCrypto `ml-dsa`, and ERC-4337
  contracts follow their own upstream licenses and are unaudited here.

## Known limits

See [`DEMO_NOTES.md`](DEMO_NOTES.md) and [`SECURITY.md`](SECURITY.md) for the
complete lists. The main points:

- Everything is testnet software with no audit and no real value.
- Liber Wallet's hybrid authorization is experimental; it is not a quantum-safe
  wallet or chain. The submitted chain transaction is still signed and sent by
  the ECDSA owner account.
- No bundler is used. The `handleOps` transaction goes straight to the QMS RPC,
  so no local process is needed.
- lUSD prices are centrally managed testnet mocks.
- Direct mode relies on the public QMSScan API and can be rate-limited.
- The frontend bundle is not route-split yet.
- A Docker image for the indexer is provided but has not been tested yet.
