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
import { estimateUserOperationGas, getUserOperationReceipt, sendUserOperation, waitForReceipt } from '../bundler'
import { signEcdsaDigest, signMlDigest } from './core'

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

export async function buildAndSendUserOperation(args: SendArgs): Promise<{ hash: string; op: PackedUserOperation }> {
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

  const seedFields: WireFields = {
    factory,
    factoryData,
    callGasLimit: 1n,
    verificationGasLimit: 1n,
    preVerificationGas: 1n,
    maxFeePerGas,
    maxPriorityFeePerGas: PRIORITY_FEE,
    signature: '0x',
  }

  const estimate = await estimateUserOperationGas(
    toWire(account, nonce, callData, seedFields),
    entryPoint,
  )
  const fields: WireFields = {
    ...seedFields,
    // The estimate runs with an empty signature, so it never executes the
    // ML-DSA verifier. Reserve its measured full-path cost explicitly.
    verificationGasLimit: (() => {
      const estimated = scaled(BigInt(estimate.verificationGasLimit ?? 1))
      return estimated > 12_000_000n ? estimated : 12_000_000n
    })(),
    callGasLimit: scaled(BigInt(estimate.callGasLimit ?? 1)),
    preVerificationGas: scaled(BigInt(estimate.preVerificationGas ?? 1)),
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
