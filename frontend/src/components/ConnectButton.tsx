import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi'
import { Check, LogOut, Wallet, X } from 'lucide-react'
import { qmsTestnet } from '../lib/chain'
import { humanizeError } from '../lib/useTx'
import { useToast } from '../lib/toast'
import { shortAddr } from '../lib/format'

function detectInstalled(): Record<string, boolean> {
  if (typeof window === 'undefined') return {}
  const w = window as any
  const eth = w.ethereum
  const candidates: any[] = [
    eth,
    ...(Array.isArray(eth?.providers) ? eth.providers : []),
    w.rabby?.ethereum,
    w.okxwallet?.ethereum,
  ].filter(Boolean)
  const isOkx = candidates.some((p) => p?.isOKXWallet || p?.isOkxWallet)
  const isRabby = candidates.some((p) => p?.isRabby)
  const isMetaMask = candidates.some(
    (p) =>
      p?.isMetaMask && !p?.isRabby && !p?.isOKXWallet && !p?.isOkxWallet && !p?.isBraveWallet,
  )
  return {
    metaMask: isMetaMask,
    rabby: isRabby,
    okxWallet: isOkx,
    injected: candidates.length > 0,
  }
}

function walletBadge(id: string): { letter: string; className: string; sub: string } {
  if (id === 'metaMask') return { letter: 'M', className: 'wallet-letter-amber', sub: 'Browser extension & mobile' }
  if (id === 'rabby') return { letter: 'R', className: 'wallet-letter-purple', sub: 'Multi-chain security extension' }
  if (id === 'okxWallet') return { letter: 'O', className: 'wallet-letter-slate', sub: 'Multi-chain wallet extension' }
  return { letter: 'W', className: 'wallet-letter-purple', sub: 'Any installed browser wallet' }
}

const WALLET_IDS = ['metaMask', 'rabby', 'okxWallet', 'injected'] as const

export default function ConnectButton() {
  const { address, isConnected, chainId, connector } = useAccount()
  const { connectors, connect, isPending, error, reset } = useConnect()
  const { disconnect } = useDisconnect()
  const { switchChain, isPending: switching } = useSwitchChain()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const prevConnectedRef = useRef(isConnected)

  useEffect(() => {
    if (isConnected && !prevConnectedRef.current && connector?.name) {
      toast.push(`Connected via ${connector.name}`)
    }
    prevConnectedRef.current = isConnected
  }, [isConnected, connector?.name, toast])

  const installed = useMemo(() => detectInstalled(), [open])

  const visibleConnectors = useMemo(() => {
    const specificDetected = installed.metaMask || installed.rabby || installed.okxWallet
    return connectors
      .filter((c) => (WALLET_IDS as readonly string[]).includes(c.id))
      .filter((c) => !(c.id === 'injected' && specificDetected))
      .sort(
        (a, b) =>
          WALLET_IDS.indexOf(a.id as (typeof WALLET_IDS)[number]) -
          WALLET_IDS.indexOf(b.id as (typeof WALLET_IDS)[number]),
      )
  }, [connectors, installed])

  function isConnectorDetected(id: string): boolean {
    if (id === 'injected') return Boolean(installed.injected)
    return Boolean(installed[id])
  }

  if (isConnected && address) {
    return (
      <div className="wallet-box">
        <span className="account-chip" title={`${address}${connector?.name ? ` · ${connector.name}` : ''}`}>
          <span className="pulse-dot" />
          <span className="wallet-addr">{shortAddr(address)}</span>
        </span>
        {chainId !== qmsTestnet.id && (
          <button
            className="btn btn-warn"
            disabled={switching}
            onClick={() => switchChain({ chainId: qmsTestnet.id })}
          >
            Switch network
          </button>
        )}
        <button className="btn btn-ghost btn-disconnect" onClick={() => { disconnect(); reset() }} aria-label="Disconnect">
          <LogOut size={15} />
          <span>Disconnect</span>
        </button>
      </div>
    )
  }

  return (
    <div className="wallet-box">
      <button
        className="btn btn-primary"
        disabled={isPending}
        onClick={() => {
          if (!open) reset()
          setOpen((v) => !v)
        }}
      >
        <Wallet size={16} /> {isPending ? 'Connecting...' : 'Connect Wallet'}
      </button>
      {error && !open && <span className="error-text">{humanizeError(error)}</span>}

      {open && createPortal(
        <div className="wallet-modal-backdrop" onClick={() => setOpen(false)} role="presentation">
          <div
            className="wallet-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Choose wallet"
          >
            <div className="wallet-modal-head">
              <div>
                <div className="modal-title">Connect a wallet</div>
                <div className="muted small">Choose a wallet to use LiberSwap</div>
              </div>
              <button className="btn btn-ghost icon-btn" aria-label="Close wallet picker" onClick={() => setOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div>
              {visibleConnectors.map((c) => {
                const detected = isConnectorDetected(c.id)
                const meta = walletBadge(c.id)
                const rawIcon = (c as any).icon as string | undefined
                return (
                  <button
                    key={c.id}
                    className="wallet-option wallet-option-row"
                    disabled={!detected || isPending}
                    onClick={() => {
                      connect({ connector: c })
                      setOpen(false)
                    }}
                  >
                    {rawIcon ? (
                      <img src={rawIcon} alt="" width={38} height={38} style={{ borderRadius: 12 }} />
                    ) : (
                      <span className={`wallet-letter ${meta.className}`}>{meta.letter}</span>
                    )}
                    <span className="grow" style={{ textAlign: 'left' }}>
                      <span style={{ display: 'block', fontWeight: 750 }}>
                        {c.id === 'injected' ? 'Browser wallet' : c.name}
                      </span>
                      <span className="muted small" style={{ display: 'block' }}>{meta.sub}</span>
                    </span>
                    {detected ? (
                      <span className="badge badge-ok"><Check size={12} /> Detected</span>
                    ) : (
                      <span className="badge">Not detected</span>
                    )}
                  </button>
                )
              })}
            </div>

            <p className="muted small" style={{ textAlign: 'center', margin: '12px 0 0' }}>
              Rabby, OKX Wallet, and MetaMask are supported. Install a wallet extension, then refresh this page.
            </p>
            {error && <div className="error-text" style={{ marginTop: 10 }}>{humanizeError(error)}</div>}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
