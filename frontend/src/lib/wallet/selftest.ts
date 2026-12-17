// Local, dependency-free self-checks. Run from the Vite dev server console:
//   const m = await import('/src/lib/wallet/selftest.ts')
//   await m.runSelfTests()

import { mnemonicToSeed, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { HDKey } from '@scure/bip32'
import { bytesToHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { fmtUnitsShort, fmtUsd8, parseDeadlineMinutes, slippageError } from '../format'
import { pack128 } from './userOperation'
import init, { keygenFromSeed, signDigest, verifySignature } from '../../wasm/liber_wallet_pq.js'

type Result = { name: string; ok: boolean; detail: string }
const results: Result[] = []

function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail })
}

const encoder = new TextEncoder()

async function testMnemonic() {
  const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
  check('BIP-39 valid vector', validateMnemonic(mnemonic, wordlist))
  const seed = await mnemonicToSeed(mnemonic, '')
  check(
    'BIP-39 seed vector',
    bytesToHex(seed) ===
      '0x5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4',
  )
  const node = HDKey.fromMasterSeed(seed).derive("m/44'/60'/0'/0/0")
  const address = node.privateKey ? privateKeyToAccount(bytesToHex(node.privateKey)).address : ''
  check(
    'ECDSA derivation vector',
    address.toLowerCase() === '0x9858effd232b4033e47d90003d41ec34ecaeda94',
    address,
  )
}

async function testPq() {
  await init()
  const seed = new Uint8Array(32).fill(1)
  const publicKey = keygenFromSeed(seed)
  check('ML-DSA public key size', publicKey.length === 1312, String(publicKey.length))
  const digest = new Uint8Array(32).fill(7)
  const signature = signDigest(seed, digest)
  check('ML-DSA signature size', signature.length === 2420, String(signature.length))
  check('ML-DSA verify vector', verifySignature(publicKey, digest, signature))
  const wrong = new Uint8Array(digest)
  wrong[0] ^= 1
  check('ML-DSA rejects wrong digest', !verifySignature(publicKey, wrong, signature))
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations },
    material,
    256,
  )
  return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

async function testEncryption() {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey('TestPass123!Long', salt, 310_000)
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, encoder.encode('backup payload'))
  const good = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext)
  check('AES-GCM round trip', new TextDecoder().decode(good) === 'backup payload')
  const badKey = await deriveKey('WrongPassword', salt, 310_000)
  let rejected = false
  try {
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, badKey, ciphertext)
  } catch {
    rejected = true
  }
  check('Wrong password rejected', rejected)
  check('Ciphertext not plaintext', !new TextDecoder().decode(new Uint8Array(ciphertext)).includes('backup'))
}

function testPackingAndFormat() {
  const packed = pack128(1n, 2n)
  check('UserOp gas packing', packed === '0x0000000000000000000000000000000100000000000000000000000000000002', packed)
  check('Amount formatting', fmtUnitsShort(1_234_500_000_000_000_000n, 18) === '1.2345')
  check('Tiny price label', fmtUsd8(1n) === '<$0.00001')
  check('Slippage cap error', slippageError('51') !== null)
  check('Deadline bounds', parseDeadlineMinutes('181').error !== null)
  check('Bigint fee math', (6_200_000n * 2_000_000_000n) / 10n ** 18n === 0n)
}

export async function runSelfTests(): Promise<{ passed: number; failed: number; results: Result[] }> {
  results.length = 0
  try {
    await testMnemonic()
    await testPq()
    await testEncryption()
    testPackingAndFormat()
  } catch (error) {
    check('Unexpected exception', false, error instanceof Error ? error.message : String(error))
  }
  return {
    passed: results.filter((result) => result.ok).length,
    failed: results.filter((result) => !result.ok).length,
    results: [...results],
  }
}
