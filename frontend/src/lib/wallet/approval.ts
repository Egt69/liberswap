// UI approval bridge for transactions requested through the Liber Wallet
// connector. Contains no keys or secrets.

export type SigningRequest = {
  id: number
  action: string
  destination?: string
  amount?: string
  fee?: string
  approval?: { token: string; spender: string; amount: string; unlimited: boolean }
  /** Raw message for personal_sign, or JSON for eth_signTypedData_v4. */
  message?: string
  /** Human-readable decoded transaction call details. */
  call?: { functionName: string; details: string[] }
  notes: string[]
}

type Pending = { request: SigningRequest; resolve: (approved: boolean) => void }

let nextId = 0
let pending: Pending | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function current(): SigningRequest | null {
  return pending?.request ?? null
}

export function requestApproval(
  request: Omit<SigningRequest, 'id'>,
): Promise<boolean> {
  if (pending) pending.resolve(false)
  const id = ++nextId
  return new Promise<boolean>((resolve) => {
    pending = { request: { ...request, id }, resolve }
    notify()
  })
}

export function resolveApproval(id: number, approved: boolean): void {
  if (!pending || pending.request.id !== id) return
  const entry = pending
  pending = null
  entry.resolve(approved)
  notify()
}
