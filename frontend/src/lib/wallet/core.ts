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

type EncryptedPayload = {
  version: 1
  kdf: { name: typeof KDF_NAME; iterations: number; salt: string }
  cipher: { name: 'AES-GCM'; nonce: string; data: string }
}

type BackupFile = {
  format: 'liber-wallet-encrypted-backup'
  version: 1
  address: string
  payload: EncryptedPayload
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
  ecdsaKey: Uint8Array
  mlSeed: Uint8Array
  mlPublicKey: Uint8Array
  ecdsaAddress: string
}

type PqResponse =
  | { id: number; ok: true; data: Uint8Array }
  | { id: number; ok: false; error: string }

type PendingRotation = Session & { ecdsaAddress: string }

let session: Session | null = null
let pendingRotation: PendingRotation | null = null
let pendingMnemonic: string | null = null
let lockTimer: ReturnType<typeof setTimeout> | null = null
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

async function sessionFromMnemonic(mnemonic: string, walletId: string, index: number): Promise<Session> {
  if (!validateMnemonic(mnemonic, wordlist)) throw new Error('Invalid recovery phrase.')
  const seed = await mnemonicToSeed(mnemonic, '')
  try {
    const derived = await deriveAccount(seed, index, mlLabelFor(index))
    return { seed, walletId, index, ...derived }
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
      const derived = await deriveAccount(seed, index, mlLabelFor(index))
      infos.push(accountInfo(derived, walletId, index))
      wipe(derived.ecdsaKey)
      wipe(derived.mlSeed)
      wipe(derived.mlPublicKey)
    }
  }
  accountInfos = [...accountInfos.filter((item) => item.walletId !== walletId), ...infos]
}

function startLockTimer(): void {
  if (lockTimer) clearTimeout(lockTimer)
  lockTimer = setTimeout(() => lock(), lockMs)
}

function touch(): void {
  if (session) startLockTimer()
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
  const payload = await readPayload(session.walletId)
  if (!payload) throw new Error('No wallet found on this device.')
  const mnemonic = await decryptMnemonic(payload, password)
  const seed = await mnemonicToSeed(mnemonic, '')
  try {
    const index = session.index + 1
    const derived = await deriveAccount(seed, index, `${ML_LABEL}/rotation-${index}`)
    pendingRotation = { seed, walletId: session.walletId, index: session.index, ...derived }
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

export function finalizeRotationLocal(): void {
  if (!pendingRotation || !session) throw new Error('No pending rotation.')
  session.ecdsaKey = pendingRotation.ecdsaKey
  session.mlSeed = pendingRotation.mlSeed
  session.mlPublicKey = pendingRotation.mlPublicKey
  session.ecdsaAddress = pendingRotation.ecdsaAddress
  accountInfos = accountInfos.map((item) =>
    item.id === accountId(session!.walletId, session!.index)
      ? { ...item, ecdsaAddress: session!.ecdsaAddress, mlPublicKeyHex: bytesToHex(session!.mlPublicKey) }
      : item,
  )
  pendingRotation = null
  void persistMeta()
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
  lock()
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

/** Restore an encrypted backup as a new wallet (never overwrites an existing one). */
export async function importWallet(json: string, password: string, label?: string): Promise<PublicWalletState> {
  let backup: BackupFile
  try {
    backup = JSON.parse(json) as BackupFile
  } catch {
    throw new Error('This is not a Liber Wallet backup file.')
  }
  if (backup.format !== 'liber-wallet-encrypted-backup' || backup.version !== 1) {
    throw new Error('Unsupported backup file.')
  }
  const mnemonic = await decryptMnemonic(backup.payload, password)
  const id = nextWalletId()
  const derived = await sessionFromMnemonic(mnemonic, id, 0)
  if (backup.address && backup.address.toLowerCase() !== derived.ecdsaAddress.toLowerCase()) {
    wipe(derived.seed)
    wipe(derived.ecdsaKey)
    wipe(derived.mlSeed)
    wipe(derived.mlPublicKey)
    throw new Error('Backup does not match this wallet.')
  }
  await writePayload(backup.payload, id)
  lock()
  const walletLabel = label?.trim() || `Imported ${walletsMeta.length + 1}`
  walletsMeta = [...walletsMeta, { id, label: walletLabel, count: 1 }]
  accountInfos = [...accountInfos.filter((item) => item.walletId !== id), accountInfo(derived, id, 0, 'Account 1')]
  activeMeta = { walletId: id, index: 0 }
  session = derived
  await persistMeta()
  startLockTimer()
  notify()
  return getState()
}

/** Kept for the original restore screen; restores into the primary wallet. */
export async function importBackup(json: string, password: string): Promise<PublicWalletState> {
  let backup: BackupFile
  try {
    backup = JSON.parse(json) as BackupFile
  } catch {
    throw new Error('This is not a Liber Wallet backup file.')
  }
  if (backup.format !== 'liber-wallet-encrypted-backup' || backup.version !== 1) {
    throw new Error('Unsupported backup file.')
  }
  const mnemonic = await decryptMnemonic(backup.payload, password)
  const id = RECORD
  const derived = await sessionFromMnemonic(mnemonic, id, 0)
  if (backup.address && backup.address.toLowerCase() !== derived.ecdsaAddress.toLowerCase()) {
    wipe(derived.seed)
    wipe(derived.ecdsaKey)
    wipe(derived.mlSeed)
    wipe(derived.mlPublicKey)
    throw new Error('Backup does not match this wallet.')
  }
  await writePayload(backup.payload, id)
  lock()
  if (!walletsMeta.some((wallet) => wallet.id === id)) {
    walletsMeta = [...walletsMeta, { id, label: 'Liber Wallet', count: 1 }]
  }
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
  const index = wallet?.count ?? accountInfos.filter((item) => item.walletId === session!.walletId).length
  const derived = await deriveAccount(session.seed, index, mlLabelFor(index))
  const info = accountInfo(derived, session.walletId, index, label?.trim() || `Account ${index + 1}`)
  walletsMeta = walletsMeta.map((item) => (item.id === session!.walletId ? { ...item, count: index + 1 } : item))
  accountInfos = [...accountInfos.filter((item) => item.id !== info.id), info]
  const previous = session
  session = { ...session, ...derived, index }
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
  const derived = await deriveAccount(session.seed, index, mlLabelFor(index))
  const previous = session
  session = { ...session, ...derived, index }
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
  const derived = await sessionFromMnemonic(mnemonic, walletId, 0)
  const previous = session
  lock()
  session = derived
  activeMeta = { walletId, index: 0 }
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

export async function unlock(password: string): Promise<PublicWalletState> {
  if (!metaLoaded) await loadMeta()
  const wallet = walletsMeta.find((item) => item.id === activeMeta.walletId) ?? walletsMeta[0]
  if (!wallet) throw new Error('No wallet found on this device.')
  const payload = await readPayload(wallet.id)
  if (!payload) throw new Error('No wallet found on this device.')
  const mnemonic = await decryptMnemonic(payload, password)
  const index = Math.min(activeMeta.index, Math.max(wallet.count - 1, 0))
  const derived = await sessionFromMnemonic(mnemonic, wallet.id, index)
  const previous = session
  lock()
  session = derived
  activeMeta = { walletId: wallet.id, index }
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

export function lock(): void {
  if (lockTimer) {
    clearTimeout(lockTimer)
    lockTimer = null
  }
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

export async function exportBackup(): Promise<string> {
  touch()
  if (!session) throw new Error('Wallet is locked.')
  const payload = await readPayload(session.walletId)
  if (!payload) throw new Error('No wallet found on this device.')
  const backup: BackupFile = {
    format: 'liber-wallet-encrypted-backup',
    version: 1,
    address: session.ecdsaAddress,
    payload,
  }
  return JSON.stringify(backup, null, 2)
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
  await deleteAllWallets()
  walletsMeta = []
  accountInfos = []
  activeMeta = { walletId: RECORD, index: 0 }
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
