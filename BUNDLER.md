# Bundler notes (legacy)

LiberSwap no longer uses a bundler. The former Liber Wallet module has been
removed from the frontend, and browser wallets (MetaMask, Rabby, OKX Wallet) send
normal transactions directly to `https://rpc.testnet.qms.finance`.

No local process is needed for the app or for transactions. The deployed hybrid
account contracts are kept in `deployments/qms-testnet.json` for reference only.

The old `scripts/run-bundler.ps1` and `bundler/alto/` tree remain in the
repository for historical experiments. They are not part of the current app and
do not need to be started.
