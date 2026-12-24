import { formatUnits } from 'viem'

/** Full-precision balance string, e.g. "1004.781001234567890123". */
export function fullBalance(value: bigint, decimals: number): string {
  return formatUnits(value, decimals)
}

/**
 * Display balance: thousands separators, at most 2 decimals for amounts >= 1
 * (107.768195 -> "107.77"), up to 6 significant decimals below 1 with
 * trailing zeros trimmed (0.000123400 -> "0.000123"). Display only; the
 * full-precision value stays available via fullBalance().
 */
export function displayBalance(value: bigint, decimals: number): string {
  const raw = formatUnits(value, decimals)
  const negative = raw.startsWith('-')
  const [intPart, fracPart = ''] = (negative ? raw.slice(1) : raw).split('.')
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  let frac: string
  if (BigInt(intPart) >= 1n) {
    // Round half-up to 2 decimals using the third decimal digit.
    let cents = Number((fracPart + '00').slice(0, 2))
    let whole = BigInt(intPart)
    if (Number(fracPart[2] ?? '0') >= 5) {
      cents += 1
      if (cents === 100) {
        cents = 0
        whole += 1n
      }
    }
    const wholeGrouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    frac = cents === 0 ? '' : `.${String(cents).padStart(2, '0').replace(/0$/, '')}`
    return `${negative ? '-' : ''}${wholeGrouped}${frac}`
  }
  // Below 1: keep up to 6 significant decimals.
  const firstSignificant = fracPart.search(/[1-9]/)
  if (firstSignificant === -1) return '0'
  frac = fracPart.slice(0, firstSignificant + 6).replace(/0+$/, '')
  return `${negative ? '-' : ''}${grouped}.${frac}`
}
