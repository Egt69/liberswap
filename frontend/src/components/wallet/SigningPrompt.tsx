import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ShieldCheck, X } from 'lucide-react'
import * as approval from '../../lib/wallet/approval'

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
        {request.destination && <div className="kv"><span>Destination</span><b className="numbers">{request.destination}</b></div>}
        {request.amount && <div className="kv"><span>Amount</span><b className="numbers">{request.amount}</b></div>}
        {request.fee && <div className="kv"><span>Estimated fee</span><b className="numbers">{request.fee}</b></div>}

        {request.approval && (
          <div className={`sign-approval${request.approval.unlimited ? ' danger' : ''}`}>
            <div className="row">
              {request.approval.unlimited ? <AlertTriangle size={16} /> : <ShieldCheck size={16} />}
              <b>{request.approval.unlimited ? 'Unlimited token approval' : 'Token approval'}</b>
            </div>
            <div className="muted small">
              {request.approval.token} → {request.approval.spender} · {request.approval.amount}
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
