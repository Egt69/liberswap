import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Lock, X } from 'lucide-react'
import * as core from '../../lib/wallet/core'
import * as gate from '../../lib/wallet/passwordGate'

export default function PasswordPrompt() {
  const [open, setOpen] = useState(gate.current())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => gate.subscribe(() => {
    setOpen(gate.current())
    setError('')
  }), [])

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  if (!open) return null

  function cancel() {
    if (inputRef.current) inputRef.current.value = ''
    setError('')
    setBusy(false)
    gate.resolvePassword(false)
  }

  async function confirm() {
    const value = inputRef.current?.value ?? ''
    if (!value) {
      setError('Enter your Liber Wallet password.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const ok = await core.verifyPassword(value)
      if (!ok) {
        setError('Incorrect password. Try again.')
        return
      }
      if (inputRef.current) inputRef.current.value = ''
      gate.resolvePassword(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not verify the password.')
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="wallet-modal-backdrop" role="presentation">
      <div className="wallet-modal sign-prompt" role="dialog" aria-label="Confirm password">
        <div className="wallet-modal-head">
          <div>
            <div className="modal-title">Confirm password</div>
            <div className="muted small">Required to authorize this Liber Wallet action</div>
          </div>
          <button className="btn btn-ghost icon-btn" aria-label="Cancel" onClick={cancel}>
            <X size={18} />
          </button>
        </div>

        <p className="muted small">
          Your password stays on this device. It is only checked against the encrypted wallet saved in this browser.
        </p>
        <label className="field-label" htmlFor="gate-password">Password</label>
        <input
          ref={inputRef}
          id="gate-password"
          className="input"
          type="password"
          autoComplete="off"
          onKeyDown={(event) => {
            if (event.key === 'Enter') void confirm()
            if (event.key === 'Escape') cancel()
          }}
        />
        {error && <p className="error-text">{error}</p>}

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
          <button className="btn btn-secondary" disabled={busy} onClick={cancel}>Cancel</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void confirm()}>
            <Lock size={14} /> {busy ? 'Checking…' : 'Confirm'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
