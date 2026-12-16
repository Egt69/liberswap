import { ADDR, STABLE } from './addresses'

// Tokens used as the quote side by the launch feature. Addresses are compared
// lowercased because the indexer stores them lowercased.
const QUOTE_TOKENS = new Set(
  [ADDR.kusdc, ADDR.kusdt, ADDR.weth].map((a) => a.toLowerCase()),
)
const STABLE_TOKENS = new Set([ADDR.kusdc, ADDR.kusdt].map((a) => a.toLowerCase()))

export function isQuoteToken(address: string | undefined | null): boolean {
  return !!address && QUOTE_TOKENS.has(address.toLowerCase())
}

// Listed tokens rank above QMS/WETH, which ranks above the stablecoins. On a
// tie (e.g. kUSDC/kUSDT) token0 stays as the base.
function baseRank(address: string | undefined | null): number {
  if (!address) return -1
  const a = address.toLowerCase()
  if (STABLE_TOKENS.has(a)) return 0
  if (a === ADDR.weth.toLowerCase()) return 1
  return 2
}

// Pairs are sorted by address on-chain, so the launched token can be token0 or
// token1. Pick the more interesting side as the base regardless of ordering.
export function pairUsesToken1AsBase(
  token0: string | undefined | null,
  token1: string | undefined | null,
): boolean {
  return baseRank(token1) > baseRank(token0)
}

export function displaySymbol(
  address: string | undefined | null,
  symbol: string | undefined | null,
): string {
  const a = address?.toLowerCase()
  if (a && ADDR.weth && a === ADDR.weth.toLowerCase()) return 'QMS'
  if (a && STABLE.lusd && a === STABLE.lusd.toLowerCase()) return 'LiberUSD'
  return symbol ?? '?'
}
