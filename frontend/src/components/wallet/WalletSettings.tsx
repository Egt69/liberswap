import { useEffect, useRef, useState } from 'react'
import { createPublicClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from 'viem'
import { Eye, Trash2 } from 'lucide-react'
import { ADDR } from '../../lib/addresses'
import { qmsTestnet, RPC_URL } from '../../lib/chain'
import * as core from '../../lib/wallet/core'
import { buildAndSendUserOperation, counterfactualAddress, waitForReceipt } from '../../lib/wallet/userOperation'

const client = createPublicClient({ chain: qmsTestnet, transport: http(RPC_URL) })
const accountAbi = parseAbi([
  'function scheduleRotation(address newEcdsaOwner, bytes newMlPublicKey)',
  'function finalizeRotation()',
])

type Props = { theme: 'dark' | 'light'; onToggleTheme: () => void; ecdsaAddress: Address; mlPublicKeyHex: Hex }

export default function WalletSettings({ theme, onToggleTheme, ecdsaAddress, mlPublicKeyHex }: Props) {
  const [minutes, setMinutes] = useState(core.getLockMinutes())
  const [password, setPassword] = useState('')
  const [prepared, setPrepared] = useState(core.getPendingRotation())
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revealPassword, setRevealPassword] = useState('')
  const [forgetText, setForgetText] = useState('')
  const mnemonicRef = useRef<HTMLDivElement>(null)

  useEffect(() => core.subscribe(() => setPrepared(core.getPendingRotation())), [])

  async function reveal() {
    setBusy(true)
    setError('')
    try {
      const words = await core.revealMnemonic(revealPassword)
      if (mnemonicRef.current) mnemonicRef.current.textContent = words.split(' ').join('   ')
      setRevealPassword('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reveal phrase.')
    } finally {
      setBusy(false)
    }
  }

  async function forget() {
    if (forgetText !== 'FORGET') return setError('Type FORGET to confirm.')
    setBusy(true)
    setError('')
    try {
      await core.forgetWallet()
      window.location.reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not forget wallet.')
      setBusy(false)
    }
  }

  async function submitRotation(finalize: boolean) {
    setBusy(true)
    setError('')
    setStatus(finalize ? 'Finalizing rotation…' : 'Scheduling rotation…')
    try {
      const state = core.getState()
      if (!state.ecdsaAddress || !state.mlPublicKeyHex) throw new Error('Wallet is locked.')
      const account = await counterfactualAddress(client, ADDR.hybridFactory!, state.ecdsaAddress as Address, state.mlPublicKeyHex as Hex)
      let data: Hex
      if (finalize) {
        data = encodeFunctionData({ abi: accountAbi, functionName: 'finalizeRotation' })
      } else {
        if (!prepared) throw new Error('Prepare new keys first.')
        data = encodeFunctionData({
          abi: accountAbi,
          functionName: 'scheduleRotation',
          args: [prepared.ecdsaAddress as Address, prepared.mlPublicKeyHex],
        })
      }
      const { hash } = await buildAndSendUserOperation({
        client,
        account,
        factory: ADDR.hybridFactory!,
        entryPoint: ADDR.entryPointV07!,
        ecdsaOwner: state.ecdsaAddress as Address,
        mlPublicKey: state.mlPublicKeyHex as Hex,
        target: account,
        value: 0n,
        data,
      })
      setStatus('Waiting for a block (~12s)…')
      const receipt = await waitForReceipt(hash)
      if (!receipt.success) throw new Error('Rotation transaction reverted.')
      if (finalize) {
        core.finalizeRotationLocal()
        setPrepared(null)
      }
      setStatus(finalize ? 'Keys rotated.' : 'Rotation scheduled. Finalize after 1 hour.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Rotation failed.')
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  function downloadBackup() {
    void core.exportBackup().then((json) => {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'liber-wallet-backup.json'
      link.click()
      URL.revokeObjectURL(url)
    }).catch((cause) => setError(cause instanceof Error ? cause.message : 'Backup failed.'))
  }

  return (
    <section className="card wallet-settings">
      <h2>Settings</h2>
      <label className="field-label" htmlFor="lock-minutes">Auto-lock (minutes)</label>
      <input
        id="lock-minutes"
        className="input numbers"
        inputMode="numeric"
        value={minutes}
        onChange={(event) => {
          const value = Number(event.target.value)
          setMinutes(value)
          try { core.setLockMinutes(value) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Invalid lock timer.') }
        }}
      />
      <div className="row">
        <button className="btn btn-secondary" onClick={downloadBackup}>Export encrypted backup</button>
        <button className="btn btn-secondary" onClick={onToggleTheme}>Theme: {theme}</button>
      </div>

      <h3>Reveal recovery phrase</h3>
      <input
        className="input"
        type="password"
        placeholder="Re-enter password"
        value={revealPassword}
        onChange={(event) => setRevealPassword(event.target.value)}
      />
      <button className="btn btn-secondary" disabled={busy || !revealPassword} onClick={() => void reveal()}>
        <Eye size={14} /> Reveal phrase
      </button>
      <div ref={mnemonicRef} className="mnemonic-box numbers" aria-label="Recovery phrase" />

      <h3>Forget all wallets</h3>
      <p className="muted small">Removes every encrypted wallet from this browser. Type FORGET to confirm.</p>
      <input
        className="input numbers"
        placeholder="FORGET"
        value={forgetText}
        onChange={(event) => setForgetText(event.target.value)}
      />
      <button className="btn btn-danger" disabled={busy || forgetText !== 'FORGET'} onClick={() => void forget()}>
        <Trash2 size={14} /> Forget all wallets
      </button>

      <h3>Key rotation</h3>
      <p className="muted small">Both keys rotate together after a 1-hour delay. Each step is approved by the current hybrid keys.</p>
      <input
        className="input"
        type="password"
        placeholder="Re-enter password to derive new keys"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <button
        className="btn btn-secondary"
        disabled={busy || !password}
        onClick={async () => {
          try {
            const next = await core.prepareRotation(password)
            setPrepared(next)
            setPassword('')
            setStatus('New keys derived. Schedule the rotation.')
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not derive new keys.')
          }
        }}
      >
        Prepare new keys
      </button>
      {prepared && <p className="muted small numbers">New ECDSA owner: {prepared.ecdsaAddress}</p>}
      <button className="btn btn-primary" disabled={busy || !prepared} onClick={() => void submitRotation(false)}>Schedule rotation</button>
      <button className="btn btn-secondary" disabled={busy} onClick={() => void submitRotation(true)}>Finalize rotation</button>
      {status && <p className="muted small">{status}</p>}
      {error && <p className="error-text">{error}</p>}
    </section>
  )
}
