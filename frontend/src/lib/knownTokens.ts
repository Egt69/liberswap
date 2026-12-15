import { ADDR, STABLE } from './addresses'
import { QWAP_TOKENS } from './qwap'

// Tokens that ship with the LiberSwap/QMS deployment. The token page uses this
// only to label a contract as a known deployment, never as a safety score.
// Matching is address-bound so a copycat symbol cannot inherit the label.
export const LIBER_ADDRESS = '0xdc8a819123ce2b02cd9e9c092e50c183771d8b15' as const

const known: string[] = [
  ADDR.kusdc,
  ADDR.kusdt,
  ADDR.weth, // WETH9 wrapper shown as native QMS
  LIBER_ADDRESS,
  ...QWAP_TOKENS.map((t) => t.address),
]
if (STABLE.lusd) known.push(STABLE.lusd)

const KNOWN_TOKENS = new Set<string>(known.map((a) => a.toLowerCase()))

export function isKnownDeploymentToken(address?: string | null): boolean {
  return !!address && KNOWN_TOKENS.has(address.toLowerCase())
}
