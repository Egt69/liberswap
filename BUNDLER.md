# Bundler notes (legacy)

LiberSwap no longer uses a bundler. The former Liber Wallet module submits the
signed UserOperation as an `entryPoint.handleOps` transaction directly through
the QMS RPC. There is no local process, VPS, or backend to start.

The root `.env` and the `bundler/alto/` tree remain for historical experiments
only. `scripts/run-bundler.ps1` and `VITE_BUNDLER_URL` are not part of the
current app path and do not need to be run.
