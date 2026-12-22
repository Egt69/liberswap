import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ShieldCheck, X } from 'lucide-react'
import * as approval from '../../lib/wallet/approval'
import { shortAddr } from '../../lib/format'

function compactFee(text: string): string {
  const match = text.match(/^([\d.]+)\s+(QMS)$/)
  if (!match) return text
  const n = Number(match[1])
  return Number.isFinite(n) ? `${n.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${match[2]}` : text
}

function compactAmount(text: string): string {
  return text.length > 18 ? `${text.slice(0, 18)}…` : text
}

export default function SigningPrompt() {
  const [request, setRequest] = useState<approval.SigningRequest | null>(approval.current())

  useEffect(() => approval.subscribe(() => setRequest(approval.current())), [])

  if (!request) return null

  return createPortal(
    <div className="wallet-modal-backdrop" role="presentation">
      <div className="wallet-modal sign-prompt" role="dialog" aria-label="Confirm action">
        <div className="wallet-modal-head">
          <div>
            <div className="modal-title">Confirm action</div>
            <div className="muted small">Liber Wallet · QMS Testnet</div>
          </div>
          <button
            className="btn btn-ghost icon-btn"
            aria-label="Reject request"
            onClick={() => approval.resolveApproval(request.id, false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className="kv"><span>Action</span><b>{request.action}</b></div>
        {request.destination && (
          <div className="kv">
            <span>Destination</span>
            <b className="numbers" title={request.destination}>{shortAddr(request.destination)}</b>
          </div>
        )}
        {request.amount && <div className="kv"><span>Amount</span><b className="numbers">{compactAmount(request.amount)}</b></div>}
        {request.fee && <div className="kv"><span>Estimated fee</span><b className="numbers">{compactFee(request.fee)}</b></div>}

        {request.call && (
          <div className="sign-approval">
            <div className="row"><ShieldCheck size={16} /><b>{request.call.functionName}</b></div>
            <div className="sign-approval-detail">
              {request.call.details.map((line, index) => (
                <span key={index} style={{ gridColumn: '1 / -1' }} className="numbers">{line}</span>
              ))}
            </div>
          </div>
        )}

        {request.message && (
          <div className="sign-approval">
            <div className="row"><AlertTriangle size={16} /><b>Data being signed</b></div>
            <pre className="sign-message">{request.message}</pre>
          </div>
        )}

        {request.approval && (
          <div className={`sign-approval${request.approval.unlimited ? ' danger' : ''}`}>
            <div className="row">
              {request.approval.unlimited ? <AlertTriangle size={16} /> : <ShieldCheck size={16} />}
              <b>{request.approval.unlimited ? 'Unlimited token approval' : 'Token approval'}</b>
            </div>
            <div className="sign-approval-detail">
              <span>Token</span>
              <b>{request.approval.token}</b>
              <span>Spender</span>
              <b className="numbers" title={request.approval.spender}>{shortAddr(request.approval.spender)}</b>
              <span>Amount</span>
              <b className="numbers" title={request.approval.amount}>
                {request.approval.unlimited ? 'Unlimited' : compactAmount(request.approval.amount)}
              </b>
            </div>
            {request.approval.unlimited && (
              <div className="error-text">This allows the contract to spend all of this token. Only approve contracts you trust.</div>
            )}
          </div>
        )}

        {request.notes.map((note) => <p key={note} className="muted small">{note}</p>)}

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
          <button className="btn btn-secondary" onClick={() => approval.resolveApproval(request.id, false)}>Reject</button>
          <button className="btn btn-primary" onClick={() => approval.resolveApproval(request.id, true)}>Approve</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
