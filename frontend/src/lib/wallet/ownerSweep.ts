import {
  createWalletClient,
  http,
  parseEther,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { qmsTestnet, RPC_URL } from '../chain'
import { relayerAccount } from './core'
import { requestPassword } from './passwordGate'

/** QMS kept on the owner EOA so it can keep submitting UserOperations. */
export const OWNER_GAS_FLOAT = parseEther('0.05')
/** Only offer a sweep when the excess is worth a transaction. */
export const MIN_SWEEP_AMOUNT = parseEther('0.001')

const PRIORITY_FEE = 2_000_000_000n
const GAS_MARGIN_PERCENT = 120n

export type OwnerSweepQuote = {
  from: Address
  to: Address
  ownerBalance: bigint
  amount: bigint
  gasLimit: bigint
  maxFeePerGas: bigint
  maxPriorityFeePerGas: bigint
  /** Worst-case fee reserved for this transfer (gasLimit * maxFeePerGas). */
  maxGasCost: bigint
  /** What stays on the owner in the worst case: float + any unused fee. */
  floatKept: bigint
}

/**
 * Pure amount calculation: sweep everything above the gas float, reserving
 * the worst-case transfer fee first so the owner never drops below the float.
 * Returns null when there is nothing meaningful to move.
 */
export function sweepAmount(
  ownerBalance: bigint,
  gasLimit: bigint,
  maxFeePerGas: bigint,
): bigint | null {
  const amount = ownerBalance - OWNER_GAS_FLOAT - gasLimit * maxFeePerGas
  return amount >= MIN_SWEEP_AMOUNT ? amount : null
}

function withGasMargin(estimate: bigint): bigint {
  return (estimate * GAS_MARGIN_PERCENT + 99n) / 100n
}

/**
 * Quote a sweep from the owner EOA to the user's own smart account.
 * The destination is a contract, so gas is estimated against it — a fixed
 * 21,000 limit (as used by the official QMS faucet) would run out of gas.
 */
export async function quoteOwnerSweep(
  client: PublicClient,
  from: Address,
  to: Address,
): Promise<OwnerSweepQuote | null> {
  const [ownerBalance, block, estimate] = await Promise.all([
    client.getBalance({ address: from }),
    client.getBlock({ blockTag: 'latest' }),
    // Value does not change the receive() cost; estimate with 1 wei.
    client.estimateGas({ account: from, to, value: 1n }),
  ])
  const gasLimit = withGasMargin(estimate)
  const baseFee = block.baseFeePerGas ?? 0n
  const maxFeePerGas = ((baseFee * 2n + PRIORITY_FEE) * GAS_MARGIN_PERCENT) / 100n
  const amount = sweepAmount(ownerBalance, gasLimit, maxFeePerGas)
  if (amount === null) return null
  return {
    from,
    to,
    ownerBalance,
    amount,
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas: PRIORITY_FEE,
    maxGasCost: gasLimit * maxFeePerGas,
    floatKept: OWNER_GAS_FLOAT,
  }
}

/**
 * Execute exactly the quoted sweep. The destination is locked to the quote's
 * smart account and the amount is the confirmed amount; if the owner balance
 * dropped since the quote, abort instead of sweeping below the float.
 */
export async function executeOwnerSweep(
  client: PublicClient,
  quote: OwnerSweepQuote,
): Promise<Hex> {
  if (!(await requestPassword())) {
    throw new Error('Password verification cancelled. Nothing was sent.')
  }
  const owner = relayerAccount() // throws when the wallet is locked
  if (owner.address.toLowerCase() !== quote.from.toLowerCase()) {
    throw new Error('The active account changed. Please review the transfer again.')
  }
  const balance = await client.getBalance({ address: quote.from })
  if (balance < quote.amount + quote.maxGasCost + OWNER_GAS_FLOAT) {
    throw new Error('The owner balance changed since this was quoted. Please review the transfer again.')
  }
  const walletClient = createWalletClient({
    account: owner,
    chain: qmsTestnet,
    transport: http(RPC_URL),
  })
  const hash = await walletClient.sendTransaction({
    to: quote.to,
    value: quote.amount,
    gas: quote.gasLimit,
    maxFeePerGas: quote.maxFeePerGas,
    maxPriorityFeePerGas: quote.maxPriorityFeePerGas,
  })
  const receipt = await client.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') {
    throw new Error('The transfer reverted on-chain. Your QMS stayed on the owner address.')
  }
  return hash
}
