import { formatUnits } from 'viem'

export function fmtUnits(value: bigint | undefined, decimals: number): string {
  if (value === undefined) return '-'
  try {
    return formatUnits(value, decimals)
  } catch {
    return value.toString()
  }
}

// Compact display for wallet balances (keeps exact values only in inputs).
export function fmtUnitsShort(value: bigint | undefined, decimals: number, maxFrac = 6): string {
  const full = fmtUnits(value, decimals)
  if (full === '-' || !full.includes('.')) return full
  const [whole, frac] = full.split('.')
  const trimmed = frac.slice(0, maxFrac).replace(/0+$/, '')
  return trimmed ? `${whole}.${trimmed}` : whole
}

export function fmtUsd8(value: bigint | undefined): string {
  if (value === undefined) return '-'
  if (value > BigInt('1000000000000000000000000')) return '∞'
  return `$${formatUnits(value, 8)}`
}

export function fmtRatioBps(value: bigint | undefined): string {
  if (value === undefined) return '-'
  if (value > BigInt('1000000000000')) return '∞'
  const whole = value / 100n
  const frac = value % 100n
  return `${whole}.${frac.toString().padStart(2, '0')}%`
}

export function shortAddr(addr: string | undefined): string {
  if (!addr) return '-'
  if (addr.length <= 12) return addr
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`
}

export function pow10(exp: number): bigint {
  return 10n ** BigInt(exp)
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) return 0n
  return (a + b - 1n) / b
}

export function value18(amount: bigint, decimals: number, price8: bigint): bigint {
  if (decimals <= 18) {
    return (amount * price8 * pow10(18 - decimals)) / 100000000n
  }
  return (amount * price8) / pow10(decimals - 10)
}

export function amountForValueCeil(targetValue18: bigint, price8: bigint, decimals: number): bigint {
  if (price8 === 0n) return 0n
  if (decimals <= 18) {
    return ceilDiv(targetValue18 * pow10(decimals + 8), price8 * pow10(18))
  }
  return ceilDiv(targetValue18 * pow10(decimals - 10), price8)
}

// Native gas is paid in QMS. Keep a small reserve when the user presses Max
// so the transaction can still be mined after spending the full balance.
export const NATIVE_GAS_RESERVE = 10_000_000_000_000_000n // 0.01 QMS

export function spendableBalance(balance: bigint | undefined, native: boolean): bigint | undefined {
  if (balance === undefined) return undefined
  if (!native) return balance
  return balance > NATIVE_GAS_RESERVE ? balance - NATIVE_GAS_RESERVE : 0n
}

export const DEFAULT_SLIPPAGE_BPS = 50n
export const MAX_SLIPPAGE_BPS = 5000n

// Returns a safe value for calculations. Pages must use slippageError() to
// block submission when the raw input is invalid; values above 50% are capped,
// never converted into a 100% (zero minOut) swap.
export function parsePercentToBps(input: string): bigint {
  const raw = input.trim()
  if (!raw) return DEFAULT_SLIPPAGE_BPS
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return DEFAULT_SLIPPAGE_BPS
  if (n > 50) return MAX_SLIPPAGE_BPS
  return BigInt(Math.round(n * 100))
}

export function slippageError(input: string): string | null {
  const raw = input.trim()
  if (!raw) return 'Enter a slippage tolerance.'
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return 'Enter a valid slippage percentage.'
  const n = Number(raw)
  if (!Number.isFinite(n)) return 'Enter a valid slippage percentage.'
  if (n < 0.01) return 'Slippage must be at least 0.01%.'
  if (n > 50) return 'Slippage is capped at 50%. Lower it before trading.'
  return null
}

// Route deadlines are computed when the user submits, not at render time.
export function deadlineFromNow(minutes: number): bigint {
  const safe = Number.isFinite(minutes) ? Math.min(180, Math.max(1, Math.floor(minutes))) : 20
  return BigInt(Math.floor(Date.now() / 1000) + safe * 60)
}

export function parseDeadlineMinutes(input: string): { minutes: number; error: string | null } {
  const raw = input.trim()
  if (!/^\d+$/.test(raw)) return { minutes: 20, error: 'Enter whole minutes between 1 and 180.' }
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 1 || n > 180) {
    return { minutes: 20, error: 'Deadline must be between 1 and 180 minutes.' }
  }
  return { minutes: n, error: null }
}

export function trimAddress(addr: string): string {
  return addr.trim().toLowerCase()
}
