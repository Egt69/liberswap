import type { Address } from 'viem'
import deploymentsJson from '../../../deployments/qms-testnet.json'

// QWAP is a separate Uniswap V2-style deployment on QMS Testnet. Its active
// addresses live in deployments/qms-testnet.json, not in frontend constants.
type QwapDeployment = {
  qwapFactory: string
  qwapRouter: string
  qwapWQMS: string
  qwapTokens: { symbol: string; name: string; address: string; decimals: number }[]
  qwapPools: { pair: string; a: string; b: string; label: string }[]
}

const qwap = deploymentsJson as unknown as QwapDeployment

export const QWAP_FACTORY = qwap.qwapFactory as Address
export const QWAP_ROUTER = qwap.qwapRouter as Address
export const QWAP_WETH = qwap.qwapWQMS as Address

export type QwapToken = {
  symbol: string
  name: string
  address: Address
  decimals: number
}

export const QWAP_TOKENS: QwapToken[] = (qwap.qwapTokens ?? []).map((t) => ({
  ...t,
  address: t.address as Address,
}))

export const QWAP_TOKEN_MAP = new Map(
  QWAP_TOKENS.map((t) => [t.address.toLowerCase(), t] as const),
)

export const QWAP_TOKEN_ADDRESSES = QWAP_TOKENS.map((t) => t.address.toLowerCase())

export function isQwapToken(address: string | undefined): boolean {
  return !!address && QWAP_TOKEN_MAP.has(address.toLowerCase())
}

export type QwapPool = {
  pair: Address
  a: Address
  b: Address
  label: string
}

// Active QWAP pools on QMS Testnet. Reserves are read on-chain, never cached.
export const QWAP_POOLS: QwapPool[] = (qwap.qwapPools ?? []).map((p) => ({
  ...p,
  pair: p.pair as Address,
  a: p.a as Address,
  b: p.b as Address,
}))
