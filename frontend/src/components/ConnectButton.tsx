import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAccount, useConfig, useConnect, useDisconnect, useSwitchChain } from 'wagmi'
import { Check, ChevronsUpDown, LogOut, Wallet, X } from 'lucide-react'
import { qmsTestnet } from '../lib/chain'
import { chooseLiberAccount, liberAccountLabels } from '../lib/wallet/connector'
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
  if (id === 'liberWallet') return { letter: 'L', className: 'wallet-letter-purple', sub: 'Experimental hybrid smart account' }
  if (id === 'metaMask') return { letter: 'M', className: 'wallet-letter-amber', sub: 'Browser extension & mobile' }
  if (id === 'rabby') return { letter: 'R', className: 'wallet-letter-purple', sub: 'Multi-chain security extension' }
  if (id === 'okxWallet') return { letter: 'O', className: 'wallet-letter-slate', sub: 'Multi-chain wallet extension' }
  return { letter: 'W', className: 'wallet-letter-purple', sub: 'Any installed browser wallet' }
}

export default function ConnectButton() {
  const config = useConfig()
  const { address, addresses, isConnected, chainId, connector } = useAccount()
  const { connectors, connect, isPending, error, reset } = useConnect()
  const { disconnect } = useDisconnect()
  const { switchChain, isPending: switching } = useSwitchChain()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [accountPicker, setAccountPicker] = useState<{
    uid: string
    name: string
    accounts: readonly string[]
    isLiber: boolean
  } | null>(null)
  const promptedAccountRef = useRef<string | null>(null)
  const prevConnectedRef = useRef(isConnected)

  useEffect(() => {
    if (isConnected && !prevConnectedRef.current && connector?.name) {
      toast.push(`Connected via ${connector.name}`)
    }
    prevConnectedRef.current = isConnected
  }, [isConnected, connector?.name, toast])

  // Wallets such as Rabby can authorize several addresses at once. Ask which
  // address to use instead of silently taking the first one.
  useEffect(() => {
    if (!isConnected || !connector || !addresses || addresses.length <= 1) {
      if (!isConnected) {
        promptedAccountRef.current = null
        setAccountPicker(null)
      }
      return
    }
    const uid = (connector as unknown as { uid?: string }).uid
    if (!uid) return
    const key = `${uid}:${[...addresses].map((item) => item.toLowerCase()).sort().join(',')}`
    if (promptedAccountRef.current === key) return
    promptedAccountRef.current = key
    setAccountPicker({
      uid,
      name: connector.name ?? 'Wallet',
      accounts: [...addresses],
      isLiber: connector.id === 'liberWallet',
    })
  }, [addresses, connector, isConnected])

  function setFirstAccount(uid: string, account: string) {
    config.setState((state: any) => {
      const connection = state.connections.get(uid)
      if (!connection) return state
      const rest = (connection.accounts as readonly string[]).filter(
        (item) => item.toLowerCase() !== account.toLowerCase(),
      )
      if (connection.accounts[0]?.toLowerCase() === account.toLowerCase()) return state
      const connections = new Map(state.connections)
      connections.set(uid, { ...connection, accounts: [account, ...rest] })
      return { ...state, connections }
    })
  }

  async function selectAccount(account: string) {
    if (!accountPicker) return
    const { uid } = accountPicker
    if (accountPicker.isLiber) {
      try {
        await chooseLiberAccount(account)
      } catch (cause) {
        toast.push(cause instanceof Error ? cause.message : 'Could not select that address.')
        return
      }
    }
    setFirstAccount(uid, account)
    setAccountPicker(null)
  }

  const installed = useMemo(() => detectInstalled(), [open])

  const visibleConnectors = useMemo(
    () => connectors.filter((c) => c.id === 'liberWallet'),
    [connectors],
  )

  function isConnectorDetected(id: string): boolean {
    if (id === 'liberWallet') return true
    if (id === 'injected') return Boolean(installed.injected)
    return Boolean(installed[id])
  }

  if (isConnected && address) {
    return (
      <>
        <div className="wallet-box">
          <span className="account-chip" title={`${address}${connector?.name ? ` · ${connector.name}` : ''}`}>
            <span className="pulse-dot" />
            <span className="wallet-addr">{shortAddr(address)}</span>
          </span>
          {addresses && addresses.length > 1 && (
            <button
              className="btn btn-ghost icon-btn"
              aria-label="Change address"
              title="Change address"
              onClick={() => setAccountPicker({
                uid: (connector as unknown as { uid?: string }).uid ?? 'liberWallet',
                name: connector?.name ?? 'Wallet',
                accounts: [...addresses],
                isLiber: connector?.id === 'liberWallet',
              })}
            >
              <ChevronsUpDown size={14} />
            </button>
          )}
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
        {accountPicker && createPortal(
          <div className="wallet-modal-backdrop" role="presentation">
            <div className="wallet-modal" role="dialog" aria-label="Choose account">
              <div className="wallet-modal-head">
                <div>
                  <div className="modal-title">Choose an account</div>
                  <div className="muted small">
                    {accountPicker.name} has {accountPicker.accounts.length} addresses. Choose which one LiberSwap should use.
                  </div>
                </div>
              </div>
              {accountPicker.accounts.map((item, index) => {
                const label = accountPicker.isLiber ? liberAccountLabels()[item.toLowerCase()] : undefined
                return (
                  <button key={item} className="wallet-option-row" onClick={() => void selectAccount(item)}>
                    <span className="wallet-letter wallet-letter-purple">{index + 1}</span>
                    <span className="grow" style={{ minWidth: 0, textAlign: 'left' }}>
                      <span style={{ display: 'block', fontWeight: 750 }}>
                        {label ? `${label} · ${shortAddr(item)}` : shortAddr(item)}
                      </span>
                      <span className="muted small numbers" style={{ display: 'block', overflowWrap: 'anywhere' }}>
                        {item}
                      </span>
                    </span>
                  </button>
                )
              })}
              <button
                className="btn btn-ghost full"
                onClick={() => {
                  setAccountPicker(null)
                  disconnect()
                  reset()
                }}
              >
                Disconnect
              </button>
            </div>
          </div>,
          document.body,
        )}
      </>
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
                const wideIcon = c.id === 'liberWallet'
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
                      <img
                        src={rawIcon}
                        alt=""
                        width={wideIcon ? 104 : 38}
                        height={38}
                        style={{ objectFit: 'contain', borderRadius: wideIcon ? 0 : 12 }}
                      />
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
              Only Liber Wallet is shown while this test build is active.
            </p>
            {error && <div className="error-text" style={{ marginTop: 10 }}>{humanizeError(error)}</div>}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
