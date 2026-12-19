# Liber Wallet security notes

Liber Wallet is an **experimental** non-custodial browser wallet for **QMS Testnet**. Tokens have no real value. The code is **unaudited**.

Allowed claim: *"Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet."* It is **not** a quantum-safe wallet or a quantum-safe chain. The submitted chain transaction and its sender still use ECDSA.

## What the wallet does

- Creates a 24-word BIP-39 phrase locally. A wallet can also be restored by pasting or typing its 24-word recovery phrase and setting a new local password. No private key can be imported or pasted.
- Derives the ECDSA key at `m/44'/60'/0'/0/0` and a separate 32-byte ML-DSA-44 seed with HKDF-SHA256, domain-separated by `liber-wallet/ml-dsa-44/v1`.
- ML-DSA-44 is the NIST FIPS 204 (final) Category 2 parameter set. Keys, signing, and verification come from the vetted RustCrypto `ml-dsa` crate compiled to WASM. No cryptography is implemented by hand here.
- Encrypts the phrase with PBKDF2-SHA256 (310,000 iterations) and AES-256-GCM. Only ciphertext, salt, and nonce are stored in IndexedDB. Nothing secret is written to localStorage, sessionStorage, analytics, or logs.
- Locks automatically after a configurable idle timeout (1–60 minutes, default 5). The timer pauses while the tab is hidden and resets on activity. The Lock button is always visible when unlocked; decrypted key bytes live only in one isolated module and are zeroized on lock.
- Restores from the 24-word recovery phrase; the phrase is encrypted in IndexedDB with the new local password.

## Threat model

The main risk is **XSS**. If an attacker can execute script in this origin, they can call the same in-browser APIs the wallet uses and request a signature while the wallet is unlocked. A content-security policy, pinned dependencies, and a lockfile reduce but do not remove this risk. React inline styles currently require `style-src 'unsafe-inline'`; this is a deliberate, documented limitation, not a claim of strict isolation.

Other limits:

- The browser and device are trusted. Malware, extensions, or a compromised OS can read memory or observe the screen.
- Password strength determines offline brute-force resistance of the local encrypted wallet. A weak password makes the stored ciphertext attackable if it leaks.
- Anyone with the 24-word recovery phrase can restore the wallet. Keep it offline and never paste a phrase that holds real funds into this testnet app.
- The wagmi connector requires the local password before connecting and before every signature or transaction, then shows an in-page prompt with the action details. The signed UserOperation is submitted as an `entryPoint.handleOps` transaction through the QMS RPC; no bundler or local process is involved. `signMessage`/`signTypedData` return hybrid signatures that relying contracts must verify with ERC-1271, not `ecrecover`.
- Local self-checks are available from the dev server console with `import('/src/lib/wallet/selftest.ts').then((m) => m.runSelfTests())`. They cover BIP-39/HD vectors, ML-DSA vectors, encryption, packing, and formatting, but they are not an audit.
- The RustCrypto ML-DSA crate and the Solidity verifier used by the smart account have **not** been independently audited.
- The ERC-4337 EntryPoint, account, and verifier are experimental on a testnet and are not a production service.
- Smart-account validation currently costs several million gas. The owner EOA must hold a small QMS float to submit `handleOps`; the smart account repays that cost from its EntryPoint prefund in the same transaction.

## Repository rules

- No backend, no VPS, no analytics, and no third-party scripts.
- Secrets never leave the browser.
- Chain ID 19480 only. RPC and explorer endpoints are public and rate limited.
- Deployment addresses are added as new keys in `deployments/qms-testnet.json`; existing keys are not overwritten.

Do not put real funds, real seed phrases, or real private keys into this application.
