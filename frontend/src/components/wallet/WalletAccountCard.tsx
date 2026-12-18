import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Check, Copy, QrCode } from 'lucide-react'
import { createPublicClient, formatUnits, http, type Address, type Hex } from 'viem'
import { qmsTestnet, RPC_URL } from '../../lib/chain'
import { shortAddr } from '../../lib/format'
import { smartAccountAddress } from '../../lib/wallet/accountAddress'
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
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [copiedOwner, setCopiedOwner] = useState(false)
  const activeWallet = wallets.find((wallet) => wallet.accounts.some((item) => item.id === activeAccountId))
  const activeLabel = activeWallet?.accounts.find((item) => item.id === activeAccountId)?.label

  useEffect(() => {
    let alive = true
    setAccount(null)
    setBalance('—')
    setQr('')
    void client.getBalance({ address: ecdsaAddress }).then((value) => {
      if (alive) setOwnerBalance(formatUnits(value, 18).slice(0, 10))
    }).catch(() => {})
    void smartAccountAddress(ecdsaAddress, mlPublicKeyHex)
      .then(async (address) => {
        if (!alive) return
        setAccount(address)
        const [native, dataUrl] = await Promise.all([
          client.getBalance({ address }),
          QRCode.toDataURL(address, { width: 176, margin: 1, color: { dark: '#0a0a0c', light: '#ffffff' } }),
        ])
        if (!alive) return
        setBalance(formatUnits(native, 18).slice(0, 10))
        setQr(dataUrl)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [ecdsaAddress, mlPublicKeyHex])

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

  return (
    <section className="card wallet-account-card">
      <div className="row wallet-account-head">
        <div>
          <span className="stat-label">Account</span>
          <h2 style={{ margin: '2px 0 0' }}>{activeLabel ?? 'Liber Wallet'}</h2>
          {activeWallet && <span className="muted small">{activeWallet.label}</span>}
        </div>
        <details className="wallet-qr-details account-qr">
          <summary aria-label="Show receive QR"><QrCode size={16} /></summary>
          {qr && <img className="wallet-qr" src={qr} alt="Receive QR code" />}
        </details>
      </div>

      <div className="wallet-balance-row">
        <div>
          <span className="wallet-balance numbers">{balance}</span>
          <span className="stat-label">QMS</span>
        </div>
        <span className="badge badge-info">Hybrid PQ</span>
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
      <button className="btn btn-secondary full" onClick={() => void copy()}>
        <Copy size={14} /> {copied ? 'Copied' : 'Copy address'}
      </button>
      <a className="btn btn-ghost full" href="https://faucet.testnet.qms.finance" target="_blank" rel="noreferrer">
        Open testnet faucet
      </a>
      <WalletAccountManager wallets={wallets} activeAccountId={activeAccountId} onCreatedWallet={onCreatedWallet} />
    </section>
  )
}
