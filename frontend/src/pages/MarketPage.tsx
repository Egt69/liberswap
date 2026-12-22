import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeftRight, Check, Copy, Droplets, Eye, Search, Star } from 'lucide-react'
import { useIndexer } from '../lib/useIndexer'
import { fmtUsd8, fmtUsdCompact18 as fmtUsdCompact, value18 } from '../lib/format'
import { displaySymbol, pairUsesToken1AsBase } from '../lib/pairs'
import { useWatchlist, toggleWatch, addRecent } from '../lib/watchlist'
import { isKnownDeploymentToken } from '../lib/knownTokens'
import TokenAvatar from '../components/TokenAvatar'
import QwapPoolsPanel from '../components/QwapPoolsPanel'
import { SHOW_QWAP_UI } from '../lib/ui'
import { LEGACY_PAIRS, STABLECOINS, USING_DIRECT_DATA } from '../lib/addresses'

type Tab = 'new' | 'trending' | 'gainers' | 'losers'
type Tf = '5m' | '1h' | '6h' | '24h'
type SortKey = 'price' | 'age' | 'txns' | 'volume' | 'makers' | 'change' | 'liquidity' | 'fdv'

function bigOrZero(value: unknown): bigint {
  try {
    return BigInt(String(value ?? '0'))
  } catch {
    return 0n
  }
}

function isStablePair(row: any): boolean {
  const a = String(row?.token0?.address ?? row?.token0 ?? '').toLowerCase()
  const b = String(row?.token1?.address ?? row?.token1 ?? '').toLowerCase()
  return STABLECOINS.has(a) || STABLECOINS.has(b)
}

function fmtAge(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null) return '—'
  if (seconds < 60) return `${Math.max(0, seconds)}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  return `${Math.floor(seconds / 86400)}d`
}

function parseUsdInput(s: string): bigint | null {
  const raw = s.trim()
  if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) return null
  const [whole, frac = ''] = raw.split('.')
  return BigInt(whole) * 10n ** 18n + BigInt((frac + '0'.repeat(18)).slice(0, 18))
}

function fdv18(
  totalSupply: string | undefined,
  decimals: number | undefined,
  price8: string | undefined,
): string | undefined {
  try {
    if (!totalSupply || !price8) return undefined
    return value18(BigInt(totalSupply), decimals ?? 18, BigInt(price8)).toString()
  } catch {
    return undefined
  }
}

function Sparkline({ pair, flip }: { pair: string; flip?: boolean }) {
  const resp: any = useIndexer(`/pairs/${pair}/candles?timeframe=5m&limit=48`)
  const candles: any[] = resp.data?.candles ?? []
  if (!resp.data || candles.length < 2) return <span className="muted">—</span>
  const vals = candles
    .map((c) => {
      const n = Number(c.close)
      if (!Number.isFinite(n)) return NaN
      return flip && n > 0 ? 1 / n : n
    })
    .filter((v) => Number.isFinite(v))
  if (vals.length < 2) return <span className="muted">—</span>
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const range = max - min || 1
  const pts = vals
    .map((v, i) => `${(i / (vals.length - 1)) * 100},${30 - ((v - min) / range) * 26}`)
    .join(' ')
  const up = vals[vals.length - 1] >= vals[0]
  return (
    <svg width="104" height="32" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={up ? 'var(--success)' : 'var(--danger)'} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

const COLUMNS: { key: SortKey | 'sparkline'; label: string; sortable: boolean }[] = [
  { key: 'price', label: 'Price', sortable: true },
  { key: 'age', label: 'Age', sortable: true },
  { key: 'txns', label: 'Txns', sortable: true },
  { key: 'volume', label: 'Volume', sortable: true },
  { key: 'makers', label: 'Makers', sortable: true },
  { key: 'change', label: 'Change', sortable: true },
  { key: 'liquidity', label: 'Liquidity', sortable: true },
  { key: 'fdv', label: 'FDV', sortable: true },
  { key: 'sparkline', label: 'Sparkline', sortable: false },
]

export default function MarketPage() {
  const navigate = useNavigate()
  const resp: any = useIndexer('/markets')
  const markets: any[] = (resp.data?.markets ?? [])
    .filter((m: any) => !LEGACY_PAIRS.has(String(m.pair ?? '').toLowerCase()))
    .map((m: any) => {
      const relabel = (t: any) =>
        t && typeof t === 'object'
          ? { ...t, symbol: displaySymbol(t.address, t.symbol) }
          : t
      const token0 = relabel(m.token0)
      const token1 = relabel(m.token1)
      const baseOnToken1 = pairUsesToken1AsBase(token0?.address, token1?.address)
      const baseToken = baseOnToken1 ? token1 : token0
      const quoteToken = baseOnToken1 ? token0 : token1
      return {
        ...m,
        token0,
        token1,
        baseOnToken1,
        baseToken,
        quoteToken,
        isStable: isStablePair(m),
        basePrice8: baseToken?.price_usd8,
        baseFdv18: baseOnToken1
          ? fdv18(baseToken?.total_supply, baseToken?.decimals, baseToken?.price_usd8)
          : m.fdv_token0_usd18,
      }
    })
  const { watchlist, recent } = useWatchlist()

  const [tab, setTab] = useState<Tab>('trending')
  const [tf, setTf] = useState<Tf>('24h')
  const [search, setSearch] = useState('')
  const [minLiq, setMinLiq] = useState('')
  const [minVol, setMinVol] = useState('')
  const [maxAge, setMaxAge] = useState<'any' | '1h' | '24h' | '7d'>('any')
  const [sortKey, setSortKey] = useState<SortKey | null>(null)
  const [sortDir, setSortDir] = useState<1 | -1>(-1)
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set())
  const [copiedPair, setCopiedPair] = useState('')
  const [prevPrices, setPrevPrices] = useState<Map<string, string>>(new Map())

  const minLiqUsd18 = parseUsdInput(minLiq)
  const minVolUsd18 = parseUsdInput(minVol)
  const maxAgeSecs = maxAge === 'any' ? null : maxAge === '1h' ? 3600 : maxAge === '24h' ? 86400 : 7 * 86400

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    let out = markets.filter((m) => {
      // Quiet and thin pairs stay visible in every tab, marked with a badge.
      if (q) {
        const hay = [
          m.token0?.name, m.token0?.symbol, m.token0?.address,
          m.token1?.name, m.token1?.symbol, m.token1?.address,
          m.pair,
        ].filter(Boolean).join(' ').toLowerCase()
        if (!hay.includes(q)) return false
      }
      if (minLiqUsd18 !== null) {
        try {
          if (!m.liquidity_usd18 || BigInt(m.liquidity_usd18) < minLiqUsd18) return false
        } catch { return false }
      }
      if (minVolUsd18 !== null) {
        try {
          const v = m.windows?.[tf]?.volume_usd18
          if (!v || BigInt(v) < minVolUsd18) return false
        } catch { return false }
      }
      if (maxAgeSecs !== null && (m.age_seconds === undefined || m.age_seconds === null || m.age_seconds > maxAgeSecs)) return false
      return true
    })

    const num = (v: unknown): number => {
      try { return v === undefined || v === null ? -Infinity : Number(BigInt(String(v))) } catch { return -Infinity }
    }
    const chg = (m: any): number => {
      const raw = m.windows?.[tf]?.price_change_bps
      if (raw === undefined || raw === null) return -Infinity
      const n = Number(raw)
      return Number.isFinite(n) ? n : -Infinity
    }
    const adjChg = (m: any): number => {
      const v = chg(m)
      return Number.isFinite(v) && m.baseOnToken1 ? -v : v
    }
    const byKey = (a: any, b: any, key: SortKey): number => {
      switch (key) {
        case 'price': return num(a.basePrice8) - num(b.basePrice8) || 0
        case 'age': return (b.age_seconds ?? 0) - (a.age_seconds ?? 0)
        case 'txns': return (a.windows?.[tf]?.txns ?? 0) - (b.windows?.[tf]?.txns ?? 0)
        case 'volume': return num(a.windows?.[tf]?.volume_usd18) - num(b.windows?.[tf]?.volume_usd18) || 0
        case 'makers': return (a.windows?.[tf]?.makers ?? 0) - (b.windows?.[tf]?.makers ?? 0)
        case 'change': return adjChg(a) - adjChg(b)
        case 'liquidity': return num(a.liquidity_usd18) - num(b.liquidity_usd18) || 0
        case 'fdv': return num(a.baseFdv18) - num(b.baseFdv18) || 0
      }
    }

    if (sortKey) {
      out = [...out].sort((a, b) => byKey(a, b, sortKey) * sortDir)
    } else if (tab === 'new') {
      out = [...out].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
    } else if (tab === 'gainers') {
      out = [...out].sort((a, b) => adjChg(b) - adjChg(a))
    } else if (tab === 'losers') {
      out = [...out].sort((a, b) => adjChg(a) - adjChg(b))
    } else {
      out = [...out].sort((a, b) => byKey(b, a, 'volume'))
    }
    return out
  }, [markets, search, tf, tab, sortKey, sortDir, minLiqUsd18, minVolUsd18, maxAgeSecs])

  // Flash tracking: compare current prices to the previous poll snapshot.
  const flashFor = (pair: string, price: string | undefined): string => {
    if (!price || !prevPrices.has(pair)) return ''
    const prev = prevPrices.get(pair)!
    if (prev === price) return ''
    try {
      return BigInt(price) > BigInt(prev) ? 'flash-up' : 'flash-down'
    } catch {
      return ''
    }
  }

  useEffect(() => {
    if (!markets.length) return
    const t = setTimeout(() => {
      const next = new Map<string, string>()
      for (const m of markets) {
        if (m.basePrice8) next.set(m.pair, String(m.basePrice8))
      }
      setPrevPrices(next)
    }, 900)
    return () => clearTimeout(t)
  }, [markets])

  function onSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(sortDir === 1 ? -1 : 1)
    } else {
      setSortKey(key)
      setSortDir(-1)
    }
  }

  function openPair(pair: string) {
    addRecent(pair)
    navigate(`/market/${pair}`)
  }

  async function copyText(text: string, pair: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedPair(pair)
      setTimeout(() => setCopiedPair(''), 1400)
    } catch {
      // Clipboard can be unavailable. Ignore silently.
    }
  }

  const recentRows = recent
    .map((p) => markets.find((m) => String(m.pair).toLowerCase() === p))
    .filter(Boolean) as any[]

  const visibleCols = COLUMNS.filter((c) => !hiddenCols.has(c.key))
  const activeFilters =
    (minLiq.trim() ? 1 : 0) +
    (minVol.trim() ? 1 : 0) +
    (maxAge !== 'any' ? 1 : 0)

  return (
    <div className="stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 className="page-title" style={{ margin: 0 }}>LiberSwap Market</h2>
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              {USING_DIRECT_DATA
                ? 'Live pool data from QMS RPC and QMSScan.'
                : 'Live indexer data, refreshed per block.'}{' '}
              QMS prices come from the Vault oracle. Stablecoins use the $1 testnet assumption.
            </p>
          </div>
          <span className="badge badge-ok">
            <span className="pulse-dot" /> {USING_DIRECT_DATA ? 'ON-CHAIN' : 'LIVE'}
          </span>
        </div>

        <div className="market-tabs" style={{ marginTop: 14 }}>
          <div className="segmented" role="tablist" aria-label="Market view">
            {(['new', 'trending', 'gainers', 'losers'] as Tab[]).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                className={`segmented-item${tab === t ? ' active' : ''}`}
                onClick={() => { setTab(t); setSortKey(null) }}
              >
                {t === 'new' ? 'New pairs' : t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label="Timeframe">
            {(['5m', '1h', '6h', '24h'] as Tf[]).map((f) => (
              <button
                key={f}
                aria-pressed={tf === f}
                className={`segmented-item${tf === f ? ' active' : ''}`}
                onClick={() => setTf(f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <p className="muted small" style={{ margin: '8px 0 0' }}>
          All pairs are shown in every tab. Pairs with no trades in the selected window are marked “No trades”; thin
          liquidity is marked “Low liquidity”. New pairs sorts by creation time.
        </p>

        <div className="row market-toolbar">
          <div className="grow search-field">
            <Search size={16} />
            <input
              className="input numbers"
              style={{ paddingLeft: 36 }}
              placeholder="Search name, symbol, or address"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <details className="advanced filter-details">
            <summary className="btn btn-secondary">Filters{activeFilters > 0 ? ` (${activeFilters})` : ''}</summary>
            <div className="filter-panel">
              <label className="field-label">Min liquidity ($)</label>
              <input className="input numbers" inputMode="decimal" placeholder="0" value={minLiq} onChange={(e) => setMinLiq(e.target.value)} />
              <label className="field-label">Min volume ($)</label>
              <input className="input numbers" inputMode="decimal" placeholder="0" value={minVol} onChange={(e) => setMinVol(e.target.value)} />
              <label className="field-label">Pair age</label>
              <select className="input" value={maxAge} onChange={(e) => setMaxAge(e.target.value as any)} aria-label="Maximum pair age">
                <option value="any">Any age</option>
                <option value="1h">Younger than 1h</option>
                <option value="24h">Younger than 24h</option>
                <option value="7d">Younger than 7d</option>
              </select>
              <div className="filter-sep" />
              <div className="field-label" style={{ marginTop: 0 }}>Visible columns</div>
              <div className="filter-cols">
                {COLUMNS.map((c) => (
                  <label key={c.key} className="check-row">
                    <input
                      type="checkbox"
                      checked={!hiddenCols.has(c.key)}
                      onChange={(e) => {
                        const next = new Set(hiddenCols)
                        if (e.target.checked) next.delete(c.key)
                        else next.add(c.key)
                        setHiddenCols(next)
                      }}
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </details>
        </div>

        {watchlist.length > 0 && (
          <div className="row" style={{ marginTop: 4 }}>
            <Star size={15} style={{ color: 'var(--accent2)' }} />
            <span className="small muted">Watchlist:</span>
            {watchlist.map((p) => {
              const market = markets.find((m) => String(m.pair).toLowerCase() === p)
              const label = market
                ? `${market.baseToken?.symbol ?? '?'}/${market.quoteToken?.symbol ?? '?'}`
                : `${p.slice(0, 6)}…`
              return (
                <button key={p} className="btn btn-ghost" title={p} onClick={() => openPair(p)}>
                  {label}
                </button>
              )
            })}
          </div>
        )}

        {recentRows.length > 0 && (
          <div className="row" style={{ marginTop: 2 }}>
            <Eye size={15} style={{ color: 'var(--muted)' }} />
            <span className="small muted">Recently viewed:</span>
            {recentRows.map((m: any) => (
              <button key={m.pair} className="btn btn-ghost" onClick={() => openPair(m.pair)}>
                {m.baseToken?.symbol}/{m.quoteToken?.symbol}
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-scroll">
          <table className="market-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Token / Pair</th>
                {visibleCols.map((c) => (
                  <th key={c.key} onClick={() => c.sortable && onSort(c.key as SortKey)} className={c.sortable ? 'sortable' : ''}>
                    {c.label}
                    {c.sortable && sortKey === c.key ? (sortDir === -1 ? ' ↓' : ' ↑') : ''}
                  </th>
                ))}
                <th>Watch</th>
              </tr>
            </thead>
            <tbody>
              {resp.isLoading && Array.from({ length: 6 }).map((_, i) => (
                <tr key={`skeleton-${i}`}>
                  {Array.from({ length: visibleCols.length + 3 }).map((_, j) => (
                    <td key={j}>
                      <div className="skeleton" style={{ height: 14, width: j === 1 ? '72%' : '52%' }} />
                    </td>
                  ))}
                </tr>
              ))}
              {!resp.isLoading && resp.isError && (
                <tr>
                  <td colSpan={visibleCols.length + 3}>
                    <div className="state-note" role="alert" style={{ margin: 12 }}>
                      <span>Market data could not be loaded. Check your connection, then try again.</span>
                      <button className="btn btn-secondary" onClick={() => void resp.refetch()}>Retry</button>
                    </div>
                  </td>
                </tr>
              )}
              {!resp.isLoading && !resp.isError && rows.length === 0 && (
                <tr><td colSpan={visibleCols.length + 3}>
                  <div className="empty-state" style={{ margin: 12 }}>
                    <b>No pairs match these filters</b>
                    <span>Try a different search, or clear the filters to see every pair.</span>
                    <button
                      className="btn btn-secondary"
                      onClick={() => { setSearch(''); setMinLiq(''); setMinVol(''); setMaxAge('any') }}
                    >
                      Clear search and filters
                    </button>
                  </div>
                </td></tr>
              )}
              {rows.map((m: any, i: number) => {
                const win = m.windows?.[tf] ?? {}
                const changeRaw = win.price_change_bps as string | undefined
                const changeNum = changeRaw === undefined || changeRaw === null
                  ? null
                  : Number(changeRaw) * (m.baseOnToken1 ? -1 : 1)
                const watched = watchlist.includes(String(m.pair).toLowerCase())
                const pairAddr = String(m.pair)
                const t0 = m.baseToken ?? {}
                const t1 = m.quoteToken ?? {}
                const volume = bigOrZero(win.volume_usd18)
                const liquidity = bigOrZero(m.liquidity_usd18)
                const fdv = bigOrZero(m.baseFdv18)
                const thinSample =
                  volume > 0n && (Number(win.txns ?? 0) <= 1 || Number(win.makers ?? 0) <= 1)
                const testData = thinSample || (fdv > 0n && liquidity > fdv)
                return (
                  <tr key={pairAddr} onClick={() => openPair(pairAddr)} className="market-row">
                    <td data-label="#" className="numbers">{i + 1}</td>
                    <td data-label="Token / Pair">
                      <div className="row" style={{ margin: 0, flexWrap: 'nowrap' }}>
                        <div className="avatar-pair">
                          <TokenAvatar address={t0.address ?? ''} symbol={t0.symbol} />
                          <TokenAvatar address={t1.address ?? ''} symbol={t1.symbol} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                            <span>{t0.symbol ?? '?'}</span>
                            <span className="muted" aria-hidden="true">/</span>
                            <span>{t1.symbol ?? '?'}</span>
                            {m.isStable && <span className="badge" title="Stablecoin pair">Stable</span>}
                            {Number(win.txns ?? 0) === 0 && (
                              <span className="badge badge-warn" title="No swaps in the selected window">
                                No trades
                              </span>
                            )}
                            {testData && (
                              <span className="badge" title="Volume comes from a small test sample, or liquidity exceeds FDV">
                                Test data
                              </span>
                            )}
                            {(m.age_seconds ?? Infinity) < 86400 && <span className="badge badge-info">New</span>}
                            {liquidity < 10_000n * 10n ** 18n && (
                              <span className="badge" title="Liquidity is below $10,000">Low liquidity</span>
                            )}
                            {(!isKnownDeploymentToken(t0.address) || !isKnownDeploymentToken(t1.address)) && (
                              <span className="badge" title="Not a known LiberSwap deployment">Unverified</span>
                            )}
                          </div>
                          <div className="muted small numbers">{m.pair?.slice(0, 10)}…</div>
                        </div>
                        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                          <Link className="btn btn-ghost icon-btn" title="Swap" aria-label="Swap this pair" to={`/dex?pair=${pairAddr}`}>
                            <ArrowLeftRight size={15} />
                          </Link>
                          <Link
                            className="btn btn-ghost icon-btn"
                            title="Add liquidity"
                            aria-label="Add liquidity for this pair"
                            to={`/liquidity?tokenA=${m.token0?.address ?? ''}&tokenB=${m.token1?.address ?? ''}`}
                          >
                            <Droplets size={15} />
                          </Link>
                          <button className="btn btn-ghost icon-btn" title="Copy pair address" onClick={() => copyText(pairAddr, pairAddr)}>
                            {copiedPair === pairAddr ? <Check size={15} /> : <Copy size={15} />}
                          </button>
                        </div>
                      </div>
                    </td>
                    {!hiddenCols.has('price') && (
                      <td data-label="Price" className={`numbers ${flashFor(pairAddr, m.basePrice8)}`}>
                        {m.basePrice8 ? fmtUsd8(BigInt(m.basePrice8)) : '—'}
                      </td>
                    )}
                    {!hiddenCols.has('age') && <td data-label="Age" className="numbers">{fmtAge(m.age_seconds)}</td>}
                    {!hiddenCols.has('txns') && <td data-label="Txns" className="numbers">{win.txns ?? 0}</td>}
                    {!hiddenCols.has('volume') && <td data-label="Volume" className="numbers">{fmtUsdCompact(win.volume_usd18)}</td>}
                    {!hiddenCols.has('makers') && <td data-label="Makers" className="numbers">{win.makers ?? 0}</td>}
                    {!hiddenCols.has('change') && (
                      <td data-label="Change" className={`numbers ${changeNum === null ? '' : changeNum >= 0 ? 'good-text' : 'bad-text'}`}>
                        {changeNum === null ? '—' : `${changeNum >= 0 ? '+' : ''}${(changeNum / 100).toFixed(2)}%`}
                      </td>
                    )}
                    {!hiddenCols.has('liquidity') && <td data-label="Liquidity" className="numbers">{fmtUsdCompact(m.liquidity_usd18)}</td>}
                    {!hiddenCols.has('fdv') && (
                      <td data-label="FDV" className="numbers">
                        {m.isStable ? <span className="muted" title="Not shown for stablecoin pairs">—</span> : fmtUsdCompact(m.baseFdv18)}
                      </td>
                    )}
                    {!hiddenCols.has('sparkline') && (
                      <td data-label="Sparkline"><Sparkline pair={pairAddr} flip={m.baseOnToken1} /></td>
                    )}
                    <td data-label="Watch">
                      <button
                        className="btn btn-ghost icon-btn"
                        title={watched ? 'Remove from watchlist' : 'Add to watchlist'}
                        onClick={(e) => { e.stopPropagation(); toggleWatch(pairAddr) }}
                      >
                        <Star size={17} fill={watched ? 'var(--accent2)' : 'none'} color={watched ? 'var(--accent2)' : 'var(--muted)'} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="muted small" style={{ padding: '10px 14px' }}>
          Price is the listed (non-quote) token in USD. Makers count distinct swap senders in the selected window. Volume USD uses current token prices, not historical prices. Data refreshes automatically.
        </div>
      </section>

      {SHOW_QWAP_UI && <QwapPoolsPanel title="QWAP Pools (external)" />}
    </div>
  )
}
