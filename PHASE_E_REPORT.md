# Liber Wallet — Phase E report

Local only. No git push was performed.

## What was built

- `frontend/src/lib/bundler.ts`: local bundler JSON-RPC client with 20s timeout, RPC fallback list, explicit offline error, gas estimation, send, receipt polling (~3s, ~12s blocks).
- `frontend/src/lib/wallet/userOperation.ts`: ERC-4337 v0.7 packed UserOperation builder. Factory `initCode` deploys the counterfactual account on the first operation; `execute`/ERC-20 `transfer` calldata; explicit `maxFeePerGas`/`maxPriorityFeePerGas` with 20% gas margin; hybrid signature (65-byte ECDSA + 2,420-byte ML-DSA-44) over the unchanged `userOpHash`.
- `frontend/src/workers/pq.worker.ts`: ML-DSA-44 keygen/sign run in a Web Worker. WASM never runs on the UI thread.
- Wallet UI: Receive (counterfactual address + faucet link), Send (QMS/ERC-20, address validation, hold-to-send, fee in QMS, pending state, explorer link), Activity from QMSScan API.
- `scripts/run-bundler.ps1` + `BUNDLER.md`: one-command local Alto in non-tracing/unsafe mode.

## Verified locally

- Worker keygen returns a 1,312-byte public key in ~400ms; a 2,420-byte signature is produced in ~69ms after worker warm-up. The UI stayed responsive.
- Counterfactual address from the deployed factory: `0x15A4DE1f10E3218d98BB819ac1f0ca944853F3d1` for the test wallet.
- Fee estimate with tiny QMS base fee: `<0.000001 QMS` guard; with normal base fee: `0.012400 QMS`.
- Bundler offline state shows exactly: *"Bundler offline. Start the local bundler to send transactions."*
- EntryPoint `getNonce` uses `uint192` in v0.7; corrected ABI before UserOperation building.
- Build passes; no console errors.

## End-to-end test on QMS Testnet

- Local Alto started with `scripts/run-bundler.ps1`; `eth_supportedEntryPoints` returned the deployed EntryPoint.
- First UserOperation deployed the counterfactual account via factory `initCode`. Account code is now 6,049 bytes.
- Second UserOperation was bundled and returned `Confirmed on QMS Testnet.` in the UI.
- Bundle transaction `0xc973802401bb4daadd418e69187e978d6c3e54e99459b4ce3d4ecbd4d32fc3db`: status `0x1`, gas used **5,968,104**, effective gas price 1,793,533,465 wei, fee **0.01070399 QMS**.
- First deployed bundle transaction: `0x5357a842434321ce62e0f5d2bed0d8242e494d33ab5a0ec6203c07db5f2b77a3`.
- Fixes found during the test: v0.7 bundler wire format (unpacked gas fields), `uint192` nonce, CSP allowance for `127.0.0.1:4337`, prefund deposit, and a 12M verification-gas floor because gas estimation runs with an empty signature.

## Honest limits

- The bundler is local only, runs with `--safe-mode false` and `--dangerous-skip-user-operation-validation true` because QMS RPC has no `debug_traceCall`. It does not enforce all ERC-4337 rules.
- ~6M gas validation and an unstaked factory may be rejected by canonical bundlers.
- Chain consensus and bundler transactions still use ECDSA. The allowed claim is *"Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet."* Nothing here is audited.
