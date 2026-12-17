import deploymentsJson from '../../../deployments/qms-testnet.json'

const deployment = deploymentsJson as unknown as { rpcUrl: string }
const envRpc = (import.meta.env.VITE_RPC_URL as string | undefined) ?? ''
const RPC_URL = (envRpc.trim() || deployment.rpcUrl).replace(/\/+$/, '')

function trimUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '')
}

// The bundler runs on the user's machine. Vercel builds cannot reach it, so
// the UI shows an explicit offline message instead of failing silently.
export const BUNDLER_URL =
  trimUrl(import.meta.env.VITE_BUNDLER_URL as string | undefined) || 'http://127.0.0.1:4337'

const fallbackList = trimUrl(import.meta.env.VITE_RPC_FALLBACKS as string | undefined)
export const RPC_FALLBACKS = Array.from(
  new Set([RPC_URL, ...fallbackList.split(',').map(trimUrl).filter(Boolean)]),
)

export const OFFLINE_MESSAGE = 'Bundler offline. Start the local bundler to send transactions.'

type JsonRpcResponse<T> = { result?: T; error?: { message?: string; code?: number } }

function readableError(message: string): Error {
  const clean = message.length > 240 ? `${message.slice(0, 240)}…` : message
  return new Error(clean)
}

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20_000)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`RPC returned ${response.status}`)
    const body = (await response.json()) as JsonRpcResponse<T>
    if (body.error) throw readableError(body.error.message ?? 'RPC request failed.')
    if (body.result === undefined) throw new Error('RPC returned no result.')
    return body.result
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.message.includes('Failed to fetch'))) {
      throw new Error(OFFLINE_MESSAGE)
    }
    throw error instanceof Error ? error : new Error('RPC request failed.')
  } finally {
    clearTimeout(timeout)
  }
}

export function bundlerRpc<T>(method: string, params: unknown[]): Promise<T> {
  return rpc<T>(BUNDLER_URL, method, params)
}

export async function chainRpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastError: unknown
  for (const url of RPC_FALLBACKS) {
    try {
      return await rpc<T>(url, method, params)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('All RPC endpoints failed.')
}

export type UserOperationLike = Record<string, unknown>

export function supportedEntryPoints(): Promise<string[]> {
  return bundlerRpc<string[]>('eth_supportedEntryPoints', [])
}

export function estimateUserOperationGas(op: UserOperationLike, entryPoint: string) {
  return bundlerRpc<Record<string, string>>('eth_estimateUserOperationGas', [op, entryPoint])
}

export function sendUserOperation(op: UserOperationLike, entryPoint: string): Promise<string> {
  return bundlerRpc<string>('eth_sendUserOperation', [op, entryPoint])
}

export type UserOperationReceipt = {
  userOpHash: string
  entryPoint: string
  sender: string
  nonce: string
  success: boolean
  actualGasCost: string
  actualGasUsed: string
  receipt?: { transactionHash?: string; blockNumber?: string }
}

export function getUserOperationReceipt(hash: string): Promise<UserOperationReceipt | null> {
  return bundlerRpc<UserOperationReceipt | null>('eth_getUserOperationReceipt', [hash])
}

export async function waitForReceipt(
  hash: string,
  onTick?: (attempt: number) => void,
  maxAttempts = 40,
): Promise<UserOperationReceipt> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    onTick?.(attempt)
    try {
      const receipt = await getUserOperationReceipt(hash)
      if (receipt) return receipt
    } catch (error) {
      // A fresh hash is not indexed yet; keep waiting. Only a dead bundler is fatal.
      if (error instanceof Error && error.message === OFFLINE_MESSAGE) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
  throw new Error('Transaction is still pending. Check the explorer for updates.')
}
