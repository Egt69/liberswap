# Liber Wallet — Phase D report

Local only. No git push was performed.

## What was built

- `frontend/src/lib/wallet/core.ts`: the only module that touches secrets. BIP-39 24-word generation, ECDSA key at `m/44'/60'/0'/0/0`, ML-DSA-44 seed via HKDF-SHA256 with label `liber-wallet/ml-dsa-44/v1`, PBKDF2-SHA256 + AES-GCM encryption, IndexedDB storage, zeroization on lock, 5-minute auto-lock, and subscription for UI updates.
- `frontend/src/pages/WalletPage.tsx`: Create (warning, password strength, 3-word confirmation), Unlock, Ready, reveal with password re-entry, encrypted backup export/restore, and Forget with typed `FORGET` confirmation.
- `/wallet` route and nav entry added.
- Strict CSP in `index.html` and `frontend/public/_headers`; `frame-ancestors` only in the HTTP header because browsers ignore it in `<meta>`.
- `SECURITY.md` documents the threat model: XSS is the main risk; no backend, analytics, or third-party scripts; code is unaudited and testnet only.

No seed phrase or private-key input exists anywhere. React state holds only public status and non-secret UI values; the phrase is written directly into a DOM node from the core module.

## Measured numbers

| Item | Value |
|---|---|
| BIP-39 phrase | 24 words |
| Password KDF | PBKDF2-SHA256, 310,000 iterations |
| Salt | 16 bytes |
| AES-GCM nonce | 12 bytes |
| Stored ciphertext | 171 bytes |
| WASM module | 161.28 kB (32.40 kB gzip) |
| Main JS bundle | 1,163.36 kB (357.69 kB gzip) |

## Browser verification

- Create wallet → 24 words displayed once → 3 random words confirmed → Ready.
- IndexedDB record has only `version`, `kdf`, `cipher`; no plaintext phrase words present.
- Wrong password shows `Incorrect password or corrupted backup.`; correct password unlocks.
- Reveal with password re-entry displays 24 words.
- Forget removes the IndexedDB record and returns to the Create screen.
- Restore from the encrypted backup file recreates the same account address.
- No console errors after CSP fix.

The 5-minute auto-lock timer is implemented but was not waited out during this short QA session.

## Honest limits

- `style-src 'unsafe-inline'` remains because the interface uses React inline styles. CSP reduces XSS risk but does not eliminate it.
- Wallet secrets are safe only while the browser and device are trusted.
- The RustCrypto ML-DSA crate and the Solidity verifier are not audited.
- Chain consensus and bundler transactions still use ECDSA. Allowed claim: *"Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet."*
