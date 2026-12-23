import { useCallback, useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { ArrowRight, Check, Copy, QrCode, RefreshCw, X } from 'lucide-react'
import { createPublicClient, formatUnits, http, type Address, type Hex } from 'viem'
import { qmsTestnet, RPC_URL } from '../../lib/chain'
import { shortAddr } from '../../lib/format'
import { smartAccountAddress } from '../../lib/wallet/accountAddress'
import { notifyWalletRefresh, WALLET_REFRESH_EVENT } from '../../lib/wallet/refresh'
import {
  executeOwnerSweep,
  MIN_SWEEP_AMOUNT,
  OWNER_GAS_FLOAT,
  quoteOwnerSweep,
  type OwnerSweepQuote,
} from '../../lib/wallet/ownerSweep'
import type { WalletInfo } from '../../lib/wallet/core'
import WalletAccountManager from './WalletAccountManager'

const client = createPublicClient({ chain: qmsTestnet, transport: http(RPC_URL) })

type Props = {
  ecdsaAddress: Address
  mlPublicKeyHex: Hex
  wallets: WalletInfo[]
  activeAccountId?: string
  onCreatedWallet: () => void
}

export default function WalletAccountCard({ ecdsaAddress, mlPublicKeyHex, wallets, activeAccountId, onCreatedWallet }: Props) {
  const [account, setAccount] = useState<Address | null>(null)
  const [balance, setBalance] = useState('—')
  const [ownerBalance, setOwnerBalance] = useState('—')
  const [ownerWei, setOwnerWei] = useState<bigint | null>(null)
  const [sweepQuote, setSweepQuote] = useState<OwnerSweepQuote | null>(null)
  const [sweepState, setSweepState] = useState<'idle' | 'quoting' | 'confirm' | 'sending' | 'done' | 'error'>('idle')
  const [sweepError, setSweepError] = useState('')
  const [qr, setQr] = useState('')
  const [loadError, setLoadError] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copiedOwner, setCopiedOwner] = useState(false)
  const activeWallet = wallets.find((wallet) => wallet.accounts.some((item) => item.id === activeAccountId))
  const activeLabel = activeWallet?.accounts.find((item) => item.id === activeAccountId)?.label

  const refresh = useCallback(async () => {
    setLoadError(false)
    setBalance('—')
    setOwnerBalance('—')
    setOwnerWei(null)
    setAccount(null)
    setQr('')
    void client.getBalance({ address: ecdsaAddress }).then((value) => {
      setOwnerWei(value)
      setOwnerBalance(formatUnits(value, 18).slice(0, 10))
    }).catch(() => {})
    try {
      const stored = wallets
        .flatMap((wallet) => wallet.accounts)
        .find((item) => item.id === activeAccountId)?.smartAccountAddress
      const address = (stored as Address | undefined) ?? await smartAccountAddress(ecdsaAddress, mlPublicKeyHex)
      setAccount(address)
      const [native, dataUrl] = await Promise.all([
        client.getBalance({ address }),
        QRCode.toDataURL(address, { width: 176, margin: 1, color: { dark: '#0a0a0c', light: '#ffffff' } }),
      ])
      setBalance(formatUnits(native, 18).slice(0, 10))
      setQr(dataUrl)
    } catch {
      // RPC temporarily unavailable: say so and offer a retry instead of
      // leaving blank balances with no explanation.
      setLoadError(true)
    }
  }, [ecdsaAddress, mlPublicKeyHex, wallets, activeAccountId])

  useEffect(() => {
    void refresh()
    window.addEventListener(WALLET_REFRESH_EVENT, refresh)
    return () => window.removeEventListener(WALLET_REFRESH_EVENT, refresh)
  }, [refresh])

  async function copy() {
    if (!account) return
    try {
      await navigator.clipboard.writeText(account)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      setCopied(false)
    }
  }

  async function copyOwner() {
    try {
      await navigator.clipboard.writeText(ecdsaAddress)
      setCopiedOwner(true)
      setTimeout(() => setCopiedOwner(false), 1400)
    } catch {
      setCopiedOwner(false)
    }
  }

  const excessWei = ownerWei !== null && ownerWei > OWNER_GAS_FLOAT + MIN_SWEEP_AMOUNT
    ? ownerWei - OWNER_GAS_FLOAT
    : null

  async function openSweep() {
    if (!account) return
    setSweepState('quoting')
    setSweepError('')
    try {
      const quote = await quoteOwnerSweep(client, ecdsaAddress, account)
      if (!quote) {
        setSweepState('error')
        setSweepError('There is not enough excess QMS on the owner address to move after keeping the 0.05 QMS gas float and network fee.')
        return
      }
      setSweepQuote(quote)
      setSweepState('confirm')
    } catch {
      setSweepState('error')
      setSweepError('The transfer could not be quoted from the QMS RPC. Your funds are unaffected. Please try again.')
    }
  }

  async function confirmSweep() {
    if (!sweepQuote) return
    setSweepState('sending')
    setSweepError('')
    try {
      await executeOwnerSweep(client, sweepQuote)
      setSweepState('done')
      notifyWalletRefresh()
      void refresh()
    } catch (error) {
      setSweepState('error')
      setSweepError(error instanceof Error ? error.message : 'The transfer failed. Your QMS stayed on the owner address.')
    }
  }

  function closeSweep() {
    if (sweepState === 'sending' || sweepState === 'quoting') return
    setSweepState('idle')
    setSweepQuote(null)
    setSweepError('')
  }

  return (
    <section className="card wallet-account-card">
      <div className="row wallet-account-head">
        <div>
          <span className="stat-label">Account</span>
          <h2 style={{ margin: '2px 0 0' }}>{activeLabel ?? 'Liber Wallet'}</h2>
          {activeWallet && <span className="muted small">{activeWallet.label}</span>}
        </div>
        <div className="row" style={{ margin: 0, gap: 6 }}>
          <button
            className="btn btn-ghost icon-btn"
            aria-label="Refresh balances"
            title="Refresh balances"
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} />
          </button>
          <details className="wallet-qr-details account-qr">
            <summary aria-label="Show receive QR"><QrCode size={16} /></summary>
            {qr && <img className="wallet-qr" src={qr} alt="Receive QR code" />}
          </details>
        </div>
      </div>

      <div className="wallet-balance-row">
        <div>
          {balance === '—' && !loadError ? (
            <div className="skeleton" style={{ height: 28, width: 120 }} aria-label="Loading balance" />
          ) : (
            <>
              <span className="wallet-balance numbers">{balance}</span>
              <span className="stat-label">QMS</span>
            </>
          )}
        </div>
        <span className="badge badge-info">Hybrid PQ</span>
      </div>

      {loadError && (
        <div className="state-note" role="alert" style={{ marginTop: 10 }}>
          <span>Balances could not be loaded from the QMS RPC. Your funds are unaffected.</span>
          <button className="btn btn-secondary" onClick={() => void refresh()}>Retry</button>
        </div>
      )}

      <div className="two-address">
        <b>One phrase. Two addresses.</b>
        <p>
          Your <b>smart account</b> holds your assets — deposit QMS and tokens there. Your{' '}
          <b>owner address</b> submits transactions and pays gas up front (keep about 0.05 QMS on
          it; the smart account repays the gas). Both come from the same recovery phrase.
        </p>
      </div>

      <div className="kv wallet-account-address">
        <span>Smart account (deposit QMS here)</span>
        <b className="numbers" title={account ?? ''}>{account ? `${account.slice(0, 10)}…${account.slice(-8)}` : 'Deriving…'}</b>
      </div>
      <div className="kv wallet-account-address">
        <span>Owner address (submits tx)</span>
        <span className="row" style={{ margin: 0, gap: 6 }}>
          <b className="numbers" title={ecdsaAddress}>{shortAddr(ecdsaAddress)} · {ownerBalance} QMS</b>
          <button
            className="btn btn-ghost icon-btn"
            aria-label="Copy owner address"
            title="Copy owner address"
            onClick={() => void copyOwner()}
          >
            {copiedOwner ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </span>
      </div>
      {ownerBalance !== '—' && Number(ownerBalance) < 0.05 && (
        <div className="state-note" style={{ marginTop: 10 }}>
          <span>
            Owner gas float is low ({ownerBalance} QMS). Send about 0.05 QMS to the owner address
            so transactions can be submitted.
          </span>
        </div>
      )}
      {excessWei !== null && account && (
        <>
          <div className="state-note" style={{ marginTop: 10 }}>
            <span>
              The owner address holds more than its 0.05 QMS gas float. Move the excess to your
              smart account, where your assets live.
            </span>
          </div>
          <button
            className="btn btn-primary full"
            style={{ marginTop: 10 }}
            disabled={sweepState === 'quoting' || sweepState === 'sending'}
            onClick={() => void openSweep()}
          >
            {sweepState === 'quoting' ? 'Preparing…' : <>Move to smart account <ArrowRight size={14} /></>}
          </button>
        </>
      )}
      {sweepState === 'error' && !sweepQuote && (
        <div className="state-note" role="alert" style={{ marginTop: 10 }}>
          <span>{sweepError}</span>
          <button className="btn btn-secondary" onClick={() => setSweepState('idle')}>Dismiss</button>
        </div>
      )}
      <button className="btn btn-secondary full" onClick={() => void copy()}>
        <Copy size={14} /> {copied ? 'Copied' : 'Copy address'}
      </button>
      <a className="btn btn-ghost full" href="https://faucet.testnet.qms.finance" target="_blank" rel="noreferrer">
        Open testnet faucet
      </a>
      <WalletAccountManager wallets={wallets} activeAccountId={activeAccountId} onCreatedWallet={onCreatedWallet} />
      {(sweepState === 'confirm' || sweepState === 'sending' || sweepState === 'done' || (sweepState === 'error' && sweepQuote)) && sweepQuote && (
        <div className="wallet-modal-backdrop" role="presentation" onClick={closeSweep}>
          <div
            className="wallet-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Move QMS to smart account"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="wallet-modal-head">
              <span className="modal-title">Move to smart account</span>
              <button className="btn btn-ghost icon-btn" aria-label="Close" onClick={closeSweep} disabled={sweepState === 'sending'}>
                <X size={16} />
              </button>
            </div>
            {sweepState === 'done' ? (
              <>
                <p>
                  Moved <b>{formatUnits(sweepQuote.amount, 18).slice(0, 12)} QMS</b> to your smart account.
                  The owner kept its 0.05 QMS gas float.
                </p>
                <button className="btn btn-primary full" onClick={closeSweep}>Done</button>
              </>
            ) : (
              <>
                <p>
                  Move <b>{formatUnits(sweepQuote.amount, 18).slice(0, 12)} QMS</b> from your owner address to
                  your smart account. The owner keeps its 0.05 QMS gas float, and the network fee
                  (at most {formatUnits(sweepQuote.maxGasCost, 18).slice(0, 12)} QMS) is reserved before the
                  amount is calculated.
                </p>
                <div className="kv wallet-account-address">
                  <span>From (owner)</span>
                  <b className="numbers" title={sweepQuote.from}>{shortAddr(sweepQuote.from)}</b>
                </div>
                <div className="kv wallet-account-address">
                  <span>To (smart account)</span>
                  <b className="numbers" title={sweepQuote.to}>{shortAddr(sweepQuote.to)}</b>
                </div>
                {sweepState === 'error' && (
                  <div className="state-note" role="alert" style={{ marginTop: 10 }}>
                    <span>{sweepError}</span>
                  </div>
                )}
                <div className="row" style={{ marginTop: 14, gap: 8 }}>
                  <button className="btn btn-secondary" style={{ flex: 1 }} onClick={closeSweep} disabled={sweepState === 'sending'}>
                    Cancel
                  </button>
                  <button
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => void confirmSweep()}
                    disabled={sweepState === 'sending'}
                  >
                    {sweepState === 'sending' ? 'Moving…' : 'Confirm move'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
