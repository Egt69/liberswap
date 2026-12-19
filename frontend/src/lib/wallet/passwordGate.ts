// UI bridge for the password prompt shown before connecting or signing.
// The password itself is never stored here or in React state.

type Pending = { resolve: (ok: boolean) => void }

let pending: Pending | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function current(): boolean {
  return pending !== null
}

export function requestPassword(): Promise<boolean> {
  // A newer request must not leave an earlier await hanging forever.
  pending?.resolve(false)
  return new Promise<boolean>((resolve) => {
    pending = { resolve }
    notify()
  })
}

export function resolvePassword(ok: boolean): void {
  const entry = pending
  pending = null
  entry?.resolve(ok)
  notify()
}
