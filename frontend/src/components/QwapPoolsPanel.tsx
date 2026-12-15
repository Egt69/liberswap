import { Link } from 'react-router-dom'
import { ArrowLeftRight, Droplets } from 'lucide-react'
import { useReadContracts } from 'wagmi'
import { pairAbi } from '../lib/abis'
import { fmtUnitsShort } from '../lib/format'
import { QWAP_POOLS, QWAP_TOKEN_MAP } from '../lib/qwap'
import TokenAvatar from './TokenAvatar'

type PoolRow = {
  pair: string
  label: string
  a: string
  b: string
  symbolA: string
  symbolB: string
  decimalsA: number
  decimalsB: number
  reserveA?: bigint
  reserveB?: bigint
}

export default function QwapPoolsPanel({
  onTrade,
  title = 'QWAP Pools',
}: {
  onTrade?: (from: string, to: string) => void
  title?: string
}) {
  const reads: any = useReadContracts({
    contracts: QWAP_POOLS.flatMap((p) => [
      { address: p.pair, abi: pairAbi, functionName: 'token0' },
      { address: p.pair, abi: pairAbi, functionName: 'getReserves' },
    ]),
    query: { refetchInterval: 15000 },
  } as any)

  const results: any[] = reads.data ?? []
  const rows: PoolRow[] = QWAP_POOLS.map((p, i) => {
    const infoA = QWAP_TOKEN_MAP.get(p.a.toLowerCase())
    const infoB = QWAP_TOKEN_MAP.get(p.b.toLowerCase())
    const token0 = String(results[i * 2]?.result ?? '').toLowerCase()
    const res = results[i * 2 + 1]?.result as readonly [bigint, bigint, number] | undefined
    const aLower = p.a.toLowerCase()
    const reserveA = res ? (token0 === aLower ? res[0] : res[1]) : undefined
    const reserveB = res ? (token0 === aLower ? res[1] : res[0]) : undefined
    return {
      pair: p.pair,
      label: p.label,
      a: aLower,
      b: p.b.toLowerCase(),
      symbolA: infoA?.symbol ?? p.label.split('/')[0],
      symbolB: infoB?.symbol ?? p.label.split('/')[1],
      decimalsA: infoA?.decimals ?? 18,
      decimalsB: infoB?.decimals ?? 18,
      reserveA,
      reserveB,
    }
  })

  return (
    <section className="card qwap-pools-card">
      <div className="row" style={{ margin: 0, justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        <span className="badge badge-info">External</span>
      </div>
      <p className="muted small">
        Liquidity for these tokens lives on QWAP. Swaps route through the QWAP router, and Add liquidity
        opens the pool here.
      </p>
      <div className="qwap-pool-list">
        {rows.map((r) => (
          <div key={r.pair} className="qwap-pool-row">
            <div className="avatar-pair">
              <TokenAvatar address={r.a} symbol={r.symbolA} size={26} />
              <TokenAvatar address={r.b} symbol={r.symbolB} size={26} />
            </div>
            <div className="qwap-pool-info">
              <div className="qwap-pool-name">
                <span>{r.symbolA}</span>
                <span aria-hidden="true">/</span>
                <span>{r.symbolB}</span>
              </div>
              <div className="qwap-pool-reserves numbers">
                {r.reserveA !== undefined ? fmtUnitsShort(r.reserveA, r.decimalsA, 3) : '-'} {r.symbolA}
                {' · '}
                {r.reserveB !== undefined ? fmtUnitsShort(r.reserveB, r.decimalsB, 3) : '-'} {r.symbolB}
              </div>
            </div>
            <div className="qwap-pool-actions">
              {onTrade ? (
                <button
                  type="button"
                  className="btn btn-ghost icon-btn"
                  title={`Trade ${r.symbolA}/${r.symbolB}`}
                  aria-label={`Trade ${r.symbolA}/${r.symbolB}`}
                  onClick={() => onTrade(r.a, r.b)}
                >
                  <ArrowLeftRight size={15} />
                </button>
              ) : (
                <Link
                  to={`/dex?from=${r.a}&to=${r.b}`}
                  className="btn btn-ghost icon-btn"
                  title={`Trade ${r.symbolA}/${r.symbolB}`}
                  aria-label={`Trade ${r.symbolA}/${r.symbolB}`}
                >
                  <ArrowLeftRight size={15} />
                </Link>
              )}
              <Link
                to={`/liquidity?tokenA=${r.a}&tokenB=${r.b}`}
                className="btn btn-ghost icon-btn"
                title={`Add liquidity ${r.symbolA}/${r.symbolB}`}
                aria-label={`Add liquidity ${r.symbolA}/${r.symbolB}`}
              >
                <Droplets size={15} />
              </Link>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
