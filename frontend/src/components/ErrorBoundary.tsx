import { Component, type ErrorInfo, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled interface error', error, info)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="app">
        <main className="main">
          <section className="card" style={{ textAlign: 'center', padding: '46px 24px' }}>
            <TriangleAlert size={38} style={{ color: 'var(--danger)' }} />
            <h2 style={{ margin: '12px 0 6px' }}>Something went wrong</h2>
            <p className="muted" style={{ marginTop: 0 }}>
              The interface hit an unexpected error. On-chain funds are not affected by this screen.
            </p>
            <p className="muted small">Reloading clears the in-memory wallet session; you will need to unlock again.</p>
            <button className="btn btn-primary" onClick={() => window.location.reload()}>
              Reload the app
            </button>
          </section>
        </main>
      </div>
    )
  }
}
