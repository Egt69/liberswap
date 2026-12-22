// Liber Wallet key handling. All secret material stays in this module: it is
// never placed in React state, logs, or error messages. React receives only
// public data and short-lived strings that it writes straight into the DOM.

import { generateMnemonic, mnemonicToSeed, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { HDKey } from '@scure/bip32'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, serializeSignature } from 'viem'
import { privateKeyToAccount, sign } from 'viem/accounts'

const KDF_NAME = 'PBKDF2-SHA256'
const KDF_ITERATIONS = 310_000
const DEFAULT_LOCK_MS = 5 * 60 * 1000
const LOCK_SETTING_KEY = 'liber-wallet-lock-ms'
let lockMs = DEFAULT_LOCK_MS

try {
  const saved = Number(window.localStorage.getItem(LOCK_SETTING_KEY))
  if (Number.isFinite(saved) && saved >= 60_000 && saved <= 3_600_000) lockMs = saved
} catch {
  // Storage is optional; keep the default.
}
const DB_NAME = 'liber-wallet'
const STORE = 'wallets'
const META_STORE = 'meta'
const RECORD = 'primary'
const ML_LABEL = 'liber-wallet/ml-dsa-44/v1'
const ML_SALT = 'liber-wallet'
const PENDING_ROTATION_KEY = 'pendingRotation'

type EncryptedPayload = {
  version: 1
  kdf: { name: typeof KDF_NAME; iterations: number; salt: string }
  cipher: { name: 'AES-GCM'; nonce: string; data: string }
}

type WalletMeta = { id: string; label: string; count: number }

export type WalletAccount = {
  /** `${walletId}:${index}` */
  id: string
  walletId: string
  index: number
  label: string
  ecdsaAddress: string
  mlPublicKeyHex: string
  /** Deployed smart-account address; stays fixed even after key rotation. */
  smartAccountAddress?: string
  /**
   * How many times this account's owner keys have been rotated. The active
   * keys are derived at HD index `index + rotationCount` with ML label
   * `rotation-${index + rotationCount}`; 0 means the original keys.
   * Persisted so unlock re-derives the rotated keys, not the originals.
   */
  rotationCount?: number
  /**
   * Derivation scheme of the active rotated keys. 'legacy' = HD index
   * `index + rotationCount` (pre-v2 rotations, collides across accounts);
   * 'v2' = HKDF namespace unique per (index, rotationCount). New rotations
   * are always v2; legacy only remains so already-rotated accounts unlock.
   */
  rotationScheme?: 'legacy' | 'v2'
}

export type RotationScheme = 'legacy' | 'v2'

/** Non-secret pending-rotation metadata persisted across lock/reload. */
export type PendingRotationInfo = {
  walletId: string
  index: number
  targetRotationCount: number
  scheme: 'v2'
  ecdsaAddress: string
  mlPublicKeyHex: string
  smartAccountAddress?: string
  scheduledAt?: number
}

export type WalletInfo = {
  id: string
  label: string
  accounts: WalletAccount[]
}

type Session = {
  seed: Uint8Array
  walletId: string
  index: number
  rotationCount: number
  rotationScheme?: RotationScheme
  ecdsaKey: Uint8Array
  mlSeed: Uint8Array
  mlPublicKey: Uint8Array
  ecdsaAddress: string
  smartAccountAddress?: string
}

type PqResponse =
  | { id: number; ok: true; data: Uint8Array }
  | { id: number; ok: false; error: string }

type PendingRotation = Session & { ecdsaAddress: string; targetRotationCount: number }

let session: Session | null = null
let pendingRotation: PendingRotation | null = null
let pendingMnemonic: string | null = null
let lockTimer: ReturnType<typeof setTimeout> | null = null
let lastActivity = 0
const ACTIVITY_THROTTLE_MS = 15_000
let pqWorker: Worker | null = null
let pqRequestId = 0
const pqPending = new Map<number, { resolve: (value: Uint8Array) => void; reject: (error: Error) => void }>()
const listeners = new Set<() => void>()

let walletsMeta: WalletMeta[] = []
let accountInfos: WalletAccount[] = []
let activeMeta: { walletId: string; index: number } = { walletId: RECORD, index: 0 }
let metaLoaded = false

const encoder = new TextEncoder()

function wipe(bytes: Uint8Array): void {
  bytes.fill(0)
}

function toBase64(bytes: Uint8Array): string {
  let out = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(out)
}

function fromBase64(value: string): Uint8Array {
  const raw = atob(value)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
  return out
}

function accountId(walletId: string, index: number): string {
  return `${walletId}:${index}`
}

function nextWalletId(): string {
  return `wallet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('Wallet storage is unavailable.'))
  })
}

async function tx<T>(store: string, mode: IDBTransactionMode, run: (objectStore: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(store, mode).objectStore(store))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(new Error('Wallet storage is unavailable.'))
    })
  } finally {
    db.close()
  }
}

async function readPayload(id = activeMeta.walletId): Promise<EncryptedPayload | null> {
  return tx<EncryptedPayload | undefined>(STORE, 'readonly', (store) => store.get(id)).then(
    (value) => value ?? null,
  )
}

async function writePayload(payload: EncryptedPayload, id = activeMeta.walletId): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite')
      transaction.objectStore(STORE).put(payload, id)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(new Error('Wallet could not be saved.'))
    })
  } finally {
    db.close()
  }
}

async function listWalletKeys(): Promise<string[]> {
  return tx<IDBValidKey[]>(STORE, 'readonly', (store) => store.getAllKeys()).then((keys) =>
    keys.filter((key): key is string => typeof key === 'string'),
  )
}

async function deleteAllWallets(): Promise<void> {
  const db = await openDb()
  try {
    await Promise.all([STORE, META_STORE].map((storeName) => new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      transaction.objectStore(storeName).clear()
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(new Error('Wallet could not be removed.'))
    })))
  } finally {
    db.close()
  }
}

async function readMeta<T>(key: string): Promise<T | undefined> {
  return tx<T | undefined>(META_STORE, 'readonly', (store) => store.get(key))
}

async function writeMeta(key: string, value: unknown): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(META_STORE, 'readwrite')
      transaction.objectStore(META_STORE).put(value, key)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(new Error('Wallet settings could not be saved.'))
    })
  } finally {
    db.close()
  }
}

async function deleteMeta(key: string): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(META_STORE, 'readwrite')
      transaction.objectStore(META_STORE).delete(key)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(new Error('Wallet settings could not be saved.'))
    })
  } finally {
    db.close()
  }
}

async function persistMeta(): Promise<void> {
  await Promise.all([
    writeMeta('wallets', walletsMeta),
    writeMeta('accounts', accountInfos),
    writeMeta('active', activeMeta),
  ])
}

async function loadMeta(): Promise<void> {
  try {
    const [savedWallets, savedAccounts, savedActive, keys] = await Promise.all([
      readMeta<WalletMeta[]>('wallets'),
      readMeta<WalletAccount[]>('accounts'),
      readMeta<{ walletId: string; index: number }>('active'),
      listWalletKeys(),
    ])
    walletsMeta = savedWallets?.length
      ? savedWallets
      : keys.map((id, index) => ({ id, label: id === RECORD ? 'Liber Wallet' : `Wallet ${index + 1}`, count: 1 }))
    accountInfos = savedAccounts ?? []
    // Wallets restored from an older database may not have cached public
    // account data yet. Keep a placeholder row until that wallet is unlocked.
    for (const wallet of walletsMeta) {
      if (accountInfos.some((item) => item.walletId === wallet.id)) continue
      accountInfos.push({
        id: accountId(wallet.id, 0),
        walletId: wallet.id,
        index: 0,
        label: 'Account 1',
        ecdsaAddress: '',
        mlPublicKeyHex: '',
      })
    }
    if (savedActive && walletsMeta.some((wallet) => wallet.id === savedActive.walletId)) activeMeta = savedActive
    else if (walletsMeta.length) activeMeta = { walletId: walletsMeta[0].id, index: 0 }
    metaLoaded = true
    notify()
  } catch {
    // Storage is optional; keep in-memory defaults.
  }
}

void loadMeta()

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations },
    material,
    256,
  )
  return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

async function encryptMnemonic(mnemonic: string, password: string): Promise<EncryptedPayload> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(password, salt, KDF_ITERATIONS)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(nonce) },
    key,
    new Uint8Array(encoder.encode(mnemonic)),
  )
  return {
    version: 1,
    kdf: { name: KDF_NAME, iterations: KDF_ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', nonce: toBase64(nonce), data: toBase64(new Uint8Array(ciphertext)) },
  }
}

async function decryptMnemonic(payload: EncryptedPayload, password: string): Promise<string> {
  try {
    const salt = fromBase64(payload.kdf.salt)
    const nonce = fromBase64(payload.cipher.nonce)
    const ciphertext = fromBase64(payload.cipher.data)
    const key = await deriveKey(password, salt, payload.kdf.iterations)
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(nonce) },
      key,
      new Uint8Array(ciphertext),
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('Incorrect password or corrupted backup.')
  }
}

function getPqWorker(): Worker {
  if (!pqWorker) {
    pqWorker = new Worker(new URL('../../workers/pq.worker.ts', import.meta.url), {
      type: 'module',
    })
    pqWorker.onmessage = (event: MessageEvent<PqResponse>) => {
      const response = event.data
      const entry = pqPending.get(response.id)
      if (!entry) return
      pqPending.delete(response.id)
      if (response.ok) entry.resolve(new Uint8Array(response.data))
      else entry.reject(new Error(response.error))
    }
    pqWorker.onerror = () => {
      for (const entry of pqPending.values()) entry.reject(new Error('Post-quantum worker failed.'))
      pqPending.clear()
      pqWorker?.terminate()
      pqWorker = null
    }
  }
  return pqWorker
}

function pqRequest(op: 'keygen' | 'sign', seed: Uint8Array, digest?: Uint8Array): Promise<Uint8Array> {
  const worker = getPqWorker()
  const id = ++pqRequestId
  const seedCopy = new Uint8Array(seed)
  const digestCopy = digest ? new Uint8Array(digest) : undefined
  const transfer: Transferable[] = [seedCopy.buffer]
  if (digestCopy) transfer.push(digestCopy.buffer)
  return new Promise<Uint8Array>((resolve, reject) => {
    pqPending.set(id, { resolve, reject })
    worker.postMessage(
      digestCopy ? { id, op, seed: seedCopy, digest: digestCopy } : { id, op, seed: seedCopy },
      transfer,
    )
  })
}

type DerivedAccount = Pick<Session, 'ecdsaKey' | 'mlSeed' | 'mlPublicKey' | 'ecdsaAddress'>

/** Derive one HD address and its matching hybrid post-quantum key. */
async function deriveAccount(seed: Uint8Array, index: number, mlLabel = ML_LABEL): Promise<DerivedAccount> {
  const node = HDKey.fromMasterSeed(seed).derive(`m/44'/60'/0'/0/${index}`)
  if (!node.privateKey) throw new Error('Key derivation failed.')
  const ecdsaKey = new Uint8Array(node.privateKey)
  const ecdsaAddress = privateKeyToAccount(bytesToHex(ecdsaKey)).address
  const mlSeed = hkdf(sha256, seed, encoder.encode(ML_SALT), encoder.encode(mlLabel), 32)
  const mlPublicKey = await pqRequest('keygen', mlSeed)
  return { ecdsaKey, mlSeed, mlPublicKey, ecdsaAddress }
}

function mlLabelFor(index: number): string {
  return index === 0 ? ML_LABEL : `${ML_LABEL}/account-${index}`
}

/** HD index + ML label of an account's active keys after `rotationCount` rotations. */
function keySlot(index: number, rotationCount: number): { keyIndex: number; mlLabel: string } {
  if (rotationCount <= 0) return { keyIndex: index, mlLabel: mlLabelFor(index) }
  const keyIndex = index + rotationCount
  return { keyIndex, mlLabel: `${ML_LABEL}/rotation-${keyIndex}` }
}

const SECP256K1_ORDER = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141')

/**
 * v2 rotation keys: HKDF namespace unique per (account index, rotationCount),
 * fully separate from HD account keys, so rotations can never collide with
 * another account or another rotation (C-2).
 */
async function deriveRotationV2(seed: Uint8Array, index: number, rotationCount: number): Promise<DerivedAccount> {
  let ecdsaKey: Uint8Array | null = null
  for (let counter = 0; counter < 256 && !ecdsaKey; counter += 1) {
    const info = `liber-wallet/rotation/v2/${index}/${rotationCount}/ecdsa${counter ? `/${counter}` : ''}`
    const candidate = hkdf(sha256, seed, encoder.encode(ML_SALT), encoder.encode(info), 32)
    const scalar = BigInt(bytesToHex(candidate))
    if (scalar > 0n && scalar < SECP256K1_ORDER) ecdsaKey = candidate
    else wipe(candidate)
  }
  if (!ecdsaKey) throw new Error('Key derivation failed.')
  const ecdsaAddress = privateKeyToAccount(bytesToHex(ecdsaKey)).address
  const mlLabel = `${ML_LABEL}/rotation-v2/${index}/${rotationCount}`
  const mlSeed = hkdf(sha256, seed, encoder.encode(ML_SALT), encoder.encode(mlLabel), 32)
  const mlPublicKey = await pqRequest('keygen', mlSeed)
  return { ecdsaKey, mlSeed, mlPublicKey, ecdsaAddress }
}

async function deriveForAccount(
  seed: Uint8Array,
  index: number,
  rotationCount: number,
  scheme: RotationScheme = 'legacy',
): Promise<DerivedAccount> {
  if (rotationCount <= 0) return deriveAccount(seed, index, mlLabelFor(index))
  if (scheme === 'v2') return deriveRotationV2(seed, index, rotationCount)
  const slot = keySlot(index, rotationCount)
  return deriveAccount(seed, slot.keyIndex, slot.mlLabel)
}

function storedRotation(walletId: string, index: number): { count: number; scheme: RotationScheme } {
  const item = accountInfos.find((entry) => entry.id === accountId(walletId, index))
  return { count: item?.rotationCount ?? 0, scheme: item?.rotationScheme ?? 'legacy' }
}

async function sessionFromMnemonic(
  mnemonic: string,
  walletId: string,
  index: number,
  rotationCount = 0,
  scheme: RotationScheme = 'legacy',
): Promise<Session> {
  if (!validateMnemonic(mnemonic, wordlist)) throw new Error('Invalid recovery phrase.')
  const seed = await mnemonicToSeed(mnemonic, '')
  try {
    const derived = await deriveForAccount(seed, index, rotationCount, scheme)
    return { seed, walletId, index, rotationCount, rotationScheme: rotationCount > 0 ? scheme : undefined, ...derived }
  } catch (error) {
    wipe(seed)
    throw error
  }
}

function accountInfo(source: Session | DerivedAccount, walletId: string, index: number, label?: string): WalletAccount {
  const existing = accountInfos.find((item) => item.id === accountId(walletId, index))
  return {
    id: accountId(walletId, index),
    walletId,
    index,
    label: label ?? existing?.label ?? `Account ${index + 1}`,
    ecdsaAddress: source.ecdsaAddress,
    mlPublicKeyHex: bytesToHex(source.mlPublicKey),
    // The deployed address is bound to the initial keys; never drop it when
    // refreshing public data or it would be recomputed from rotated keys.
    smartAccountAddress: existing?.smartAccountAddress,
    rotationCount: existing?.rotationCount ?? 0,
    rotationScheme: existing?.rotationScheme,
  }
}

/** Refresh the public account list for a wallet that is currently in memory. */
async function refreshAccountInfos(seed: Uint8Array, walletId: string, count: number): Promise<void> {
  const active = session?.walletId === walletId ? session.index : -1
  const infos: WalletAccount[] = []
  for (let index = 0; index < count; index += 1) {
    if (index === active && session) {
      infos.push(accountInfo(session, walletId, index))
    } else {
      const stored = storedRotation(walletId, index)
      const derived = await deriveForAccount(seed, index, stored.count, stored.scheme)
      infos.push(accountInfo(derived, walletId, index))
      wipe(derived.ecdsaKey)
      wipe(derived.mlSeed)
      wipe(derived.mlPublicKey)
    }
  }
  accountInfos = [...accountInfos.filter((item) => item.walletId !== walletId), ...infos]
}

function clearLockTimer(): void {
  if (lockTimer) {
    clearTimeout(lockTimer)
    lockTimer = null
  }
}

function startLockTimer(): void {
  clearLockTimer()
  lastActivity = Date.now()
  // The lock setting is an idle timeout, not a deadline from unlock. Browsers
  // throttle timers in hidden tabs, so pause the countdown while hidden and
  // restart it with a full interval when the page becomes visible again.
  if (typeof document !== 'undefined' && document.hidden) return
  lockTimer = setTimeout(() => lock(), lockMs)
}

function touch(): void {
  if (session) startLockTimer()
}

/** Reset the idle countdown when the user is actively using the page. */
function noteActivity(): void {
  if (!session) return
  if (Date.now() - lastActivity < ACTIVITY_THROTTLE_MS) return
  touch()
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!session) return
    if (document.hidden) clearLockTimer()
    else startLockTimer()
  })
}

if (typeof window !== 'undefined') {
  for (const event of ['pointerdown', 'keydown', 'wheel', 'focus'] as const) {
    window.addEventListener(event, noteActivity, { passive: true })
  }
}

export type PublicWalletState = {
  hasWallet: boolean
  locked: boolean
  wallets: WalletInfo[]
  activeAccountId?: string
  ecdsaAddress?: string
  mlPublicKeyHex?: string
}

export async function prepareRotation(password: string): Promise<{ ecdsaAddress: string; mlPublicKeyHex: `0x${string}` }> {
  touch()
  if (!session) throw new Error('Wallet is locked.')
  const boundWalletId = session.walletId
  const boundIndex = session.index
  const payload = await readPayload(boundWalletId)
  if (!payload) throw new Error('No wallet found on this device.')
  const mnemonic = await decryptMnemonic(payload, password)
  const seed = await mnemonicToSeed(mnemonic, '')
  try {
    // H-3: the pending rotation is bound to the account active at prepare
    // time; refuse if the session moved while deriving.
    if (!session || session.walletId !== boundWalletId || session.index !== boundIndex) {
      throw new Error('Account changed while preparing rotation. Start again on the intended account.')
    }
    const targetRotationCount = session.rotationCount + 1
    const derived = await deriveForAccount(seed, boundIndex, targetRotationCount, 'v2')
    if (pendingRotation) {
      wipe(pendingRotation.seed)
      wipe(pendingRotation.ecdsaKey)
      wipe(pendingRotation.mlSeed)
      wipe(pendingRotation.mlPublicKey)
    }
    pendingRotation = {
      seed,
      walletId: boundWalletId,
      index: boundIndex,
      rotationCount: session.rotationCount,
      rotationScheme: 'v2',
      targetRotationCount,
      ...derived,
    }
    // C-1: persist non-secret metadata so finalize survives the 1-hour
    // on-chain delay, auto-lock, and page reloads.
    const info: PendingRotationInfo = {
      walletId: boundWalletId,
      index: boundIndex,
      targetRotationCount,
      scheme: 'v2',
      ecdsaAddress: derived.ecdsaAddress,
      mlPublicKeyHex: bytesToHex(derived.mlPublicKey),
      smartAccountAddress: getActiveSmartAccountAddress(),
    }
    await writeMeta(PENDING_ROTATION_KEY, info)
    return { ecdsaAddress: derived.ecdsaAddress, mlPublicKeyHex: bytesToHex(derived.mlPublicKey) }
  } catch (error) {
    wipe(seed)
    throw error
  }
}

export function getPendingRotation(): { ecdsaAddress: string; mlPublicKeyHex: `0x${string}` } | null {
  if (!pendingRotation) return null
  return {
    ecdsaAddress: pendingRotation.ecdsaAddress,
    mlPublicKeyHex: bytesToHex(pendingRotation.mlPublicKey),
  }
}

/** Persisted pending-rotation metadata, if a rotation was prepared/scheduled. */
export async function getPendingRotationInfo(): Promise<PendingRotationInfo | null> {
  try {
    const info = await readMeta<PendingRotationInfo>(PENDING_ROTATION_KEY)
    if (!info || typeof info.walletId !== 'string' || typeof info.index !== 'number') return null
    return info
  } catch {
    return null
  }
}

/** Record that scheduleRotation succeeded on-chain (called after its receipt). */
export async function markRotationScheduled(smartAccount: string): Promise<void> {
  const info = await getPendingRotationInfo()
  if (!info) return
  if (session && (session.walletId !== info.walletId || session.index !== info.index)) {
    throw new Error('Pending rotation belongs to a different account.')
  }
  await writeMeta(PENDING_ROTATION_KEY, { ...info, smartAccountAddress: smartAccount, scheduledAt: Date.now() })
}

export async function finalizeRotationLocal(smartAccount?: string): Promise<void> {
  if (!session) throw new Error('Wallet is locked.')
  let pending = pendingRotation
  let rederived: DerivedAccount | null = null
  if (!pending) {
    // C-1 recovery path: in-memory pending is gone (lock/reload during the
    // 1-hour delay) but persisted metadata remains; re-derive target keys.
    const info = await getPendingRotationInfo()
    if (!info) throw new Error('No pending rotation.')
    if (info.walletId !== session.walletId || info.index !== session.index) {
      throw new Error('Pending rotation belongs to a different account. Switch to that account to finalize.')
    }
    rederived = await deriveForAccount(session.seed, info.index, info.targetRotationCount, info.scheme)
    if (rederived.ecdsaAddress.toLowerCase() !== info.ecdsaAddress.toLowerCase()) {
      wipe(rederived.ecdsaKey)
      wipe(rederived.mlSeed)
      wipe(rederived.mlPublicKey)
      throw new Error('Pending rotation keys do not match the scheduled owner.')
    }
    pending = {
      seed: session.seed,
      walletId: info.walletId,
      index: info.index,
      rotationCount: session.rotationCount,
      rotationScheme: info.scheme,
      targetRotationCount: info.targetRotationCount,
      smartAccountAddress: info.smartAccountAddress,
      ...rederived,
    }
  }
  // H-3: never install one account's rotation keys into another account.
  if (pending.walletId !== session.walletId || pending.index !== session.index) {
    throw new Error('Pending rotation belongs to a different account. Switch to that account to finalize.')
  }
  const previous = {
    ecdsaKey: session.ecdsaKey,
    mlSeed: session.mlSeed,
    mlPublicKey: session.mlPublicKey,
  }
  const id = accountId(session.walletId, session.index)
  // The deployed CREATE2 address is bound to the initial key pair and never
  // changes when the account's stored owner keys are rotated.
  const deployedAddress = smartAccount ?? pending.smartAccountAddress ?? session.smartAccountAddress
  session.ecdsaKey = pending.ecdsaKey
  session.mlSeed = pending.mlSeed
  session.mlPublicKey = pending.mlPublicKey
  session.ecdsaAddress = pending.ecdsaAddress
  session.rotationCount = pending.targetRotationCount
  session.rotationScheme = 'v2'
  session.smartAccountAddress = deployedAddress
  wipe(previous.ecdsaKey)
  wipe(previous.mlSeed)
  wipe(previous.mlPublicKey)
  accountInfos = accountInfos.map((item) =>
    item.id === id
      ? {
          ...item,
          ecdsaAddress: session!.ecdsaAddress,
          mlPublicKeyHex: bytesToHex(session!.mlPublicKey),
          smartAccountAddress: deployedAddress ?? item.smartAccountAddress,
          rotationCount: session!.rotationCount,
          rotationScheme: 'v2' as const,
        }
      : item,
  )
  if (pendingRotation) {
    // Pending seed is a separate copy; the session keeps its own.
    wipe(pendingRotation.seed)
    pendingRotation = null
  }
  await persistMeta()
  await deleteMeta(PENDING_ROTATION_KEY)
  touch()
  notify()
}

export function getLockMinutes(): number {
  return Math.round(lockMs / 60_000)
}

export function setLockMinutes(minutes: number): void {
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) {
    throw new Error('Lock timer must be between 1 and 60 minutes.')
  }
  lockMs = minutes * 60_000
  try {
    window.localStorage.setItem(LOCK_SETTING_KEY, String(lockMs))
  } catch {
    // The setting still applies for this session.
  }
  if (session) startLockTimer()
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notify(): void {
  for (const listener of listeners) listener()
}

export function getState(): PublicWalletState {
  const wallets: WalletInfo[] = walletsMeta.map((wallet) => ({
    id: wallet.id,
    label: wallet.label,
    accounts: accountInfos.filter((item) => item.walletId === wallet.id),
  }))
  if (!session) return { hasWallet: wallets.length > 0, locked: true, wallets }
  return {
    hasWallet: true,
    locked: false,
    wallets,
    activeAccountId: accountId(session.walletId, session.index),
    ecdsaAddress: session.ecdsaAddress,
    mlPublicKeyHex: bytesToHex(session.mlPublicKey),
  }
}

/** Deployed smart-account address of the active key pair, if already known. */
export function getActiveSmartAccountAddress(): string | undefined {
  if (!session) return undefined
  const id = accountId(session.walletId, session.index)
  return accountInfos.find((item) => item.id === id)?.smartAccountAddress ?? session.smartAccountAddress
}

export async function hasStoredWallet(): Promise<boolean> {
  if (!metaLoaded) await loadMeta()
  return walletsMeta.length > 0
}

/** Create a wallet and switch to it. The recovery phrase is shown once. */
export async function createWallet(password: string, label?: string): Promise<PublicWalletState> {
  const mnemonic = generateMnemonic(wordlist, 256)
  const payload = await encryptMnemonic(mnemonic, password)
  const id = walletsMeta.length === 0 ? RECORD : nextWalletId()
  await writePayload(payload, id)
  const derived = await sessionFromMnemonic(mnemonic, id, 0)
  clearActiveSession()
  const walletLabel = label?.trim() || (id === RECORD ? 'Liber Wallet' : `Wallet ${walletsMeta.length + 1}`)
  if (!walletsMeta.some((wallet) => wallet.id === id)) {
    walletsMeta = [...walletsMeta, { id, label: walletLabel, count: 1 }]
  } else {
    walletsMeta = walletsMeta.map((wallet) => (wallet.id === id ? { ...wallet, label: walletLabel } : wallet))
  }
  accountInfos = [...accountInfos.filter((item) => item.walletId !== id), accountInfo(derived, id, 0, 'Account 1')]
  activeMeta = { walletId: id, index: 0 }
  session = derived
  pendingMnemonic = mnemonic
  await persistMeta()
  startLockTimer()
  notify()
  return getState()
}

/** Add another independent wallet to this browser and switch to it. */
export async function addWallet(password: string, label?: string): Promise<PublicWalletState> {
  return createWallet(password, label)
}

function normalizeMnemonic(input: string): string {
  return input.trim().toLowerCase().split(/\s+/).join(' ')
}

/** Import a wallet from its 24-word recovery phrase and encrypt it with a new local password. */
export async function importWalletFromMnemonic(input: string, password: string, label?: string): Promise<PublicWalletState> {
  const mnemonic = normalizeMnemonic(input)
  if (mnemonic.split(' ').length !== 24 || !validateMnemonic(mnemonic, wordlist)) {
    throw new Error('Invalid recovery phrase. Enter all 24 words in order.')
  }
  const payload = await encryptMnemonic(mnemonic, password)
  const id = walletsMeta.length === 0 ? RECORD : nextWalletId()
  const derived = await sessionFromMnemonic(mnemonic, id, 0)
  await writePayload(payload, id)
  clearActiveSession()
  const walletLabel = label?.trim() || (id === RECORD ? 'Liber Wallet' : `Imported ${walletsMeta.length + 1}`)
  walletsMeta = [...walletsMeta, { id, label: walletLabel, count: 1 }]
  accountInfos = [...accountInfos.filter((item) => item.walletId !== id), accountInfo(derived, id, 0, 'Account 1')]
  activeMeta = { walletId: id, index: 0 }
  session = derived
  await persistMeta()
  startLockTimer()
  notify()
  return getState()
}

/** Add the next HD address to the wallet that is currently unlocked. */
export async function addAccount(label?: string): Promise<WalletAccount> {
  if (!session) throw new Error('Unlock Liber Wallet first.')
  const wallet = walletsMeta.find((item) => item.id === session!.walletId)
  const usedKeyIndices = accountInfos
    .filter((item) => item.walletId === session!.walletId)
    .map((item) => item.index + (item.rotationCount ?? 0) + 1)
  const index = Math.max(wallet?.count ?? 0, ...usedKeyIndices, 0)
  const derived = await deriveAccount(session.seed, index, mlLabelFor(index))
  const info = accountInfo(derived, session.walletId, index, label?.trim() || `Account ${index + 1}`)
  walletsMeta = walletsMeta.map((item) => (item.id === session!.walletId ? { ...item, count: index + 1 } : item))
  accountInfos = [...accountInfos.filter((item) => item.id !== info.id), info]
  const previous = session
  session = { ...session, ...derived, index, rotationCount: 0, rotationScheme: undefined, smartAccountAddress: undefined }
  if (previous) {
    wipe(previous.ecdsaKey)
    wipe(previous.mlSeed)
    wipe(previous.mlPublicKey)
  }
  activeMeta = { walletId: session.walletId, index }
  await persistMeta()
  touch()
  notify()
  return info
}

/** Use one of the addresses of the unlocked wallet. No password needed. */
export async function selectAccount(account: string | WalletAccount): Promise<void> {
  if (!session) throw new Error('Unlock Liber Wallet first.')
  const id = typeof account === 'string' ? account : account.id
  const [walletId, rawIndex] = id.split(':')
  const index = Number(rawIndex)
  if (walletId !== session.walletId) throw new Error('Unlock that wallet before using its addresses.')
  if (!Number.isInteger(index) || index < 0) throw new Error('Unknown address.')
  if (index === session.index) return
  const stored = storedRotation(session.walletId, index)
  const derived = await deriveForAccount(session.seed, index, stored.count, stored.scheme)
  const previous = session
  session = {
    ...session,
    ...derived,
    index,
    rotationCount: stored.count,
    rotationScheme: stored.count > 0 ? stored.scheme : undefined,
    smartAccountAddress: undefined,
  }
  if (previous) {
    wipe(previous.ecdsaKey)
    wipe(previous.mlSeed)
    wipe(previous.mlPublicKey)
  }
  activeMeta = { walletId: session.walletId, index }
  await persistMeta()
  touch()
  notify()
}

/** Switch to another stored wallet. Requires that wallet's password. */
export async function switchWallet(walletId: string, password: string): Promise<PublicWalletState> {
  if (!walletsMeta.some((wallet) => wallet.id === walletId)) throw new Error('Unknown wallet.')
  const payload = await readPayload(walletId)
  if (!payload) throw new Error('No wallet found on this device.')
  const mnemonic = await decryptMnemonic(payload, password)
  const wallet = walletsMeta.find((item) => item.id === walletId)!
  const stored = accountInfos.find((item) => item.id === accountId(walletId, 0))
  const derived = await sessionFromMnemonic(mnemonic, walletId, 0, stored?.rotationCount ?? 0, stored?.rotationScheme ?? 'legacy')
  const previous = session
  clearActiveSession()
  session = derived
  activeMeta = { walletId, index: 0 }
  if (stored?.ecdsaAddress && stored.ecdsaAddress.toLowerCase() !== session.ecdsaAddress.toLowerCase()) {
    await recoverRotatedKeys(stored.ecdsaAddress)
  }
  await refreshAccountInfos(derived.seed, walletId, wallet.count || 1)
  if (previous) {
    wipe(previous.seed)
    wipe(previous.ecdsaKey)
    wipe(previous.mlSeed)
    wipe(previous.mlPublicKey)
  }
  await persistMeta()
  startLockTimer()
  notify()
  return getState()
}

export function renameAccount(account: string | WalletAccount, label: string): void {
  const id = typeof account === 'string' ? account : account.id
  const clean = label.trim().slice(0, 40)
  if (!clean) throw new Error('Enter a name for this address.')
  accountInfos = accountInfos.map((item) => (item.id === id ? { ...item, label: clean } : item))
  void persistMeta()
  notify()
}

export function renameWallet(walletId: string, label: string): void {
  const clean = label.trim().slice(0, 40)
  if (!clean) throw new Error('Enter a name for this wallet.')
  walletsMeta = walletsMeta.map((wallet) => (wallet.id === walletId ? { ...wallet, label: clean } : wallet))
  void persistMeta()
  notify()
}

/**
 * Recovery for accounts rotated before rotation state was persisted (or
 * imported on a fresh device): scan rotation slots until the derived owner
 * matches the expected on-chain `ecdsaOwner`, then adopt and persist that
 * rotation count. Returns true when the active keys now match.
 */
export async function recoverRotatedKeys(expectedOwner: string): Promise<boolean> {
  if (!session) throw new Error('Wallet is locked.')
  const expected = expectedOwner.toLowerCase()
  if (session.ecdsaAddress.toLowerCase() === expected) return true
  for (let rotationCount = 1; rotationCount <= 16; rotationCount += 1) {
    for (const scheme of ['legacy', 'v2'] as const) {
    const derived = await deriveForAccount(session.seed, session.index, rotationCount, scheme)
    if (derived.ecdsaAddress.toLowerCase() === expected) {
      const previous = session
      session = { ...session, ...derived, rotationCount, rotationScheme: scheme }
      wipe(previous.ecdsaKey)
      wipe(previous.mlSeed)
      wipe(previous.mlPublicKey)
      const id = accountId(session.walletId, session.index)
      accountInfos = accountInfos.map((item) =>
        item.id === id
          ? {
              ...item,
              ecdsaAddress: session!.ecdsaAddress,
              mlPublicKeyHex: bytesToHex(session!.mlPublicKey),
              rotationCount,
              rotationScheme: scheme,
            }
          : item,
      )
      await persistMeta()
      touch()
      notify()
      return true
    }
    wipe(derived.ecdsaKey)
    wipe(derived.mlSeed)
    wipe(derived.mlPublicKey)
    }
  }
  return false
}

export async function unlock(password: string): Promise<PublicWalletState> {
  if (!metaLoaded) await loadMeta()
  const wallet = walletsMeta.find((item) => item.id === activeMeta.walletId) ?? walletsMeta[0]
  if (!wallet) throw new Error('No wallet found on this device.')
  const payload = await readPayload(wallet.id)
  if (!payload) throw new Error('No wallet found on this device.')
  const mnemonic = await decryptMnemonic(payload, password)
  const index = Math.min(activeMeta.index, Math.max(wallet.count - 1, 0))
  const stored = accountInfos.find((item) => item.id === accountId(wallet.id, index))
  const derived = await sessionFromMnemonic(mnemonic, wallet.id, index, stored?.rotationCount ?? 0, stored?.rotationScheme ?? 'legacy')
  const previous = session
  clearActiveSession()
  session = derived
  activeMeta = { walletId: wallet.id, index }
  // Accounts rotated before rotation state was persisted have the rotated
  // owner address saved locally but no rotationCount; recover by scanning.
  if (stored?.ecdsaAddress && stored.ecdsaAddress.toLowerCase() !== session.ecdsaAddress.toLowerCase()) {
    await recoverRotatedKeys(stored.ecdsaAddress)
  }
  await refreshAccountInfos(derived.seed, wallet.id, wallet.count || 1)
  if (previous) {
    wipe(previous.seed)
    wipe(previous.ecdsaKey)
    wipe(previous.mlSeed)
    wipe(previous.mlPublicKey)
  }
  startLockTimer()
  notify()
  return getState()
}

function clearActiveSession(): void {
  // In-memory pending keys are wiped on lock, but persisted pending-rotation
  // metadata intentionally survives so finalize can re-derive after unlock.
  clearLockTimer()
  if (session) {
    wipe(session.seed)
    wipe(session.ecdsaKey)
    wipe(session.mlSeed)
    wipe(session.mlPublicKey)
    session = null
  }
  if (pendingRotation) {
    wipe(pendingRotation.seed)
    wipe(pendingRotation.ecdsaKey)
    wipe(pendingRotation.mlSeed)
    wipe(pendingRotation.mlPublicKey)
    pendingRotation = null
  }
  clearPendingMnemonic()
}

export function lock(): void {
  clearActiveSession()
  notify()
}

/** Re-enters the password and returns a short-lived string for DOM display. */
export async function revealMnemonic(password: string): Promise<string> {
  touch()
  if (!session) throw new Error('Wallet is locked.')
  const payload = await readPayload(session.walletId)
  if (!payload) throw new Error('No wallet found on this device.')
  return decryptMnemonic(payload, password)
}

/** Verify the local password without exposing the recovery phrase. */
export async function verifyPassword(password: string): Promise<boolean> {
  touch()
  if (!session) throw new Error('Wallet is locked.')
  const payload = await readPayload(session.walletId)
  if (!payload) throw new Error('No wallet found on this device.')
  try {
    await decryptMnemonic(payload, password)
    return true
  } catch {
    return false
  }
}

/** Consumed directly into a DOM node by the creation screen; never stored in React state. */
export function takePendingMnemonic(): string | null {
  const value = pendingMnemonic
  pendingMnemonic = null
  return value
}

export function keepPendingMnemonic(): boolean {
  return pendingMnemonic !== null
}

export function peekPendingMnemonic(): string | null {
  return pendingMnemonic
}

export function verifyPendingWords(indices: number[], words: string[]): boolean {
  if (!pendingMnemonic) return false
  const list = pendingMnemonic.split(' ')
  return (
    indices.length === words.length &&
    indices.every((index, position) => list[index] === words[position].trim().toLowerCase())
  )
}

export function clearPendingMnemonic(): void {
  pendingMnemonic = null
}

export async function forgetWallet(): Promise<void> {
  lock()
  // Clears both stores, including persisted pending-rotation metadata.
  await deleteAllWallets()
  walletsMeta = []
  accountInfos = []
  activeMeta = { walletId: RECORD, index: 0 }
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (
        key.startsWith('liberswap-activity:') ||
        key === 'liber-wallet-custom-tokens' ||
        key === LOCK_SETTING_KEY
      ) window.localStorage.removeItem(key)
    }
  } catch {
    // Storage is optional.
  }
}

/**
 * Local account used only to submit the signed handleOps transaction. It is
 * never persisted and must not be cached outside this signing call.
 */
export function relayerAccount() {
  if (!session) throw new Error('Wallet is locked.')
  return privateKeyToAccount(bytesToHex(session.ecdsaKey))
}

export async function signEcdsaDigest(digest: Uint8Array): Promise<`0x${string}`> {
  touch()
  if (!session) throw new Error('Wallet is locked.')
  const signature = await sign({
    hash: bytesToHex(new Uint8Array(digest)),
    privateKey: bytesToHex(session.ecdsaKey),
  })
  return serializeSignature(signature) as `0x${string}`
}

export async function signMlDigest(digest: Uint8Array): Promise<Uint8Array> {
  touch()
  if (!session) throw new Error('Wallet is locked.')
  return pqRequest('sign', session.mlSeed, digest)
}
