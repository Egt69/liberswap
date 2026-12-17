# Liber Wallet — Phase G report

Local only. No git push was performed.

## Self-checks

Added `frontend/src/lib/wallet/selftest.ts`. Run from the Vite dev server console:

```js
const m = await import('/src/lib/wallet/selftest.ts')
await m.runSelfTests()
```

Result: **16 passed, 0 failed**. Covered:

- BIP-39 24/12-word validation and the standard `abandon … about` seed vector.
- ECDSA derivation at `m/44'/60'/0'/0/0` → `0x9858EfFD232B4033E47d90003D41EC34EcaEda94`.
- ML-DSA-44 keygen/sign/verify with 1,312-byte key and 2,420-byte signature; wrong digest rejected.
- PBKDF2-SHA256 (310,000) + AES-GCM round trip, wrong-password rejection, ciphertext not plaintext.
- UserOp gas packing, amount formatting, tiny-price label, slippage cap, deadline bounds, bigint fee math.

Existing suites still pass: default **35/35**, pq **14/14**.

## End-to-end performed earlier

- Created wallet, confirmed 3 words, locked/unlocked, revealed phrase with password, exported and restored the encrypted backup, forgot and restored again.
- Funded the smart account with 0.01 QMS and 10 kUSDC from the testnet deployer (the public faucet was not used in QA).
- First UserOperation deployed the counterfactual account; second UserOperation confirmed on-chain.
- Batched approve + swap through `executeBatch` confirmed; allowance became unlimited and the account received ~0.997388 kUSDT.
- Signing prompt with unlimited-approval warning verified before dapp `writeContract`.

## Documentation

- `README.md`: local run commands, self-check command, honest claim and limits.
- `SECURITY.md`: connector behavior, ERC-1271 note, self-check note, XSS as main risk.
- `BUNDLER.md`: one-command Alto, unsafe mode rationale, prefund/gas notes.

## Known limits

- The local bundler was stopped by its QA timeout; start `scripts/run-bundler.ps1` before using the connector.
- Bundler validation simulation is disabled because QMS RPC has no `debug_traceCall`; canonical bundlers may reject the ~12M validation reservation and unstaked factory.
- Chain consensus and bundler transactions still use ECDSA. Code is unaudited. Allowed claim: *"Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet."*
