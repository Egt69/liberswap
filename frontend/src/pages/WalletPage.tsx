import { useEffect, useMemo, useRef, useState } from 'react'
import { Lock, Settings as SettingsIcon, Upload, Wallet, X } from 'lucide-react'
import * as core from '../lib/wallet/core'
import WalletTransactions from '../components/wallet/WalletTransactions'
import WalletAccountCard from '../components/wallet/WalletAccountCard'
import WalletActivity from '../components/wallet/WalletActivity'
import WalletHome from '../components/wallet/WalletHome'
import WalletSettings from '../components/wallet/WalletSettings'

type Step = 'checking' | 'locked' | 'create' | 'show' | 'confirm' | 'ready'

function passwordStrength(value: string): { score: number; label: string } {
  if (!value) return { score: 0, label: 'Enter a password' }
  let score = 0
  if (value.length >= 12) score += 1
  if (value.length >= 16) score += 1
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1
  if (/\d/.test(value)) score += 1
  if (/[^A-Za-z0-9]/.test(value)) score += 1
  const labels = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong']
  return { score, label: labels[Math.min(score, labels.length - 1)] }
}

export default function WalletPage({ theme, onToggleTheme }: { theme: 'dark' | 'light'; onToggleTheme: () => void }) {
  const [step, setStep] = useState<Step>('checking')
  const [state, setState] = useState<core.PublicWalletState>({ hasWallet: false, locked: true, wallets: [] })
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [importPassword, setImportPassword] = useState('')
  const [importError, setImportError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [confirmWords, setConfirmWords] = useState(['', '', ''])

  const mnemonicRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const challenge = useMemo(() => {
    const indices: number[] = []
    while (indices.length < 3) {
      const index = Math.floor(Math.random() * 24)
      if (!indices.includes(index)) indices.push(index)
    }
    return indices.sort((a, b) => a - b)
  }, [])

  useEffect(() => {
    const unsubscribe = core.subscribe(() => {
      const next = core.getState()
      setState(next)
      if (next.locked) {
        setStep((current) => (current === 'ready' || current === 'show' || current === 'confirm' ? 'locked' : current))
      }
    })
    void core.hasStoredWallet().then((hasWallet) => {
      setStep(hasWallet ? 'locked' : 'create')
      setState(core.getState())
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (step === 'show' && mnemonicRef.current) {
      const words = core.peekPendingMnemonic()
      mnemonicRef.current.textContent = words ? words.split(' ').join('   ') : ''
    }
  }, [step])

  const strength = passwordStrength(password)

  async function run(action: () => Promise<void>, message = 'Please try again.') {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : message)
    } finally {
      setBusy(false)
    }
  }

  function handleCreate() {
    if (password.length < 12) return setError('Use at least 12 characters.')
    if (password !== confirmPassword) return setError('Passwords do not match.')
    if (!acknowledged) return setError('Confirm that you saved the warning above.')
    void run(async () => {
      await core.createWallet(password)
      setPassword('')
      setConfirmPassword('')
      setStep('show')
    })
  }

  function handleUnlock() {
    void run(async () => {
      await core.unlock(password)
      setPassword('')
      setStep('ready')
    })
  }

  function handleConfirm() {
    if (!core.verifyPendingWords(challenge, confirmWords)) {
      setError('One or more words do not match. Check the phrase and try again.')
      return
    }
    core.clearPendingMnemonic()
    setConfirmWords(['', '', ''])
    setError('')
    setStep('ready')
  }

  async function handleImport() {
    const file = fileRef.current?.files?.[0]
    if (!file) return setImportError('Choose a backup file first.')
    setBusy(true)
    setImportError('')
    try {
      const json = await file.text()
      await core.importBackup(json, importPassword)
      setImportPassword('')
      setStep('ready')
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : 'Backup could not be restored.')
    } finally {
      setBusy(false)
    }
  }

  if (step === 'checking') return <div className="card"><div className="skeleton" style={{ height: 160 }} /></div>

  return (
    <div className="stack">
      <div className={`wallet-entry${step === 'ready' ? ' is-ready' : ''}`}>
      <section className="card wallet-card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', margin: 0 }}>
          <h2 className="page-title" style={{ margin: 0 }}>
            <Wallet size={18} /> Liber Wallet
          </h2>
        </div>
        <p className="muted small">Experimental. Testnet only. Tokens have no real value.</p>

        {step === 'locked' && (
          <div className="wallet-form">
            <label className="field-label" htmlFor="unlock-password">Password</label>
            <input
              id="unlock-password"
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button className="btn btn-primary" disabled={busy} onClick={handleUnlock}>Unlock wallet</button>
            <div className="wallet-divider">or restore from an encrypted backup</div>
            <input ref={fileRef} className="input" type="file" accept="application/json,.json" />
            <input
              className="input"
              type="password"
              placeholder="Backup password"
              value={importPassword}
              onChange={(event) => setImportPassword(event.target.value)}
            />
            {importError && <p className="error-text">{importError}</p>}
            <button className="btn btn-secondary" disabled={busy} onClick={handleImport}>
              <Upload size={14} /> Restore backup
            </button>
            <button className="btn btn-ghost" onClick={() => { setError(''); setImportError(''); setStep('create') }}>Create a new wallet instead</button>
          </div>
        )}

        {step === 'create' && (
          <div className="wallet-form">
            <div className="alert alert-warn">
              Liber Wallet is for QMS Testnet only. Never reuse a seed phrase from another wallet.
            </div>
            <label className="field-label" htmlFor="new-password">Password</label>
            <input
              id="new-password"
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <div className="strength-row">
              <div className="strength-track">
                <div className={`strength-fill level-${strength.score}`} style={{ width: `${(strength.score / 5) * 100}%` }} />
              </div>
              <span className="muted small">{strength.label}</span>
            </div>
            <label className="field-label" htmlFor="confirm-password">Confirm password</label>
            <input
              id="confirm-password"
              className="input"
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
            <label className="check-row">
              <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
              I understand the phrase is shown once and cannot be recovered without my backup.
            </label>
            <button className="btn btn-primary" disabled={busy} onClick={handleCreate}>Create wallet</button>
            <button className="btn btn-ghost" onClick={() => setStep('locked')}>Restore from backup</button>
          </div>
        )}

        {step === 'show' && (
          <div className="wallet-form">
            <h3>Write down your 24 words</h3>
            <p className="muted small">This screen is shown once. Store the words offline, then confirm three of them.</p>
            <div ref={mnemonicRef} className="mnemonic-box numbers" aria-label="Recovery phrase" />
            <button className="btn btn-primary" onClick={() => setStep('confirm')}>I saved these words</button>
          </div>
        )}

        {step === 'confirm' && (
          <div className="wallet-form">
            <h3>Confirm your phrase</h3>
            <p className="muted small">Enter words #{challenge.map((n) => n + 1).join(', #')}.</p>
            {challenge.map((index, position) => (
              <div key={index}>
                <label className="field-label">Word #{index + 1}</label>
                <input
                  className="input numbers"
                  value={confirmWords[position]}
                  onChange={(event) => {
                    const next = [...confirmWords]
                    next[position] = event.target.value
                    setConfirmWords(next)
                  }}
                />
              </div>
            ))}
            <button className="btn btn-primary" disabled={busy} onClick={handleConfirm}>Finish setup</button>
          </div>
        )}

        {step === 'ready' && (
          <div className="wallet-header-mini">
            <img src="/liber-wallet-logo.png" alt="Liber Wallet" />
            <div className="grow">
              <span className="badge badge-info">Hybrid PQ (ECDSA + ML-DSA-44), experimental</span>
            </div>
            <button
              className="btn btn-ghost icon-btn"
              aria-label="Open wallet settings"
              title="Settings"
              onClick={() => setSettingsOpen((value) => !value)}
            >
              <SettingsIcon size={16} />
            </button>
            <button className="btn btn-secondary" onClick={() => core.lock()}>
              <Lock size={14} /> Lock
            </button>
            {settingsOpen && state.ecdsaAddress && state.mlPublicKeyHex && (
              <div className="wallet-settings-popover" role="dialog" aria-label="Wallet settings">
                <button
                  className="btn btn-ghost icon-btn wallet-settings-close"
                  aria-label="Close settings"
                  onClick={() => setSettingsOpen(false)}
                >
                  <X size={16} />
                </button>
                <WalletSettings
                  theme={theme}
                  onToggleTheme={onToggleTheme}
                  ecdsaAddress={state.ecdsaAddress as `0x${string}`}
                  mlPublicKeyHex={state.mlPublicKeyHex as `0x${string}`}
                />
              </div>
            )}
          </div>
        )}

        {error && <p className="error-text">{error}</p>}
      </section>

      {step !== 'ready' && (
        <aside className="wallet-visual">
          <div className="wallet-visual-media">
            <img className="wallet-logo-dark" src="/liber-wallet-logo.png" alt="Liber Wallet logo" />
            <img className="wallet-logo-light" src="/liber-wallet-logo-light.png" alt="Liber Wallet logo" />
          </div>
          <div className="wallet-visual-caption">
            <span className="wallet-visual-tag">#QuantumGuard</span>
            <span className="wallet-visual-sub">
              Experimental hybrid post-quantum signature authorization for smart accounts on QMS Testnet.
            </span>
          </div>
        </aside>
      )}
      </div>

      {step === 'ready' && state.ecdsaAddress && state.mlPublicKeyHex && (
        <>
          <div className="wallet-dashboard">
            <div className="wallet-col">
              <WalletAccountCard
                ecdsaAddress={state.ecdsaAddress as `0x${string}`}
                mlPublicKeyHex={state.mlPublicKeyHex as `0x${string}`}
                wallets={state.wallets}
                activeAccountId={state.activeAccountId}
                onCreatedWallet={() => { setPassword(''); setConfirmPassword(''); setStep('show') }}
              />
              <WalletActivity
                ecdsaAddress={state.ecdsaAddress as `0x${string}`}
                mlPublicKeyHex={state.mlPublicKeyHex as `0x${string}`}
              />
            </div>
            <div className="wallet-col">
              <WalletTransactions
                ecdsaAddress={state.ecdsaAddress as `0x${string}`}
                mlPublicKeyHex={state.mlPublicKeyHex as `0x${string}`}
              />
              <WalletHome
                ecdsaAddress={state.ecdsaAddress as `0x${string}`}
                mlPublicKeyHex={state.mlPublicKeyHex as `0x${string}`}
              />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
