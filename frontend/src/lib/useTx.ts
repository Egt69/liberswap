import { useCallback, useEffect, useState } from 'react'
import { encodeFunctionData, type Abi, type Address } from 'viem'
import { useAccount, usePublicClient, useWalletClient } from 'wagmi'
import { qmsTestnet } from './chain'
import { activityLabel, recordActivity } from './activity'
import { notifyWalletRefresh } from './wallet/refresh'
import { userOpHashForTx } from './wallet/userOperation'
import { OFFLINE_MESSAGE, waitForReceipt } from './bundler'

export type TxStatus = 'idle' | 'preparing' | 'signing' | 'pending' | 'success' | 'error'

export interface TxState {
  status: TxStatus
  message: string
  hash?: string
}

export interface ContractCall {
  address: Address
  abi: Abi
  functionName: string
  args?: readonly unknown[]
  value?: bigint
}

function collectMessages(e: unknown): string {
  const parts: string[] = []
  let cur: unknown = e
  for (let i = 0; i < 6 && cur; i++) {
    if (typeof cur === 'string') {
      parts.push(cur)
      break
    }
    if (typeof cur === 'object') {
      const o = cur as Record<string, unknown>
      for (const k of ['shortMessage', 'details', 'message', 'reason', 'name']) {
        const v = o[k]
        if (typeof v === 'string' && v.length > 0) parts.push(v)
      }
      cur = o.cause ?? o.error ?? null
    } else {
      break
    }
  }
  return parts.join(' | ')
}

export function humanizeError(e: unknown): string {
  const raw = collectMessages(e)
  const s = raw.toLowerCase()
  if (raw.includes(OFFLINE_MESSAGE)) return OFFLINE_MESSAGE
  if (s.includes('password verification cancelled'))
    return 'Password check cancelled. Nothing was sent.'
  if (s.includes('incorrect password') || s.includes('could not verify the password'))
    return 'Incorrect password. Unlock Liber Wallet and try again.'
  if (s.includes('account is undefined or null'))
    return 'Wallet returned no account. Unlock your wallet, select an account, then try connecting again.'
  if (s.includes('liber wallet is locked') || s.includes('wallet is locked') || s.includes('unlock liber wallet'))
    return 'Liber Wallet is locked. Unlock it on the Wallet page, then try again.'
  if (s.includes('not been authorized') || s.includes('unauthorized') || s.includes('from address'))
    return 'This address is not active in your wallet. Switch to the chosen account in your wallet, or reconnect and pick another address.'
  if (s.includes("aa21 didn't pay prefund") || s.includes('account: prefund failed'))
    return 'This smart account has no QMS to pay EntryPoint gas. Send about 0.05 QMS to the Receive address shown on the Wallet page (the smart account), then try again.'
  if (s.includes('aa13') || s.includes('aa14') || s.includes('aa15'))
    return 'Smart account deployment failed. Make sure the wallet has QMS for gas, then try again.'
  if (s.includes('connector not found') || s.includes('providernotfounderror') || s.includes('provider not found'))
    return 'Liber Wallet is not ready. Refresh the page, unlock it on the Wallet page, then connect again.'
  if (s.includes('failed to connect')) return 'Failed to connect Liber Wallet. Unlock it on the Wallet page, then try again.'
  if (s.includes('invalid account nonce') || s.includes('aa25 invalid account nonce'))
    return 'Another transaction from this wallet is still pending. Wait for it to confirm, then try again.'
  if (s.includes('invalid userop signature'))
    return 'The hybrid signature was rejected. Unlock Liber Wallet again and retry.'
  if (s.includes('gas limits exceed the max gas per userop'))
    return 'This transaction needs more gas than allowed. Try a smaller amount or a simpler call.'
  // Do not match ABI parameter names here. Viem includes the full function
  // signature (which contains `preVerificationGas`) in wrapped errors, so a
  // broad match would hide the real failure with a misleading bundler message.
  if (s.includes('insufficient allowance') || s.includes('transfer amount exceeds allowance'))
    return 'Allowance is too low. Click Approve first, then try again.'
  if (s.includes('user rejected') || s.includes('rejected the request') || s.includes('user denied transaction'))
    return 'Transaction rejected in wallet.'
  if (s.includes('insufficient funds') || s.includes('exceeds balance for gas'))
    return 'The wallet owner address needs a little QMS to submit the transaction. It is repaid by the smart account.'
  if (s.includes('transfer amount exceeds balance') || s.includes('insufficient balance'))
    return 'Not enough token balance for this amount.'
  if (s.includes('insufficient_output_amount') || s.includes('insufficient output amount'))
    return 'Swap output is below your minimum. Price moved. Raise slippage slightly or use a smaller amount.'
  if (s.includes('insufficient input amount')) return 'Swap input is too small for this pool.'
  // Viem wraps contract errors with the full function signature, which
  // contains a `deadline` parameter name. Matching that word would mask the
  // real failure (for example an offline bundler) as a deadline problem.
  if (s.includes('uniswapv2router: expired') || s.includes('aa22 expired') || s.includes('deadline exceeded'))
    return 'Transaction deadline passed. Please submit again.'
  if (s.includes('uniswapv2: k'))
    return 'Swap rejected by the pool curve (K). Price moved. Try again with higher slippage.'
  if (s.includes('nothing to claim'))
    return 'Nothing to claim. This wallet has no faucet token ready yet. Wait for the 6-hour cooldown.'
  if (s.includes('cooldown active')) return 'This faucet token was claimed recently. Try again after the 6-hour cooldown.'
  if (s.includes('already claimed')) return 'This token has already been claimed in this cooldown window.'
  if (s.includes('vault: exceeds max debt'))
    return 'Mint exceeds the maximum debt allowed by your collateral. Deposit more collateral or mint less.'
  if (s.includes('vault: below minimum collateral ratio'))
    return 'This withdrawal would drop your vault below the minimum collateral ratio. Repay debt or withdraw less.'
  if (s.includes('vault: stale price') || s.includes('vault: invalid price'))
    return 'The price oracle is stale or unavailable right now. Try again once prices are refreshed.'
  if (s.includes('vault: not liquidatable'))
    return 'This vault is not liquidatable at the current prices.'
  if (s.includes('vault: repay too small'))
    return 'Repay at least 1% of the debt, or repay the full debt.'
  if (s.includes('vault: insufficient'))
    return 'The vault does not hold enough of that collateral for this action.'
  if (s.includes('vault: no debt')) return 'This vault has no outstanding debt.'
  if (s.includes('launchfactory: empty name') || s.includes('launchfactory: empty symbol'))
    return 'Token name and symbol are required.'
  if (s.includes('launchfactory: zero supply') || s.includes('launchfactory: zero quote liquidity'))
    return 'Total supply and liquidity amounts must be greater than zero.'
  if (s.includes('launchfactory: bad token minimum') || s.includes('launchfactory: bad quote minimum'))
    return 'Slippage is too high for this launch. Lower slippage and try again.'
  if (s.includes('nonce too low') || s.includes('nonce has already been used'))
    return 'This transaction nonce was already used. Refresh the page and try again.'
  if (s.includes('already known') || s.includes('transaction already exists'))
    return 'This transaction is already pending in your wallet. Wait for it to confirm.'
  if (
    s.includes('safeerc20') ||
    s.includes('transfer_from_failed') ||
    s.includes('transferfrom failed') ||
    s.includes('stf')
  )
    return 'Token transfer failed. Check your balance and allowance, then try again.'
  if (s.includes('chain') && s.includes('not supported'))
    return `Wrong network. Switch your wallet to ${qmsTestnet.name} (chain ID ${qmsTestnet.id}).`
  const detail = raw.match(/Details:\s*(.+?)(?:\s+Version:|\s+Docs:|$)/i)?.[1]
  const clean = (detail ?? raw).replace(/\s+/g, ' ').trim()
  if (clean.length > 0) return clean.slice(0, 500)
  return 'Transaction failed. Please try again.'
}

export function useTx() {
  const publicClient = usePublicClient()
  const walletResult = useWalletClient() as unknown as Record<string, unknown>
  const walletClient = ((walletResult.data ?? walletResult.walletClient) as any) || null
  const { address, connector } = useAccount()
  const [state, setState] = useState<TxState>({ status: 'idle', message: '' })

  const reset = useCallback(() => setState({ status: 'idle', message: '' }), [])

  useEffect(() => {
    if (state.status !== 'success' && state.status !== 'error') return
    const timer = setTimeout(() => setState({ status: 'idle', message: '' }), 8000)
    return () => clearTimeout(timer)
  }, [state.status, state.message, state.hash])

  const run = useCallback(
    async (call: ContractCall, onSuccess?: () => void, successMessage = 'Success.'): Promise<boolean> => {
      if (!address) {
        setState({ status: 'error', message: 'Connect your wallet first.' })
        return false
      }
      if (!publicClient || !walletClient) {
        setState({ status: 'error', message: 'Wallet connection is not ready. Please try again.' })
        return false
      }
      // Liber Wallet submits ERC-4337 UserOperations, not plain transactions.
      // The connector builds and signs the operation itself, so chain-level gas
      // estimation is unnecessary and its hash must be tracked on the bundler.
      const isLiber = connector?.id === 'liberWallet'
      try {
        setState({ status: 'preparing', message: 'Preparing gas and checking the transaction...' })
        let gas: bigint | undefined
        let maxFeePerGas: bigint | undefined
        let maxPriorityFeePerGas: bigint | undefined
        if (!isLiber) {
          const data = encodeFunctionData(call as any)
          const estimated = await publicClient.estimateGas({
            account: address,
            to: call.address,
            data,
            value: call.value,
          } as any)
          gas = (estimated * 120n) / 100n
          if (gas < 21000n) gas = 21000n
          const block = await publicClient.getBlock({ blockTag: 'latest' }).catch(() => null)
          let priority = 100000000n
          try {
            const est = await (publicClient as any).estimateMaxPriorityFeePerGas()
            if (typeof est === 'bigint' && est > 0n) priority = est
          } catch {
            // Fall back to 0.1 gwei priority fee.
          }
          const baseFee = (block as any)?.baseFeePerGas ?? 0n
          maxPriorityFeePerGas = priority
          maxFeePerGas = baseFee * 2n + priority
          if (maxFeePerGas < maxPriorityFeePerGas) maxFeePerGas = maxPriorityFeePerGas
        }

        setState({ status: 'signing', message: 'Waiting for wallet signature...' })
        const hash: string = await walletClient.writeContract({
          chain: qmsTestnet,
          account: address,
          address: call.address,
          abi: call.abi,
          functionName: call.functionName,
          args: call.args ?? [],
          value: call.value,
          gas,
          maxFeePerGas,
          maxPriorityFeePerGas,
        } as any)

        setState({
          status: 'pending',
          message: isLiber
            ? 'UserOperation sent. Waiting for the bundler to include it...'
            : 'Transaction sent. Waiting for chain confirmation...',
          hash,
        })
        let confirmedHash = hash
        try {
          if (isLiber) {
            const receipt = await waitForReceipt(hash, userOpHashForTx(hash))
            // Explorer links need the bundle transaction hash, not the op hash.
            confirmedHash = receipt.receipt?.transactionHash ?? hash
            if (!receipt.success) {
              setState({ status: 'error', message: 'Transaction reverted on-chain.', hash: confirmedHash })
              return false
            }
          } else {
            const receipt = await publicClient.waitForTransactionReceipt({ hash: hash as any })
            if (receipt.status !== 'success') {
              setState({ status: 'error', message: 'Transaction reverted on-chain.', hash })
              return false
            }
          }
        } catch (waitErr) {
          setState({
            status: 'error',
            message: `Transaction ${hash} was sent, but the receipt has not appeared yet. Check the hash on QMSScan before resending. Detail: ${humanizeError(waitErr)}`,
            hash,
          })
          return false
        }
        setState({ status: 'success', message: successMessage, hash: confirmedHash })
        recordActivity(address, {
          hash: confirmedHash,
          label: activityLabel(call.functionName),
          incoming: false,
          time: Math.floor(Date.now() / 1000),
        })
        notifyWalletRefresh()
        onSuccess?.()
        return true
      } catch (e) {
        setState({ status: 'error', message: humanizeError(e) })
        return false
      }
    },
    [address, connector, publicClient, walletClient],
  )

  return { state, run, reset }
}
