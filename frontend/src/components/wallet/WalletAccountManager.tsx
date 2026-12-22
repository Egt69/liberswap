import { useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, Check, Copy, Download, Plus, Upload } from 'lucide-react'
import * as core from '../../lib/wallet/core'
import { smartAccountAddress } from '../../lib/wallet/accountAddress'
import type { Address } from 'viem'

type Props = {
  wallets: core.WalletInfo[]
  activeAccountId?: string
  /** Called after a new wallet is created so its recovery phrase can be shown once. */
  onCreatedWallet: () => void
}

function short(address: string): string {
  return address ? `${address.slice(0, 8)}…${address.slice(-6)}` : 'Resolving…'
}

export default function WalletAccountManager({ wallets, activeAccountId, onCreatedWallet }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [panel, setPanel] = useState<'none' | 'wallet' | 'import'>('none')
  const [open, setOpen] = useState(false)
  const [walletName, setWalletName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [importName, setImportName] = useState('')
  const [switchingWallet, setSwitchingWallet] = useState<string | null>(null)
  const [switchPassword, setSwitchPassword] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [addresses, setAddresses] = useState<Record<string, Address>>({})
  const importPhraseRef = useRef<HTMLTextAreaElement>(null)

  // Public receive addresses are smart accounts, not the ECDSA owner keys.
  // Resolve them once per key pair and reuse the connector's cache.
  useEffect(() => {
    let alive = true
    for (const account of wallets.flatMap((wallet) => wallet.accounts)) {
      if (!account.ecdsaAddress || !account.mlPublicKeyHex) continue
      // H-4: deployed address is bound to the initial keys; after rotation,
      // recomputing from current keys yields a different (wrong) address.
      if (account.smartAccountAddress) {
        const stored = account.smartAccountAddress as Address
        setAddresses((current) => current[account.id] === stored ? current : { ...current, [account.id]: stored })
        continue
      }
      void smartAccountAddress(account.ecdsaAddress as Address, account.mlPublicKeyHex as `0x${string}`)
        .then((address) => {
          if (!alive) return
          setAddresses((current) => current[account.id] === address ? current : { ...current, [account.id]: address })
        })
        .catch(() => {})
    }
    return () => { alive = false }
  }, [wallets])

  const activeWallet = wallets.find((wallet) => wallet.accounts.some((account) => account.id === activeAccountId))
  const activeAccount = activeWallet?.accounts.find((account) => account.id === activeAccountId)

  function closePanel() {
    setPanel('none')
    setError('')
    setPassword('')
    setConfirmPassword('')
    setWalletName('')
    setImportName('')
    if (importPhraseRef.current) importPhraseRef.current.value = ''
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not complete the operation.')
    } finally {
      setBusy(false)
    }
  }

  async function handleAddWallet() {
    if (password.length < 12) return setError('Use at least 12 characters.')
    if (password !== confirmPassword) return setError('Passwords do not match.')
    void run(async () => {
      await core.addWallet(password, walletName || undefined)
      closePanel()
      setOpen(false)
      onCreatedWallet()
    })
  }

  async function handleImportWallet() {
    const phrase = importPhraseRef.current?.value ?? ''
    if (!phrase.trim()) return setError('Enter your 24-word recovery phrase.')
    if (password.length < 12) return setError('Use at least 12 characters.')
    if (password !== confirmPassword) return setError('Passwords do not match.')
    void run(async () => {
      await core.importWalletFromMnemonic(phrase, password, importName || undefined)
      closePanel()
      setOpen(false)
    })
  }

  function commitName(id: string) {
    setEditingId(null)
    if (!draftName.trim()) return
    try {
      core.renameAccount(id, draftName)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not rename address.')
    }
  }

  function commitWalletName(walletId: string) {
    setEditingId(null)
    if (!draftName.trim()) return
    try {
      core.renameWallet(walletId, draftName)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not rename wallet.')
    }
  }

  function useAccount(account: core.WalletAccount, walletId: string) {
    if (account.id === activeAccountId) return
    if (walletId !== activeWallet?.id) {
      setSwitchingWallet(walletId)
      setSwitchPassword('')
      setError('')
      return
    }
    void run(async () => {
      await core.selectAccount(account)
    })
    setOpen(false)
  }

  function handleSwitchWallet(walletId: string) {
    void run(async () => {
      await core.switchWallet(walletId, switchPassword)
      setSwitchingWallet(null)
      setSwitchPassword('')
    })
  }

  async function handleAddAccount(walletId: string) {
    if (walletId !== activeWallet?.id) {
      setError('Switch to this wallet before adding an address.')
      return
    }
    void run(async () => {
      await core.addAccount()
    })
    setOpen(false)
  }

  return (
    <section className="wallet-account-manager">
      <div className="wallet-dropdown">
        <div className="wallet-dropdown-head">
          <div className="wallet-active-info">
            <span className="stat-label">Wallet</span>
            <div className="wallet-active-name">{activeWallet?.label ?? 'Liber Wallet'}</div>
            <span className="muted small numbers">{short(activeAccount ? addresses[activeAccount.id] ?? '' : '')}</span>
          </div>
          <button
            type="button"
            className="wallet-dropdown-toggle"
            aria-expanded={open}
            aria-label={open ? 'Hide wallet list' : 'Show wallet list'}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="wallet-count">
              {wallets.length} wallet{wallets.length === 1 ? '' : 's'}
            </span>
            <span className="wallet-chevron">{open ? '▲' : '▼'}</span>
          </button>
        </div>

      {open && (
        <div className="wallet-dropdown-panel">
          {wallets.map((wallet) => (
            <div key={wallet.id} className="wallet-card">
              <div className="wallet-card-head">
                <div className="wallet-name-row">
                  <span className="stat-label">Wallet</span>
                  {editingId === `wallet:${wallet.id}` ? (
                    <input
                      className="wallet-name-input"
                      autoFocus
                      value={draftName}
                      onChange={(event) => setDraftName(event.target.value)}
                      onBlur={() => commitWalletName(wallet.id)}
                      onKeyDown={(event) => { if (event.key === 'Enter') commitWalletName(wallet.id) }}
                    />
                  ) : (
                    <button
                      className="wallet-label-button"
                      title="Rename wallet"
                      onClick={() => { setEditingId(`wallet:${wallet.id}`); setDraftName(wallet.label) }}
                    >
                      {wallet.label}
                    </button>
                  )}
                </div>
                {switchingWallet === wallet.id ? (
                  <div className="wallet-inline-form">
                    <input
                      className="input"
                      type="password"
                      placeholder={`Password for ${wallet.label}`}
                      value={switchPassword}
                      onChange={(event) => setSwitchPassword(event.target.value)}
                    />
                    <button className="btn btn-primary" disabled={busy || !switchPassword} onClick={() => handleSwitchWallet(wallet.id)}>
                      Switch
                    </button>
                    <button className="btn btn-ghost" onClick={() => setSwitchingWallet(null)}>Cancel</button>
                  </div>
                ) : wallet.id === activeWallet?.id ? (
                  <span className="badge badge-ok">Active</span>
                ) : (
                  <button
                    className="btn btn-ghost icon-btn"
                    title="Switch wallet"
                    aria-label={`Switch to ${wallet.label}`}
                    onClick={() => setSwitchingWallet(wallet.id)}
                  >
                    <ArrowRightLeft size={14} />
                  </button>
                )}
              </div>

              <div className="wallet-account-row">
                <div className="wallet-address-info">
                  {wallet.accounts.map((account) => {
                    const smartAddress = addresses[account.id]
                    return (
                    <div key={account.id} className={`wallet-address-item${account.id === activeAccountId ? ' is-active' : ''}`}>
                      <div className="wallet-address-label">
                        {editingId === account.id ? (
                          <input
                            className="wallet-name-input"
                            autoFocus
                            value={draftName}
                            onChange={(event) => setDraftName(event.target.value)}
                            onBlur={() => commitName(account.id)}
                            onKeyDown={(event) => { if (event.key === 'Enter') commitName(account.id) }}
                          />
                        ) : (
                          <button
                            className="wallet-label-button"
                            title="Rename address"
                            onClick={() => { setEditingId(account.id); setDraftName(account.label) }}
                          >
                            {account.label}
                          </button>
                        )}
                        <span className="muted small numbers">· {short(smartAddress ?? '')}</span>
                      </div>
                      <div className="wallet-address-actions">
                        <button
                          className={`btn btn-ghost icon-btn${account.id === activeAccountId ? ' btn-ok' : ''}`}
                          disabled={busy || account.id === activeAccountId}
                          title={account.id === activeAccountId ? 'Currently in use' : 'Use this address'}
                          aria-label={`Use ${account.label}`}
                          onClick={() => useAccount(account, wallet.id)}
                        >
                          {account.id === activeAccountId ? <Check size={14} /> : <Plus size={14} />}
                        </button>
                        <button
                          className="btn btn-ghost icon-btn"
                          title="Copy smart-account address"
                          aria-label={`Copy ${account.label} address`}
                          disabled={!smartAddress}
                          onClick={() => smartAddress && void navigator.clipboard.writeText(smartAddress)}
                        >
                          <Copy size={14} />
                        </button>
                      </div>
                    </div>
                    )
                  })}
                  {wallet.accounts.length === 0 && (
                    <div className="wallet-address-empty">
                      No addresses yet. Add one below.
                    </div>
                  )}
                </div>
                <div className="wallet-account-actions">
                  <button
                    className="btn btn-secondary"
                    disabled={busy || wallet.id !== activeWallet?.id}
                    title={wallet.id === activeWallet?.id ? 'Add an HD address to this wallet' : 'Switch to this wallet to add an address'}
                    onClick={() => void handleAddAccount(wallet.id)}
                  >
                    <Plus size={14} /> Add address
                  </button>
                </div>
              </div>
            </div>
          ))}
          <div className="wallet-add-row">
            <button className="btn btn-ghost" onClick={() => setPanel('wallet')}>
              <Plus size={14} /> Create another wallet
            </button>
            <button className="btn btn-ghost" onClick={() => { setError(''); setPassword(''); setConfirmPassword(''); setImportName(''); setPanel('import') }}>
              <Upload size={14} /> Import wallet
            </button>
          </div>
        </div>
      )}

      {panel === 'wallet' && (
        <div className="wallet-panel">
          <label className="field-label">Wallet name (optional)</label>
          <input className="input" placeholder="Wallet 2" value={walletName} onChange={(event) => setWalletName(event.target.value)} />
          <label className="field-label">Password (at least 12 characters)</label>
          <input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          <label className="field-label">Confirm password</label>
          <input className="input" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
          <div className="row" style={{ margin: 0 }}>
            <button className="btn btn-primary" disabled={busy} onClick={handleAddWallet}>
              <Download size={14} /> Create wallet
            </button>
            <button className="btn btn-ghost" onClick={closePanel}>Cancel</button>
          </div>
        </div>
      )}

      {panel === 'import' && (
        <div className="wallet-panel">
          <label className="field-label" htmlFor="manager-import-phrase">Recovery phrase (24 words)</label>
          <textarea
            ref={importPhraseRef}
            id="manager-import-phrase"
            className="input mnemonic-input"
            rows={3}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="word1 word2 ... word24"
          />
          <label className="field-label">New password (at least 12 characters)</label>
          <input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          <label className="field-label">Confirm password</label>
          <input className="input" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
          <label className="field-label">Wallet name (optional)</label>
          <input className="input" placeholder="Imported wallet" value={importName} onChange={(event) => setImportName(event.target.value)} />
          <div className="row" style={{ margin: 0 }}>
            <button className="btn btn-primary" disabled={busy} onClick={handleImportWallet}>
              <Upload size={14} /> Import wallet
            </button>
            <button className="btn btn-ghost" onClick={closePanel}>Cancel</button>
          </div>
        </div>
      )}
      </div>

      {error && <p className="error-text">{error}</p>}
      <p className="muted small">Names are stored locally and are never written on-chain.</p>
    </section>
  )
}
