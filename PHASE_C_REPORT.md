# Liber Wallet — Phase C report

Local only. No git push was performed.

## Deployed on QMS Testnet

| Contract | Address | Note |
|---|---|---|
| EntryPoint v0.7 | `0xD2D592c4974E32d700008347bca761754aE9393e` | Deployed through CREATE2 proxy `0x4e59…956C`, salt `keccak256("liber-wallet/entrypoint-v0.7")` |
| SenderCreator | `0xeFeD2CFF3a2c0A3Ce691cF4C0aE9C0c07D76c25d` | Created by EntryPoint constructor |
| ML-DSA-44 verifier | `0x40df7E23f0FF67f6819169c1E77e61bd4541e117` | From Phase B, factory `address(0)` (full verification path) |
| HybridAccountFactory | `0x8c5667b112D9e44EB129832AFA9Ea71D8639EFDD` | Rotation delay 1 hour |

New keys were added to `deployments/qms-testnet.json`; existing keys were not changed.

## What was built

- `HybridAccount`: `validateUserOp` requires a valid ECDSA signature **and** a valid FIPS 204 ML-DSA-44 signature over the unchanged EntryPoint `userOpHash`. Signature layout is 65-byte ECDSA + 2,420-byte ML-DSA-44.
- `missingAccountFunds` is paid only with a zero-value-safe call to the EntryPoint; `execute`, `executeBatch`, `addDeposit`, and `withdrawDepositTo` are EntryPoint-only. No `tx.origin`.
- Key rotation uses two UserOperations: `scheduleRotation` then `finalizeRotation` after a 1-hour delay. Both go through the EntryPoint and therefore carry the account's own hybrid approval. `cancelRotation` is also EntryPoint-only.
- `HybridAccountFactory` derives the account address from the ECDSA owner and the ML-DSA public key via CREATE2, so the counterfactual address can be shown before first deployment.
- `isValidSignature` (ERC-1271) uses the same hybrid rule.

## Tests

`FOUNDRY_PROFILE=pq forge test --root contracts` → **10/10** in `pq-test/HybridAccount.t.sol`: valid hybrid, wrong ECDSA, wrong ML-DSA, replay with a different hash (stands in for a different chain id), prefund, execute/executeBatch, rotation delay + approval, fuzzed signature bytes (256 runs), ERC-1271 negative, and gas log. Default profile still passes **35/35**.

Measured hybrid `validateUserOp` gas (direct call): **5,929,662**.

## Deployment gas and fees

| Transaction | Gas used | Effective gas price | Fee (QMS) |
|---|---|---|---|
| EntryPoint v0.7 via CREATE2 (`0x2db75f38…58f7fcb`) | 2,775,234 | 2,000,000,007 wei | 0.005550468019426638 |
| HybridAccountFactory (`0x897fb771…c77ef`) | 1,875,853 | 2,000,000,007 wei | 0.003751706013130971 |

## ERC-4337 validation-rule assessment

- OP-061: the verifier call carries **no value**; the only value-carrying call is `depositTo`-style prefund to the EntryPoint, which is allowed.
- OP-041: the verifier has deployed code, so calling it is not a call to an empty address.
- STO-031/032/033: with `FACTORY = address(0)` the verifier uses immutable/calldata only and does not read verifier storage. The account reads its own ML public key, which STO-010 permits.
- COD-010: the verifier code hash is fixed.
- OP-031: the factory uses exactly one CREATE2 and it deploys the `sender`.
- `block.timestamp` is used only in execution-phase rotation, never in `validateUserOp`.

**Likely bundler problems:** the factory is unstaked, which STO-022 can reject for first-time account deployment; and ~5.93M validation gas is far above typical bundler validation caps. Alto's non-tracing/unsafe testnet mode with raised limits will be needed in Phase E, and this should not be assumed to work in a canonical mempool.

This code is experimental and unaudited. Chain consensus and bundler transactions still use ECDSA; the allowed claim is *"Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet."*
