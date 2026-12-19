import { useEffect, useRef, useState } from 'react'
import { usePublicClient } from 'wagmi'
import {
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  isAddress,
  parseUnits,
  type Address,
  type Hex,
} from 'viem'
import { ADDR } from '../../lib/addresses'
import { CHAIN_ID, explorerTx } from '../../lib/chain'
import { OFFLINE_MESSAGE } from '../../lib/bundler'
import * as core from '../../lib/wallet/core'
import { getTokens, subscribeTokens, type WalletToken } from '../../lib/wallet/tokens'
import { buildAndSendUserOperation, counterfactualAddress, waitForReceipt } from '../../lib/wallet/userOperation'
import { notifyWalletRefresh } from '../../lib/wallet/refresh'

const HOLD_MS = 1200

export default function WalletTransactions({ ecdsaAddress, mlPublicKeyHex }: { ecdsaAddress: Address; mlPublicKeyHex: Hex }) {
  const client = usePublicClient({ chainId: CHAIN_ID })
  const [account, setAccount] = useState<Address | null>(null)
  const [tokens, setTokens] = useState<WalletToken[]>(getTokens())
  const [tokenId, setTokenId] = useState<string>(getTokens()[0]?.address ?? '')
  const [destination, setDestination] = useState('')
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [holdProgress, setHoldProgress] = useState(0)
  const [txHash, setTxHash] = useState('')
  const [feeEstimate, setFeeEstimate] = useState('—')
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null)
  const holdStart = useRef(0)

  const token = tokens.find((item) => item.address === tokenId) ?? tokens[0]

  useEffect(() => subscribeTokens(() => {
    const next = getTokens()
    setTokens(next)
    if (!next.some((item) => item.address === tokenId)) setTokenId(next[0]?.address ?? '')
  }), [tokenId])

  useEffect(() => {
    if (!client) return
    let alive = true
    const stored = core.getActiveSmartAccountAddress() as Address | undefined
    void Promise.resolve(stored ?? counterfactualAddress(client, ADDR.hybridFactory!, ecdsaAddress, mlPublicKeyHex))
      .then((address) => { if (alive) setAccount(address) })
      .catch(() => {})
    void client.getBlock({ blockTag: 'latest' }).then((block) => {
      if (!alive) return
      const base = block.baseFeePerGas ?? 0n
      const feeWei = 7_600_000n * (base * 2n + 2_000_000_000n)
      if (feeWei < 1_000_000_000_000n) setFeeEstimate('<0.000001 QMS')
      else {
        const raw = formatUnits(feeWei, 18)
        const dot = raw.indexOf('.')
        setFeeEstimate(`${dot >= 0 ? raw.slice(0, dot + 7) : raw} QMS`)
      }
    })
    return () => { alive = false }
  }, [client, ecdsaAddress, mlPublicKeyHex])

  async function submit() {
    if (!client || !account || !ADDR.entryPointV07 || !ADDR.hybridFactory) return
    if (!isAddress(destination)) return setError('Enter a valid QMS Testnet address.')
    setStatus('Building UserOperation and signing hybrid transaction…')
    setError('')
    try {
      const value = parseUnits(amount, token.decimals)
      const data: Hex = token.native
        ? '0x'
        : encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [destination as Address, value] })
      const { hash, userOpHash } = await buildAndSendUserOperation({
        client,
        account,
        factory: ADDR.hybridFactory,
        entryPoint: ADDR.entryPointV07,
        ecdsaOwner: ecdsaAddress,
        mlPublicKey: mlPublicKeyHex,
        target: token.native ? (destination as Address) : token.address,
        value: token.native ? value : 0n,
        data,
      })
      setTxHash(hash)
      setStatus('Sent. Waiting for a block (~12s)…')
      const receipt = await waitForReceipt(hash, userOpHash, (attempt) => {
        if (attempt === 1) setStatus('Waiting for chain confirmation…')
      })
      const tx = receipt.receipt?.transactionHash
      setStatus(receipt.success ? 'Confirmed on QMS Testnet.' : receipt.reason ? `Transaction reverted: ${receipt.reason}` : 'Transaction reverted.')
      if (tx) setTxHash(tx)
      if (receipt.success) notifyWalletRefresh()
      setAmount('')
      setReference('')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Transaction failed.'
      setError(message === OFFLINE_MESSAGE ? OFFLINE_MESSAGE : message)
      setStatus('')
    }
  }

  function clearHoldTimers() {
    if (holdTimer.current) clearTimeout(holdTimer.current)
    if (holdInterval.current) clearInterval(holdInterval.current)
    holdTimer.current = null
    holdInterval.current = null
  }

  function startHold() {
    if (!destination || !amount || !account || !client) return
    clearHoldTimers()
    setError('')
    holdStart.current = Date.now()
    holdInterval.current = setInterval(() => {
      setHoldProgress(Math.min(100, ((Date.now() - holdStart.current) / HOLD_MS) * 100))
    }, 50)
    holdTimer.current = setTimeout(() => {
      clearHoldTimers()
      setHoldProgress(100)
      void submit()
    }, HOLD_MS)
  }

  function cancelHold() {
    clearHoldTimers()
    setHoldProgress(0)
  }

  useEffect(() => () => clearHoldTimers(), [])

  return (
    <section className="card wallet-send-card">
      <div className="row wallet-send-head">
        <h2 style={{ margin: 0 }}>Send</h2>
        <span className="muted small">QMS Testnet</span>
      </div>
      <label className="field-label" htmlFor="send-token">Token</label>
      <select id="send-token" className="input" value={tokenId} onChange={(event) => setTokenId(event.target.value)}>
        {tokens.map((item) => <option key={item.address} value={item.address}>{item.symbol}</option>)}
      </select>
      <label className="field-label" htmlFor="send-destination">To address</label>
      <input
        id="send-destination"
        className="input numbers"
        placeholder="0x…"
        value={destination}
        onChange={(event) => setDestination(event.target.value)}
      />
      <label className="field-label" htmlFor="send-amount">Amount ({token.symbol})</label>
      <input
        id="send-amount"
        className="input numbers"
        inputMode="decimal"
        placeholder="0.0"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
      />
      <label className="field-label" htmlFor="send-reference">Reference (optional)</label>
      <input
        id="send-reference"
        className="input"
        placeholder="Local note only, not stored on-chain"
        value={reference}
        onChange={(event) => setReference(event.target.value)}
      />
      <div className="kv"><span>Estimated fee</span><b className="numbers">{feeEstimate}</b></div>
      <button
        className="btn btn-primary full hold-button"
        onPointerDown={startHold}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
      >
        <span className="hold-fill" style={{ width: `${holdProgress}%` }} />
        {holdProgress > 0 ? `Hold to send (${Math.round(holdProgress)}%)` : 'Hold to send'}
      </button>
      {status && (
        <div>
          <p className="muted small">{status}</p>
          <div className="skeleton" style={{ height: 4, marginTop: 6 }} />
        </div>
      )}
      {txHash && <a className="small" href={explorerTx(txHash)} target="_blank" rel="noreferrer">View on explorer</a>}
      {error && <p className="error-text">{error}</p>}
    </section>
  )
}
