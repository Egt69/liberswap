/// Web Worker for ML-DSA-44 operations. The WASM module never runs on the UI
/// thread, so signing cannot freeze the wallet interface.
import init, { keygenFromSeed, signDigest } from '../wasm/liber_wallet_pq.js'

type Request =
  | { id: number; op: 'keygen'; seed: Uint8Array }
  | { id: number; op: 'sign'; seed: Uint8Array; digest: Uint8Array }

type Response = { id: number; ok: true; data: Uint8Array } | { id: number; ok: false; error: string }

let ready: Promise<unknown> | null = null

function ensureReady(): Promise<unknown> {
  if (!ready) ready = init()
  return ready
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data
  try {
    await ensureReady()
    const data =
      request.op === 'keygen'
        ? keygenFromSeed(request.seed)
        : signDigest(request.seed, request.digest)
    request.seed.fill(0)
    if (request.op === 'sign') request.digest.fill(0)
    const response: Response = { id: request.id, ok: true, data }
    self.postMessage(response, { transfer: [data.buffer as ArrayBuffer] })
  } catch (error) {
    request.seed.fill(0)
    if (request.op === 'sign') request.digest.fill(0)
    const response: Response = {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : 'Post-quantum operation failed.',
    }
    self.postMessage(response)
  }
}
