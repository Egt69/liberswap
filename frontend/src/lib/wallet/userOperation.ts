import {
  concatHex,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  hashMessage,
  hexToBytes,
  http,
  parseAbi,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import deploymentsJson from '../../../../deployments/qms-testnet.json'
import { RPC_URL, waitForReceipt } from '../bundler'
import { relayerAccount, signEcdsaDigest, signMlDigest } from './core'
import { requestPassword } from './passwordGate'

const deployment = deploymentsJson as unknown as { chainId: number; rpcUrl: string }
const relayChain = defineChain({
  id: deployment.chainId,
  name: 'QMS Testnet',
  nativeCurrency: { name: 'QMS', symbol: 'QMS', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
})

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

// The owner EOA submits the signed UserOperation as a normal handleOps
// transaction. No bundler process is required; the chain RPC is enough.
const handleOpsAbi = parseAbi([
  'function handleOps((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature)[] ops, address beneficiary)',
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
const PENDING_NONCE_TTL = 5 * 60_000
const pendingNonces = new Map<string, { nonce: bigint; at: number }>()
const userOpHashesByTx = new Map<string, Hex>()

/** The connector only returns the bundle tx hash; recover its UserOp hash. */
export function userOpHashForTx(hash: string): Hex | undefined {
  return userOpHashesByTx.get(hash.toLowerCase())
}

async function readAccountNonce(
  client: PublicClient,
  entryPoint: Address,
  account: Address,
): Promise<bigint> {
  const request = {
    address: entryPoint,
    abi: entryPointAbi,
    functionName: 'getNonce',
    args: [account, 0n],
  } as const
  // A previous UserOperation can still be in the mempool. Read the pending
  // state first so the next operation does not reuse the same EntryPoint nonce.
  try {
    return await client.readContract({ ...request, blockTag: 'pending' })
  } catch {
    return client.readContract({ ...request, blockTag: 'latest' })
  }
}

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
  /** Send this calldata directly as the UserOp call, without account.execute(). */
  rawCallData?: Hex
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

const submissionQueues = new Map<string, Promise<void>>()

/** Serialize submissions per account so two rapid clicks cannot reuse a nonce. */
export function buildAndSendUserOperation(args: SendArgs): Promise<{ hash: string; userOpHash: Hex; op: PackedUserOperation }> {
  const key = args.account.toLowerCase()
  const previous = submissionQueues.get(key) ?? Promise.resolve()
  const run = previous.then(
    () => buildAndSendUserOperationImpl(args),
    () => buildAndSendUserOperationImpl(args),
  )
  submissionQueues.set(key, run.then(() => {}, () => {}))
  return run
}

async function buildAndSendUserOperationImpl(args: SendArgs): Promise<{ hash: string; userOpHash: Hex; op: PackedUserOperation }> {
  // Every signing path goes through here. Require the local password before
  // touching chain state or building a signature.
  if (!(await requestPassword())) throw new Error('Password verification cancelled. Transaction not sent.')
  const { client, account, entryPoint } = args
  const nonceKey = account.toLowerCase()
  const chainNonce = await readAccountNonce(client, entryPoint, account)
  const pending = pendingNonces.get(nonceKey)
  const localNonce = pending && Date.now() - pending.at < PENDING_NONCE_TTL ? pending.nonce : undefined
  // Pending-tag reads already see mempool state; the queue below prevents
  // concurrent sends from reusing a nonce. Do not force a cached value here,
  // otherwise a dropped transaction would block this account for minutes.
  void localNonce
  const nonce = chainNonce
  const deployed = await accountDeployed(client, account)
  const factoryData: Hex = deployed
    ? '0x'
    : encodeFunctionData({
        abi: factoryAbi,
        functionName: 'createAccount',
        args: [args.ecdsaOwner, args.mlPublicKey],
      })
  const initCode: Hex = deployed ? '0x' : concatHex([args.factory, factoryData])

  // Rotation methods require msg.sender == EntryPoint, so they must be the
  // UserOp's callData itself, not wrapped inside account.execute().
  const callData = args.rawCallData ?? (args.calls?.length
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
      }))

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
  if (args.rawCallData) {
    // Direct calls (key rotation) are not wrapped in account.execute(), so
    // estimate them as EntryPoint calling the account with this calldata.
    const direct = await client.estimateGas({
      account: entryPoint,
      to: account,
      value: 0n,
      data: args.rawCallData,
    } as any).catch(() => null)
    callGasLimit = direct !== null ? scaled(direct) : FALLBACK_BATCH_CALL_GAS
  } else {
    const inner = await estimateInnerCallGas(client, account, calls)
    if (inner !== null) {
      callGasLimit = scaled(inner) + batchOverhead
    } else {
      // Approve + swap is estimated with each call separately, so the swap
      // call fails while its approval is still pending. Use a safe batch limit.
      callGasLimit = args.calls?.length ? FALLBACK_BATCH_CALL_GAS : FALLBACK_CALL_GAS
    }
  }
  if (callGasLimit < MIN_CALL_GAS) callGasLimit = MIN_CALL_GAS
  if (callGasLimit > maxCallGas) callGasLimit = maxCallGas

  const preVerificationGas = PRE_VERIFICATION_GAS
  const maxPriorityFeePerGas = PRIORITY_FEE

  const op: PackedUserOperation = {
    sender: account,
    nonce,
    initCode,
    callData,
    accountGasLimits: pack128(verificationGasLimit, callGasLimit),
    preVerificationGas,
    gasFees: pack128(maxPriorityFeePerGas, maxFeePerGas),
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
  op.signature = concatHex([ecdsa, toHex(ml)])

  // Submit directly through the chain RPC. The owner EOA pays the transaction
  // fee up front and is repaid by EntryPoint from the smart account prefund.
  const relayer = relayerAccount()
  const walletClient = createWalletClient({
    account: relayer,
    chain: relayChain,
    transport: http(RPC_URL),
  })
  const hash = await walletClient.writeContract({
    address: entryPoint,
    abi: handleOpsAbi,
    functionName: 'handleOps',
    args: [[op], relayer.address],
    gas: (() => {
      const wanted = verificationGasLimit + callGasLimit + preVerificationGas + 100_000n
      const ceiling = block.gasLimit > 100_000n ? block.gasLimit - 100_000n : wanted
      return wanted > ceiling ? ceiling : wanted
    })(),
    maxFeePerGas,
    maxPriorityFeePerGas,
  })
  pendingNonces.set(nonceKey, { nonce: nonce + 1n, at: Date.now() })
  userOpHashesByTx.set(hash.toLowerCase(), userOpHash)
  return { hash: hash as `0x${string}`, userOpHash, op }
}

export function receiptStatus(receipt: { success: boolean }): string {
  return receipt.success ? 'Confirmed' : 'Reverted'
}

export { waitForReceipt }
