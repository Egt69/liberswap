import { Link } from 'react-router-dom'
import { ArrowLeftRight, TriangleAlert } from 'lucide-react'

export default function NotFoundPage() {
  return (
    <div className="stack">
      <section className="card" style={{ textAlign: 'center', padding: '46px 24px' }}>
        <TriangleAlert size={38} style={{ color: 'var(--warning)' }} />
        <h2 style={{ margin: '12px 0 6px' }}>Page not found</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          The page you requested does not exist on LiberSwap.
        </p>
        <div className="row" style={{ justifyContent: 'center', marginTop: 18 }}>
          <Link to="/" className="btn btn-ghost">Home</Link>
          <Link to="/dex" className="btn btn-primary">
            <ArrowLeftRight size={16} /> Go to Swap
          </Link>
        </div>
      </section>
    </div>
  )
}
