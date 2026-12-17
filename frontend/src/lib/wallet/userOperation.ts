import {
  concatHex,
  encodeFunctionData,
  hashMessage,
  hexToBytes,
  parseAbi,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { getUserOperationReceipt, sendUserOperation, waitForReceipt } from '../bundler'
import { signEcdsaDigest, signMlDigest } from './core'
import { requestPassword } from './passwordGate'

const entryPointAbi = parseAbi([
  'function getNonce(address sender, uint192 key) view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function getUserOpHash((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature) userOp) view returns (bytes32)',
])

const factoryAbi = parseAbi([
  'function getAddress(address ecdsaOwner, bytes mlPublicKey) view returns (address)',
  'function createAccount(address ecdsaOwner, bytes mlPublicKey) returns (address)',
])

const accountAbi = parseAbi([
  'function execute(address dest, uint256 value, bytes func)',
  'function executeBatch(address[] dest, uint256[] value, bytes[] func)',
])

const PRIORITY_FEE = 2_000_000_000n
const GAS_MARGIN = 120n
// eth_estimateUserOperationGas simulates with an empty signature, so
// HybridAccount.validateUserOp returns before paying prefund and the bundler
// reports AA21. Send conservative explicit limits instead; the account pays
// prefund from its own QMS balance once the real hybrid signature verifies.
const PRE_VERIFICATION_GAS = 250_000n
const DEPLOYED_VERIFICATION_GAS = 9_000_000n
const UNDEPLOYED_VERIFICATION_GAS = 11_000_000n
const DEPLOYED_MAX_CALL_GAS = 5_500_000n
const UNDEPLOYED_MAX_CALL_GAS = 3_800_000n
const MIN_CALL_GAS = 150_000n
const EXECUTE_OVERHEAD_GAS = 100_000n
const FALLBACK_CALL_GAS = 500_000n
const FALLBACK_BATCH_CALL_GAS = 1_000_000n
const EXTRA_BATCH_CALL_OVERHEAD = 30_000n

export type PackedUserOperation = {
  sender: Address
  nonce: bigint
  initCode: Hex
  callData: Hex
  accountGasLimits: Hex
  preVerificationGas: bigint
  gasFees: Hex
  paymasterAndData: Hex
  signature: Hex
}

// ERC-4337 v0.7 off-chain shape expected by bundlers. The EntryPoint packs
// these into PackedUserOperation on-chain; we keep that form only for hashing.
type WireUserOperation = {
  sender: Address
  nonce: Hex
  factory: Address | null
  factoryData: Hex
  callData: Hex
  callGasLimit: Hex
  verificationGasLimit: Hex
  preVerificationGas: Hex
  maxFeePerGas: Hex
  maxPriorityFeePerGas: Hex
  paymaster: null
  paymasterVerificationGasLimit: null
  paymasterPostOpGasLimit: null
  paymasterData: Hex
  signature: Hex
}

type WireFields = {
  factory: Address | null
  factoryData: Hex
  callGasLimit: bigint
  verificationGasLimit: bigint
  preVerificationGas: bigint
  maxFeePerGas: bigint
  maxPriorityFeePerGas: bigint
  signature: Hex
}

export function pack128(high: bigint, low: bigint): Hex {
  return toHex((high << 128n) | low, { size: 32 })
}

function scaled(value: bigint): bigint {
  return (value * GAS_MARGIN) / 100n
}

export function counterfactualAddress(
  client: PublicClient,
  factory: Address,
  ecdsaOwner: Address,
  mlPublicKey: Hex,
): Promise<Address> {
  return client.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: 'getAddress',
    args: [ecdsaOwner, mlPublicKey],
  })
}

export function accountDeployed(client: PublicClient, account: Address): Promise<boolean> {
  return client.getBytecode({ address: account }).then((code) => !!code && code !== '0x')
}

export type SendArgs = {
  client: PublicClient
  account: Address
  factory: Address
  entryPoint: Address
  ecdsaOwner: Address
  mlPublicKey: Hex
  target: Address
  value: bigint
  data: Hex
  calls?: { target: Address; value: bigint; data: Hex }[]
}

async function estimateInnerCallGas(
  client: PublicClient,
  account: Address,
  calls: { target: Address; value: bigint; data: Hex }[],
): Promise<bigint | null> {
  try {
    const estimates = await Promise.all(
      calls.map((call) =>
        client.estimateGas({
          account,
          to: call.target,
          value: call.value,
          data: call.data,
        } as any),
      ),
    )
    return estimates.reduce((sum, value) => sum + value, 0n)
  } catch {
    return null
  }
}

export async function buildAndSendUserOperation(args: SendArgs): Promise<{ hash: string; op: PackedUserOperation }> {
  // Every signing path goes through here. Require the local password before
  // touching chain state or building a signature.
  if (!(await requestPassword())) throw new Error('Password verification cancelled. Transaction not sent.')
  const { client, account, entryPoint } = args
  const nonce = await client.readContract({
    address: entryPoint,
    abi: entryPointAbi,
    functionName: 'getNonce',
    args: [account, 0n],
  })
  const deployed = await accountDeployed(client, account)
  const factoryData: Hex = deployed
    ? '0x'
    : encodeFunctionData({
        abi: factoryAbi,
        functionName: 'createAccount',
        args: [args.ecdsaOwner, args.mlPublicKey],
      })
  const factory = deployed ? null : args.factory
  const initCode: Hex = deployed ? '0x' : concatHex([args.factory, factoryData])

  const callData = args.calls?.length
    ? encodeFunctionData({
        abi: accountAbi,
        functionName: 'executeBatch',
        args: [
          args.calls.map((call) => call.target),
          args.calls.map((call) => call.value),
          args.calls.map((call) => call.data),
        ],
      })
    : encodeFunctionData({
        abi: accountAbi,
        functionName: 'execute',
        args: [args.target, args.value, args.data],
      })

  const block = await client.getBlock({ blockTag: 'latest' })
  const baseFee = block.baseFeePerGas ?? 0n
  const maxFeePerGas = scaled(baseFee * 2n + PRIORITY_FEE)

  const calls = args.calls?.length
    ? args.calls
    : [{ target: args.target, value: args.value, data: args.data }]
  const verificationGasLimit = deployed
    ? DEPLOYED_VERIFICATION_GAS
    : UNDEPLOYED_VERIFICATION_GAS
  const maxCallGas = deployed ? DEPLOYED_MAX_CALL_GAS : UNDEPLOYED_MAX_CALL_GAS
  const batchOverhead =
    EXECUTE_OVERHEAD_GAS + BigInt(Math.max(calls.length - 1, 0)) * EXTRA_BATCH_CALL_OVERHEAD

  let callGasLimit: bigint
  const inner = await estimateInnerCallGas(client, account, calls)
  if (inner !== null) {
    callGasLimit = scaled(inner) + batchOverhead
  } else {
    // Approve + swap is estimated with each call separately, so the swap
    // call fails while its approval is still pending. Use a safe batch limit.
    callGasLimit = args.calls?.length ? FALLBACK_BATCH_CALL_GAS : FALLBACK_CALL_GAS
  }
  if (callGasLimit < MIN_CALL_GAS) callGasLimit = MIN_CALL_GAS
  if (callGasLimit > maxCallGas) callGasLimit = maxCallGas

  const fields: WireFields = {
    factory,
    factoryData,
    callGasLimit,
    verificationGasLimit,
    preVerificationGas: PRE_VERIFICATION_GAS,
    maxFeePerGas,
    maxPriorityFeePerGas: PRIORITY_FEE,
    signature: '0x',
  }

  const op: PackedUserOperation = {
    sender: account,
    nonce,
    initCode,
    callData,
    accountGasLimits: pack128(fields.verificationGasLimit, fields.callGasLimit),
    preVerificationGas: fields.preVerificationGas,
    gasFees: pack128(fields.maxPriorityFeePerGas, fields.maxFeePerGas),
    paymasterAndData: '0x',
    signature: '0x',
  }

  const userOpHash = await client.readContract({
    address: entryPoint,
    abi: entryPointAbi,
    functionName: 'getUserOpHash',
    args: [op],
  })

  const ecdsa = await signEcdsaDigest(hexToBytes(hashMessage({ raw: userOpHash })))
  const ml = await signMlDigest(hexToBytes(userOpHash))
  fields.signature = concatHex([ecdsa, toHex(ml)])
  op.signature = fields.signature

  const hash = await sendUserOperation(toWire(account, nonce, callData, fields), entryPoint)
  return { hash: hash as `0x${string}`, op }
}

function toWire(
  sender: Address,
  nonce: bigint,
  callData: Hex,
  fields: WireFields,
): WireUserOperation {
  return {
    sender,
    nonce: toHex(nonce),
    factory: fields.factory,
    factoryData: fields.factoryData,
    callData,
    callGasLimit: toHex(fields.callGasLimit),
    verificationGasLimit: toHex(fields.verificationGasLimit),
    preVerificationGas: toHex(fields.preVerificationGas),
    maxFeePerGas: toHex(fields.maxFeePerGas),
    maxPriorityFeePerGas: toHex(fields.maxPriorityFeePerGas),
    paymaster: null,
    paymasterVerificationGasLimit: null,
    paymasterPostOpGasLimit: null,
    paymasterData: '0x',
    signature: fields.signature,
  }
}

export function receiptStatus(receipt: { success: boolean }): string {
  return receipt.success ? 'Confirmed' : 'Reverted'
}

export { getUserOperationReceipt, waitForReceipt }
