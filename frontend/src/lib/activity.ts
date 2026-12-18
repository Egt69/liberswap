// Local activity cache. Explorer indexing can lag behind a confirmed
// transaction, so successful sends are recorded here for immediate display.
// Only public transaction metadata is stored.

export type LocalActivity = {
  hash: string
  label: string
  incoming: boolean
  time: number
}

function keyFor(address: string): string {
  return `liberswap-activity:${address.toLowerCase()}`
}

export function activityLabel(functionName: string): string {
  if (functionName === 'claim' || functionName === 'claimAll') return 'Faucet claim'
  if (functionName === 'approve') return 'Approve'
  if (functionName.startsWith('swap')) return 'Swap'
  return functionName
}

export function recordActivity(address: string, entry: LocalActivity): void {
  try {
    const rows = readActivity(address).filter((item) => item.hash !== entry.hash)
    rows.unshift(entry)
    window.localStorage.setItem(keyFor(address), JSON.stringify(rows.slice(0, 20)))
  } catch {
    // Storage is optional; the explorer view still works.
  }
}

export function readActivity(address: string): LocalActivity[] {
  try {
    const raw = window.localStorage.getItem(keyFor(address))
    if (!raw) return []
    const rows = JSON.parse(raw)
    if (!Array.isArray(rows)) return []
    return rows.filter((row): row is LocalActivity =>
      !!row && typeof row.hash === 'string' && typeof row.label === 'string' && Number.isFinite(row.time),
    )
  } catch {
    return []
  }
}
