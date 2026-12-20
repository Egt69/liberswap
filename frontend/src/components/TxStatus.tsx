import { EXPLORER_URL } from '../lib/chain'
import type { TxState } from '../lib/useTx'

export default function TxStatus({ state }: { state: TxState }) {
  if (state.status === 'idle' && !state.message) return null
  return (
    <div className={`tx-status tx-${state.status}`} role={state.status === 'error' ? 'alert' : 'status'}>
      <div>{state.message}</div>
      {state.hash && (
        <a href={`${EXPLORER_URL}/tx/${state.hash}`} target="_blank" rel="noreferrer">
          {(() => {
            try { return `View on ${new URL(EXPLORER_URL).host}` } catch { return 'View on explorer' }
          })()}
        </a>
      )}
    </div>
  )
}
