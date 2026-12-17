# Liber Wallet — Phase F report

Local only. No git push was performed.

## What was built

- `liberWalletConnector` added to the wagmi config and to the Connect Wallet picker as **Liber Wallet**, shown as detected. It exposes the smart account address, QMS chain, balance through normal wagmi hooks, and maps `eth_sendTransaction` to a hybrid-signed UserOperation.
- `personal_sign` and `eth_signTypedData_v4` produce hybrid signatures; the account already implements ERC-1271 `isValidSignature`.
- Global signing prompt shows action type, destination, amount, fee, highlighted token approvals, and an explicit warning for unlimited approvals. Reject stops the operation.
- Wallet screens: Home (name, hybrid badge, QMS/token balances, copy address, receive QR), Send/Receive/Activity, Settings (1–60 minute lock timer, encrypted backup export, theme, two-step key rotation with 1-hour on-chain delay).
- Swap page: when Liber Wallet is connected and an ERC-20 approval is needed, **Approve & Swap in one UserOperation** uses account `executeBatch`.

## QR dependency

Installed after approval: `qrcode@1.5.4`, MIT, source npm registry, unpacked size **135,364 bytes**, plus `@types/qrcode@1.5.5` (3 packages, dev only). It only renders the receive address as a QR data URL; no third-party script or tracking.

## Verified locally

- Picker shows `Liber Wallet — Experimental hybrid smart account — Detected`; connecting shows the smart account `0x15A4DE1f…4853F3d1`.
- Wallet Home renders the badge `Hybrid PQ (ECDSA + ML-DSA-44), experimental`, balances, copy button, and two QR images.
- Approve request opened the signing prompt with `Unlimited token approval`, spender `0xB425A445…F237`, and the explicit warning.
- Batched approve + swap executed successfully: kUSDC allowance became Unlimited and the account received ~0.997388 kUSDT from the swap.
- Build passes; no console errors.

## LiberSwap flows affected

- Swap: ERC-20 approval and router swap can be one UserOperation instead of two transactions. Native-QMS swaps are one UserOperation.
- Liquidity approvals and any other `writeContract` call become UserOperations with a signing prompt; unlimited approvals are highlighted.
- `signMessage` / `signTypedData` callers now receive hybrid signatures that contracts must check via ERC-1271, not `ecrecover`.
- Every action needs the local bundler running and a funded EntryPoint deposit. Canonical bundlers may reject the ~12M validation reservation and unstaked factory.

## Honest limits

The connector signs through a local, testnet-only bundler with validation simulation disabled. Chain consensus and bundler transactions still use ECDSA. The code is unaudited. Allowed claim: *"Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet."*
