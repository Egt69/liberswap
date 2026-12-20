import { createPublicClient, defineChain, erc20Abi, http, isAddress, type Address } from 'viem'
import deploymentsJson from '../../../../deployments/qms-testnet.json'
import { ADDR, STABLE } from '../addresses'

const deployment = deploymentsJson as unknown as {
  chainId: number
  rpcUrl: string
}
// Keep this module independent from lib/chain.ts: chain.ts imports the wallet
// connector, which imports this module. A cycle here leaves qmsTestnet
// uninitialized at import time and blanks the page.
const qmsTestnet = defineChain({
  id: deployment.chainId,
  name: 'QMS Testnet',
  nativeCurrency: { name: 'QMS', symbol: 'QMS', decimals: 18 },
  rpcUrls: { default: { http: [deployment.rpcUrl] } },
})

const STORAGE_KEY = 'liber-wallet-custom-tokens'
const client = createPublicClient({ chain: qmsTestnet, transport: http(deployment.rpcUrl) })

export type WalletToken = {
  address: Address
  symbol: string
  decimals: number
  native?: boolean
  source: 'builtin' | 'custom'
}

const NATIVE: WalletToken = {
  address: '0x0000000000000000000000000000000000000000',
  symbol: 'QMS',
  decimals: 18,
  native: true,
  source: 'builtin',
}

const BUILTINS: WalletToken[] = [
  NATIVE,
  ...(ADDR.kusdc ? [{ address: ADDR.kusdc, symbol: 'kUSDC', decimals: 18, source: 'builtin' as const }] : []),
  ...(ADDR.kusdt ? [{ address: ADDR.kusdt, symbol: 'kUSDT', decimals: 18, source: 'builtin' as const }] : []),
  ...(STABLE.lusd ? [{ address: STABLE.lusd, symbol: 'LiberUSD', decimals: 18, source: 'builtin' as const }] : []),
]

const listeners = new Set<() => void>()
let custom: WalletToken[] = load()

function load(): WalletToken[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as WalletToken[]
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (token) =>
        isAddress(token.address) &&
        typeof token.symbol === 'string' &&
        Number.isInteger(token.decimals) &&
        token.decimals >= 0 &&
        token.decimals <= 36,
    )
  } catch {
    return []
  }
}

function persist(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(custom))
  } catch {
    // Token list is optional; keep it for this session.
  }
}

function notify(): void {
  for (const listener of listeners) listener()
}

export function subscribeTokens(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getTokens(): WalletToken[] {
  const seen = new Set<string>()
  return [...BUILTINS, ...custom].filter((token) => {
    const key = token.address.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function getErc20Tokens(): WalletToken[] {
  return getTokens().filter((token) => !token.native)
}

export function hasToken(address: string): boolean {
  return getTokens().some((token) => token.address.toLowerCase() === address.toLowerCase())
}

export async function addToken(address: string): Promise<WalletToken> {
  const trimmed = address.trim()
  if (!isAddress(trimmed)) throw new Error('Enter a valid contract address.')
  const normalized = trimmed as Address
  if (normalized === NATIVE.address) throw new Error('QMS is already in the list.')
  if (hasToken(normalized)) throw new Error('This token is already in the list.')

  const [symbol, decimals] = await Promise.all([
    client.readContract({ address: normalized, abi: erc20Abi, functionName: 'symbol' }),
    client.readContract({ address: normalized, abi: erc20Abi, functionName: 'decimals' }),
  ])
  if (!symbol || symbol.length > 24) throw new Error('The contract did not return a valid symbol.')
  if (decimals > 36) throw new Error('The token has unsupported decimals.')

  const token: WalletToken = {
    address: normalized,
    symbol,
    decimals,
    source: 'custom',
  }
  custom = [token, ...custom]
  persist()
  notify()
  return token
}

export function removeToken(address: string): void {
  custom = custom.filter((token) => token.address.toLowerCase() !== address.toLowerCase())
  persist()
  notify()
}
