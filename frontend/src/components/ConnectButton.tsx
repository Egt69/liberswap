import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useAccount, useConfig, useConnect, useDisconnect, useSwitchChain } from 'wagmi'
import { Check, ChevronsUpDown, LogOut, Wallet, X } from 'lucide-react'
import { qmsTestnet } from '../lib/chain'
import { chooseLiberAccount, liberAccountLabels } from '../lib/wallet/connector'
import { requestPassword } from '../lib/wallet/passwordGate'
import { humanizeError } from '../lib/useTx'
import { useToast } from '../lib/toast'
import { shortAddr } from '../lib/format'

export default function ConnectButton() {
  const config = useConfig()
  const { address, addresses, isConnected, chainId, connector } = useAccount()
  const { connectors, connect, isPending, error, reset } = useConnect()
  const { disconnect } = useDisconnect()
  const { switchChainAsync, isPending: switching } = useSwitchChain()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [accountPicker, setAccountPicker] = useState<{
    uid: string
    name: string
    accounts: readonly string[]
    isLiber: boolean
  } | null>(null)
  const [connectError, setConnectError] = useState('')
  const [switchError, setSwitchError] = useState('')
  const promptedAccountRef = useRef<string | null>(null)
  const prevConnectedRef = useRef(isConnected)

  useEffect(() => {
    if (isConnected && !prevConnectedRef.current && connector?.name) {
      toast.push(`Connected via ${connector.name}`)
    }
    prevConnectedRef.current = isConnected
  }, [isConnected, connector?.name, toast])

  useEffect(() => {
    if (!accountPicker && !open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setAccountPicker(null)
      setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [accountPicker, open])

  // Liber Wallet can expose several addresses. Ask which one to use instead
  // of silently taking the first one.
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

  const visibleConnectors = connectors.filter((c) => c.id === 'liberWallet')

  async function startConnect(c: (typeof connectors)[number]) {
    reset()
    setConnectError('')
    // Connecting exposes signing authority to this site, so confirm the
    // local password before handing the connector an account.
    if (!(await requestPassword())) {
      setConnectError('Password check cancelled. Nothing was connected.')
      return
    }
    connect({ connector: c })
    setOpen(false)
  }

  if (isConnected && address) {
    return (
      <>
        <div className="wallet-box">
          <span className="account-chip" title={`${address}${connector?.name ? ` · ${connector.name}` : ''}`}>
            <span className="pulse-dot" />
            <span className="muted small">Smart account</span>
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
              onClick={() => {
                setSwitchError('')
                void switchChainAsync({ chainId: qmsTestnet.id }).catch((cause: unknown) => {
                  setSwitchError(cause instanceof Error ? cause.message : 'Could not switch network.')
                })
              }}
            >
              Switch network
            </button>
          )}
          {switchError && <span className="error-text small">{humanizeError(switchError)}</span>}
          <button className="btn btn-ghost btn-disconnect" onClick={() => { disconnect(); reset() }} aria-label="Disconnect">
            <LogOut size={15} />
            <span>Disconnect</span>
          </button>
        </div>
        {accountPicker && createPortal(
          <div className="wallet-modal-backdrop" role="presentation" onClick={() => setAccountPicker(null)}>
            <div className="wallet-modal" role="dialog" aria-label="Choose account" onClick={(e) => e.stopPropagation()}>
              <div className="wallet-modal-head">
                <div>
                  <div className="modal-title">Choose an account</div>
                  <div className="muted small">
                    {accountPicker.name} has {accountPicker.accounts.length} addresses. Choose which one LiberSwap should use.
                  </div>
                </div>
                <button
                  className="btn btn-ghost icon-btn"
                  aria-label="Close account picker"
                  onClick={() => setAccountPicker(null)}
                >
                  <X size={18} />
                </button>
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
      {(error || connectError) && !open && (
        <span className="error-text">{connectError || humanizeError(error)}</span>
      )}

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
                <div className="modal-title">Connect Liber Wallet</div>
                <div className="muted small">Use the smart-account wallet created in this browser</div>
              </div>
              <button className="btn btn-ghost icon-btn" aria-label="Close wallet picker" onClick={() => setOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div>
              {visibleConnectors.map((c) => {
                const rawIcon = (c as any).icon as string | undefined
                return (
                  <button
                    key={c.id}
                    className="wallet-option wallet-option-row"
                    disabled={isPending}
                    onClick={() => void startConnect(c)}
                  >
                    {rawIcon ? (
                      <img
                        src={rawIcon}
                        alt=""
                        width={104}
                        height={38}
                        style={{ objectFit: 'contain' }}
                      />
                    ) : (
                      <span className="wallet-letter wallet-letter-purple">L</span>
                    )}
                    <span className="grow" style={{ textAlign: 'left' }}>
                      <span style={{ display: 'block', fontWeight: 750 }}>{c.name}</span>
                      <span className="muted small" style={{ display: 'block' }}>
                        Experimental hybrid smart account
                      </span>
                    </span>
                    <span className="badge badge-ok"><Check size={12} /> Detected</span>
                  </button>
                )
              })}
            </div>

            <p className="muted small" style={{ textAlign: 'center', margin: '12px 0 0' }}>
              No wallet yet? <Link to="/wallet" onClick={() => setOpen(false)}>Create or unlock one</Link> on the Wallet page.
            </p>
            {(error || connectError) && (
              <div className="error-text" style={{ marginTop: 10 }}>
                {connectError || humanizeError(error)}
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
