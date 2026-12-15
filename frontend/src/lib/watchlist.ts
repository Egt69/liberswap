import { useSyncExternalStore } from 'react'

interface WatchState {
  watchlist: string[]
  recent: string[]
}

const STORAGE_KEY = 'liberswap:watchlist:v1'
const EMPTY: WatchState = { watchlist: [], recent: [] }

function isPair(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value)
}

function normalizeList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (!isPair(item)) continue
    const addr = item.toLowerCase()
    if (!out.includes(addr)) out.push(addr)
    if (out.length >= max) break
  }
  return out
}

function load(): WatchState {
  if (typeof window === 'undefined') return EMPTY
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY
    const parsed = JSON.parse(raw) as Partial<WatchState>
    return {
      watchlist: normalizeList(parsed.watchlist, 50),
      recent: normalizeList(parsed.recent, 6),
    }
  } catch {
    return EMPTY
  }
}

function save(state: WatchState) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Private mode or a full quota must not break the interface.
  }
}

let snapshot: WatchState = load()
const listeners = new Set<() => void>()

function notify() {
  listeners.forEach((l) => l())
}

function commit(next: WatchState) {
  snapshot = next
  save(next)
  notify()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function getSnapshot() {
  return snapshot
}

if (typeof window !== 'undefined') {
  // Keep multiple tabs in sync. The storage event only fires in other tabs.
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return
    snapshot = load()
    notify()
  })
}

export function useWatchlist() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function toggleWatch(pair: string) {
  const p = pair.toLowerCase()
  commit({
    ...snapshot,
    watchlist: snapshot.watchlist.includes(p)
      ? snapshot.watchlist.filter((x) => x !== p)
      : [p, ...snapshot.watchlist].slice(0, 50),
  })
}

export function addRecent(pair: string) {
  const p = pair.toLowerCase()
  commit({
    ...snapshot,
    recent: [p, ...snapshot.recent.filter((x) => x !== p)].slice(0, 6),
  })
}
