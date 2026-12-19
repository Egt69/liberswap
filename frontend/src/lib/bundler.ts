import { decodeEventLog, hexToString, parseAbi } from 'viem'
import deploymentsJson from '../../../deployments/qms-testnet.json'
import { ADDR } from './addresses'

const deployment = deploymentsJson as unknown as { rpcUrl: string }
const envRpc = (import.meta.env.VITE_RPC_URL as string | undefined) ?? ''
export const RPC_URL = (envRpc.trim() || deployment.rpcUrl).replace(/\/+$/, '')

function trimUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '')
}

// Kept for compatibility with older deployments. Liber Wallet now submits
// handleOps through the chain RPC, so no bundler process is required.
export const BUNDLER_URL =
  trimUrl(import.meta.env.VITE_BUNDLER_URL as string | undefined) || 'http://127.0.0.1:4337'

const fallbackList = trimUrl(import.meta.env.VITE_RPC_FALLBACKS as string | undefined)
export const RPC_FALLBACKS = Array.from(
  new Set([RPC_URL, ...fallbackList.split(',').map(trimUrl).filter(Boolean)]),
)

export const OFFLINE_MESSAGE = 'QMS RPC is unreachable. Check your connection and try again.'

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
  reason?: string
  actualGasCost: string
  actualGasUsed: string
  receipt?: { transactionHash?: string; blockNumber?: string }
}

export function getUserOperationReceipt(hash: string): Promise<UserOperationReceipt | null> {
  return bundlerRpc<UserOperationReceipt | null>('eth_getUserOperationReceipt', [hash])
}

const entryPointEvents = parseAbi([
  'event UserOperationEvent(bytes32 indexed userOpHash,address indexed sender,address indexed paymaster,uint256 nonce,bool success,uint256 actualGasCost,uint256 actualGasUsed)',
  'event UserOperationRevertReason(bytes32 indexed userOpHash,address indexed sender,uint256 nonce,bytes revertReason)',
])

function decodeReason(data: string): string {
  try {
    return hexToString(data as `0x${string}`).replace(/\0+$/, '')
  } catch {
    return ''
  }
}

export async function waitForReceipt(
  hash: string,
  userOpHash?: string,
  onTick?: (attempt: number) => void,
  maxAttempts = 40,
): Promise<UserOperationReceipt> {
  // The hash returned by buildAndSendUserOperation is a normal chain
  // transaction hash (the handleOps call), so poll the RPC directly.
  const entryPoint = String(ADDR.entryPointV07 ?? '').toLowerCase()
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    onTick?.(attempt)
    try {
      const receipt = await chainRpc<{
        status?: string
        transactionHash?: string
        blockNumber?: string
        logs?: { address?: string; topics?: string[]; data?: string }[]
      } | null>('eth_getTransactionReceipt', [hash])
      if (receipt) {
        let success = receipt.status === '0x1'
        let reason: string | undefined
        let found = false
        for (const log of receipt.logs ?? []) {
          if (String(log.address ?? '').toLowerCase() !== entryPoint) continue
          try {
            const decoded = decodeEventLog({
              abi: entryPointEvents,
              data: (log.data ?? '0x') as `0x${string}`,
              topics: (log.topics ?? []) as [`0x${string}`, ...`0x${string}`[]],
            })
            if (userOpHash && String(decoded.args.userOpHash ?? '').toLowerCase() !== userOpHash.toLowerCase()) continue
            found = true
            if (decoded.eventName === 'UserOperationEvent') success = Boolean(decoded.args.success)
            if (decoded.eventName === 'UserOperationRevertReason') {
              success = false
              reason = decodeReason(String(decoded.args.revertReason ?? ''))
            }
          } catch {
            // Ignore logs from other contracts or unknown events.
          }
        }
        return {
          userOpHash: userOpHash ?? hash,
          entryPoint,
          sender: '',
          nonce: '0',
          success: found ? success : receipt.status === '0x1',
          reason,
          actualGasCost: '0',
          actualGasUsed: '0',
          receipt: {
            transactionHash: receipt.transactionHash ?? hash,
            blockNumber: receipt.blockNumber,
          },
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message === OFFLINE_MESSAGE) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
  throw new Error('Transaction is still pending. Check the explorer for updates.')
}
