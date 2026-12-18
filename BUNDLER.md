# Local bundler (legacy, not required)

Liber Wallet no longer needs this process. `buildAndSendUserOperation` now submits the signed UserOperation directly to EntryPoint as a `handleOps` transaction through the QMS RPC, using the wallet owner EOA as the transaction sender. The owner needs a small QMS balance to submit; EntryPoint repays it from the smart account prefund in the same transaction.

The notes below are kept for older deployments that still set `VITE_BUNDLER_URL`. They do not describe the current default path.

## One command

From the repository root in PowerShell:

```powershell
.\scripts\run-bundler.ps1
```

The script reads `PRIVATE_KEY` from the root `.env` (testnet only), reads `rpcUrl` and `entryPointV07` from `deployments/qms-testnet.json`, builds Alto if needed, and starts it on `http://127.0.0.1:4337`. On Windows it launches `node src/esm/cli/alto.js` directly because the pnpm shim invokes WSL.

Then load the frontend with the default `VITE_BUNDLER_URL=http://localhost:4337`. To use another port:

```powershell
$env:VITE_BUNDLER_URL = 'http://127.0.0.1:4337'
npm --prefix frontend run dev
```

Optional RPC fallbacks (comma separated):

```powershell
$env:VITE_RPC_FALLBACKS = 'https://rpc.testnet.qms.finance'
```

## Why unsafe mode

QMS Testnet has no EntryPoint or bundler by default, and its public RPC has **no `debug`/`trace` namespaces**. Standard ERC-4337 validation simulation needs `debug_traceCall`, which is unavailable here. Alto is therefore started with:

- `--safe-mode false`
- `--dangerous-skip-user-operation-validation true`
- `--code-override-support false`
- `--enable-cors true`

This means the bundler does **not** enforce all ERC-4337 rules before accepting an operation. The on-chain EntryPoint and `HybridAccount.validateUserOp` still enforce the hybrid ECDSA + ML-DSA-44 signature check, but a canonical bundler with full simulation would likely reject the current ~6M-gas validation path and the unstaked factory. Do not treat this as production infrastructure.

## Limits

- Testnet only. Tokens have no real value.
- The executor key comes from `.env`; never commit that file.
- The account needs an EntryPoint deposit for the first UserOperation. The frontend reserves 12M verification gas because the bundler's estimate runs with an empty signature and never exercises the ML-DSA verifier.
- The public RPC is rate limited. Fee bumps of 20% and a ~3-second receipt poll are used; blocks are probabilistic (~12s).
- Alto's local copy is patched for this laptop: simulation contracts use the already-cached `solc:0.8.30`, `@openzeppelin/contracts` is remapped to the bundled v5.1.0 library, and the clean step uses a small Node script instead of a Windows-hostile `rimraf` glob. These patches avoid extra downloads and are not upstream changes.
- Chain consensus and bundler transactions still use ECDSA. The allowed claim is *"Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet."* The code is unaudited.
