import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { formatUnits, parseUnits, zeroAddress, type Address } from 'viem'
import { useAccount, useBalance, useReadContract } from 'wagmi'
import { createChart, ColorType, CandlestickSeries, LineSeries, AreaSeries, HistogramSeries } from 'lightweight-charts'
import {
  Check,
  Copy,
  ExternalLink,
  Info,
  Maximize,
  RotateCcw,
  Share2,
  Star,
  TriangleAlert,
} from 'lucide-react'
import { ADDR, USING_DIRECT_DATA } from '../lib/addresses'
import { erc20Abi, ownerAbi, routerAbi } from '../lib/abis'
import { fmtRatioBps, fmtUnits, fmtUnitsShort, fmtUsd8, deadlineFromNow, parseDeadlineMinutes, parsePercentToBps, slippageError, spendableBalance, value18 } from '../lib/format'
import { displaySymbol, pairUsesToken1AsBase } from '../lib/pairs'
import { useIndexer } from '../lib/useIndexer'
import { useTx } from '../lib/useTx'
import { explorerAddress, explorerToken, explorerTx } from '../lib/chain'
import { useWatchlist, toggleWatch, addRecent } from '../lib/watchlist'
import { isKnownDeploymentToken } from '../lib/knownTokens'
import TokenAvatar from '../components/TokenAvatar'
import TxStatus from '../components/TxStatus'

const MAX_UINT = (1n << 256n) - 1n
const TFS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const

function parseBig(v: unknown): bigint | undefined {
  try {
    if (typeof v === 'string' && v.length > 0) return BigInt(v)
    if (typeof v === 'bigint') return v
    return undefined
  } catch {
    return undefined
  }
}

function fmtUsdCompact(usd18: bigint | undefined): string {
  if (usd18 === undefined) return '—'
  const n = Number(usd18) / 1e18
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(n)
}

function fmtAge(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null) return '—'
  if (seconds < 60) return `${Math.max(0, seconds)}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  return `${Math.floor(seconds / 86400)}d`
}

function priceUsdNumber(price8: string | undefined | null): number {
  if (!price8) return 1
  try {
    const n = Number(BigInt(price8)) / 1e8
    return Number.isFinite(n) && n > 0 ? n : 1
  } catch {
    return 1
  }
}

function tradePriceText(trade: any, invert: boolean): string {
  const raw = Number(trade?.price_token1_per_token0)
  if (!Number.isFinite(raw) || raw <= 0) return '—'
  const value = invert ? 1 / raw : raw
  return String(Number(value.toPrecision(10)))
}

function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

export default function TokenPage() {
  const { pairAddress } = useParams()
  const pair = (pairAddress ?? '').toLowerCase()
  const { address, isConnected } = useAccount()
  const { watchlist } = useWatchlist()

  // Direct mode receives the full market row with the pair response, so the
  // page does not need to scan every pool just to render one pair.
  const marketsResp: any = useIndexer('/markets', !USING_DIRECT_DATA)
  const pairResp: any = useIndexer(pair ? `/pairs/${pair}` : null, !!pair)
  const row: any = useMemo(() => {
    if (USING_DIRECT_DATA) return pairResp.data?.market
    return (marketsResp.data?.markets ?? []).find(
      (m: any) => String(m.pair).toLowerCase() === pair,
    )
  }, [marketsResp.data, pairResp.data, pair])

  const token0Addr = (row?.token0?.address ?? pairResp.data?.token0 ?? '') as string
  const token1Addr = (row?.token1?.address ?? pairResp.data?.token1 ?? '') as string
  const dec0 = (row?.token0?.decimals as number | undefined) ?? 18
  const dec1 = (row?.token1?.decimals as number | undefined) ?? 18
  const baseOnToken1 = pairUsesToken1AsBase(token0Addr, token1Addr)
  const baseAddr = baseOnToken1 ? token1Addr : token0Addr
  const quoteAddr = baseOnToken1 ? token0Addr : token1Addr
  const baseDec = baseOnToken1 ? dec1 : dec0
  const sym0 = displaySymbol(token0Addr, row?.token0?.symbol)
  const sym1 = displaySymbol(token1Addr, row?.token1?.symbol)
  const baseSym = baseOnToken1 ? sym1 : sym0
  const quoteSym = baseOnToken1 ? sym0 : sym1
  const baseToken = baseOnToken1 ? row?.token1 : row?.token0
  const quoteToken = baseOnToken1 ? row?.token0 : row?.token1

  const tokenDetail: any = useIndexer(baseAddr ? `/tokens/${baseAddr}` : null, !!baseAddr)
  const holdersResp: any = useIndexer(baseAddr ? `/tokens/${baseAddr}/holders?limit=50` : null, !!baseAddr)
  const liquidityResp: any = useIndexer(pair ? `/pairs/${pair}/liquidity-events?limit=50` : null, !!pair)

  const [tf, setTf] = useState<(typeof TFS)[number]>('5m')
  const [chartMode, setChartMode] = useState<'candles' | 'line' | 'area'>('candles')
  const [priceMode, setPriceMode] = useState<'price' | 'marketCap'>('price')
  const [quoteMode, setQuoteMode] = useState<'usd' | 'quote'>('usd')
  const [logScale, setLogScale] = useState(false)
  const [maLen, setMaLen] = useState(20)
  const [showMa, setShowMa] = useState(true)
  const [showEma, setShowEma] = useState(false)
  const [legend, setLegend] = useState<any>(null)
  const [tab, setTab] = useState<'trades' | 'liquidity' | 'holders'>('trades')
  const [myOnly, setMyOnly] = useState(false)
  const [copied, setCopied] = useState('')

  const candlesResp: any = useIndexer(pair ? `/pairs/${pair}/candles?timeframe=${tf}&limit=300` : null, !!pair)
  const tradesResp: any = useIndexer(
    pair ? `/pairs/${pair}/trades?limit=100${myOnly && address ? `&maker=${address}` : ''}` : null,
    !!pair,
  )

  const candles: any[] = candlesResp.data?.candles ?? []
  const trades: any[] = tradesResp.data?.trades ?? []

  useEffect(() => {
    if (pair) addRecent(pair)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair])

  const chartRef = useRef<any>(null)
  const candleSeriesRef = useRef<any>(null)
  const lineSeriesRef = useRef<any>(null)
  const areaSeriesRef = useRef<any>(null)
  const volSeriesRef = useRef<any>(null)
  const maSeriesRef = useRef<any>(null)
  const emaSeriesRef = useRef<any>(null)
  const priceLineRef = useRef<{ series: any; line: any } | null>(null)
  const candlesRef = useRef<any[]>([])
  const containerRef = useRef<HTMLDivElement>(null)
  const lastFitKeyRef = useRef('')

  useEffect(() => {
    candlesRef.current = candles
  }, [candles])

  // Create chart once.
  useEffect(() => {
    if (!containerRef.current || chartRef.current) return
    const isLight = document.documentElement.classList.contains('light')
    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientWidth < 640 ? 320 : 440,
      layout: {
        background: { type: ColorType.Solid, color: isLight ? '#ffffff' : '#0d0d10' },
        textColor: isLight ? '#71717a' : '#9a9aa4',
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        fontSize: 12,
      },
      grid: {
        vertLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
        horzLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
      },
      crosshair: {
        vertLine: { color: 'rgba(148,148,158,0.55)', labelBackgroundColor: '#3f3f46' },
        horzLine: { color: 'rgba(148,148,158,0.55)', labelBackgroundColor: '#3f3f46' },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
    })
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderVisible: false,
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      priceFormat: { type: 'price', precision: 6, minMove: 0.000001 },
    })
    const lineSeries = chart.addSeries(LineSeries, {
      color: '#a78bfa',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })
    const areaSeries = chart.addSeries(AreaSeries, {
      lineColor: '#a78bfa',
      topColor: 'rgba(139,92,246,0.18)',
      bottomColor: 'rgba(139,92,246,0.01)',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })
    const volSeries = chart.addSeries(HistogramSeries, {
      priceScaleId: 'vol',
      priceFormat: { type: 'volume' },
    })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
    for (const s of [candleSeries, lineSeries, areaSeries]) {
      s.applyOptions({ priceScaleId: 'right' })
      ;(s as any).priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } })
    }
    const maSeries = chart.addSeries(LineSeries, {
      color: '#facc15', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
    })
    const emaSeries = chart.addSeries(LineSeries, {
      color: '#a78bfa', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
    })

    chartRef.current = chart
    candleSeriesRef.current = candleSeries
    lineSeriesRef.current = lineSeries
    areaSeriesRef.current = areaSeries
    volSeriesRef.current = volSeries
    maSeriesRef.current = maSeries
    emaSeriesRef.current = emaSeries

    chart.subscribeCrosshairMove((param: any) => {
      const t = param.time as number | undefined
      if (!t) {
        setLegend(null)
        return
      }
      const found = candlesRef.current.find((c) => Number(c.time) === t)
      setLegend(found ?? null)
    })

    const onResize = () => {
      if (containerRef.current) {
        chart.resize(containerRef.current.clientWidth, containerRef.current.clientWidth < 640 ? 320 : 440)
      }
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.remove()
      chartRef.current = null
      candleSeriesRef.current = null
      lineSeriesRef.current = null
      areaSeriesRef.current = null
      volSeriesRef.current = null
      maSeriesRef.current = null
      emaSeriesRef.current = null
      priceLineRef.current = null
    }
  }, [])

  // Keep chart colors in sync when the app theme toggles.
  useEffect(() => {
    const applyTheme = () => {
      const chart = chartRef.current
      if (!chart) return
      const isLight = document.documentElement.classList.contains('light')
      chart.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: isLight ? '#ffffff' : '#0d0d10' },
          textColor: isLight ? '#71717a' : '#9a9aa4',
        },
        grid: {
          vertLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
          horzLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
        },
        crosshair: {
          vertLine: { labelBackgroundColor: isLight ? '#71717a' : '#3f3f46' },
          horzLine: { labelBackgroundColor: isLight ? '#71717a' : '#3f3f46' },
        },
      } as any)
    }
    const observer = new MutationObserver(applyTheme)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  // Visibility per mode.
  useEffect(() => {
    candleSeriesRef.current?.applyOptions({ visible: chartMode === 'candles' })
    lineSeriesRef.current?.applyOptions({ visible: chartMode === 'line' })
    areaSeriesRef.current?.applyOptions({ visible: chartMode === 'area' })
    maSeriesRef.current?.applyOptions({ visible: showMa })
    emaSeriesRef.current?.applyOptions({ visible: showEma })
  }, [chartMode, showMa, showEma])

  useEffect(() => {
    chartRef.current?.priceScale('right').applyOptions({ logScale })
  }, [logScale])

  // Data update.
  useEffect(() => {
    const chart = chartRef.current
    const candleSeries = candleSeriesRef.current
    if (!chart || !candleSeries) return

    const quoteUsd = priceUsdNumber(quoteToken?.price_usd8)
    const supplyFormatted = baseToken?.total_supply
      ? Number(fmtUnits(parseBig(baseToken.total_supply) ?? 0n, baseDec))
      : 1
    const factor = (quoteMode === 'usd' ? quoteUsd : 1) * (priceMode === 'marketCap' ? supplyFormatted : 1)
    const toBasePrice = (v: number) => (baseOnToken1 ? (v > 0 ? 1 / v : 0) : v)

    const candleData = candles.map((c: any) => {
      const open = Number(c.open)
      const high = Number(c.high)
      const low = Number(c.low)
      const close = Number(c.close)
      return {
        time: Number(c.time) as any,
        open: toBasePrice(open) * factor,
        high: toBasePrice(baseOnToken1 ? low : high) * factor,
        low: toBasePrice(baseOnToken1 ? high : low) * factor,
        close: toBasePrice(close) * factor,
      }
    })
    const lineData = candleData.map((c: any) => ({ time: c.time, value: c.close }))
    const volData = candles.map((c: any) => {
      const rawUp = Number(c.close) >= Number(c.open)
      const up = baseOnToken1 ? !rawUp : rawUp
      return {
        time: Number(c.time) as any,
        value: Number(fmtUnits(parseBig(baseOnToken1 ? c.volume_token1_raw : c.volume_token0_raw) ?? 0n, baseDec)),
        color: up ? 'rgba(38,166,154,0.5)' : 'rgba(239,83,80,0.5)',
      }
    })

    candleSeries.setData(candleData)
    lineSeriesRef.current?.setData(lineData)
    areaSeriesRef.current?.setData(lineData)
    volSeriesRef.current?.setData(volData)

    // Price format precision from the transformed close value.
    const sample = candleData[0]?.close !== undefined ? String(candleData[0].close) : undefined
    if (sample && priceMode === 'price') {
      const frac = sample.includes('.') ? sample.split('.')[1].length : 0
      const closeNum = Number(sample)
      const precision = closeNum >= 0.01 ? Math.min(6, Math.max(2, frac)) : Math.min(10, Math.max(2, frac))
      candleSeries.applyOptions({
        priceFormat: { type: 'price', precision, minMove: 10 ** -precision },
      })
    } else if (priceMode === 'marketCap') {
      candleSeries.applyOptions({ priceFormat: { type: 'price', precision: 0, minMove: 1 } })
    }

    // MA / EMA on transformed closes.
    const closes = candleData.map((c: any) => c.close as number)
    const times = candleData.map((c: any) => c.time)
    const maData: any[] = []
    const emaData: any[] = []
    if (closes.length >= maLen) {
      let sum = 0
      for (let i = 0; i < closes.length; i++) {
        sum += closes[i]
        if (i >= maLen) sum -= closes[i - maLen]
        if (i >= maLen - 1) maData.push({ time: times[i], value: sum / maLen })
      }
      const k = 2 / (maLen + 1)
      let ema = closes[0]
      for (let i = 0; i < closes.length; i++) {
        ema = i === 0 ? closes[0] : closes[i] * k + ema * (1 - k)
        if (i >= maLen - 1) emaData.push({ time: times[i], value: ema })
      }
    }
    maSeriesRef.current?.setData(maData)
    emaSeriesRef.current?.setData(emaData)

    // Last price line on the active series.
    if (priceLineRef.current) {
      try {
        priceLineRef.current.series.removePriceLine(priceLineRef.current.line)
      } catch {}
      priceLineRef.current = null
    }
    const lastClose = closes[closes.length - 1]
    if (lastClose !== undefined) {
      const active =
        chartMode === 'candles' ? candleSeries : chartMode === 'line' ? lineSeriesRef.current : areaSeriesRef.current
      if (active) {
        const line = active.createPriceLine({
          price: lastClose,
          color: '#f59e0b',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: '',
        })
        priceLineRef.current = { series: active, line }
      }
    }

    // My-trade markers on the candle series.
    if (address && trades.length) {
      const markers = trades
        .filter((t: any) => {
          const a = address.toLowerCase()
          return String(t.sender).toLowerCase() === a || String(t.to).toLowerCase() === a
        })
        .filter((t: any) => t.timestamp)
        .map((t: any) => {
          const isBuy = String(t.token_in).toLowerCase() === quoteAddr.toLowerCase()
          return {
            time: Number(t.timestamp) as any,
            position: isBuy ? 'belowBar' : 'aboveBar',
            color: isBuy ? '#26a69a' : '#ef5350',
            shape: isBuy ? 'arrowUp' : 'arrowDown',
            text: tradePriceText(t, baseOnToken1).slice(0, 10),
          }
        })
        .sort((a: any, b: any) => a.time - b.time)
      try {
        candleSeries.setMarkers(markers as any)
      } catch {}
    } else {
      try {
        candleSeries.setMarkers([])
      } catch {}
    }

    const fitKey = `${tf}|${priceMode}|${quoteMode}|${pair}`
    if (lastFitKeyRef.current !== fitKey) {
      lastFitKeyRef.current = fitKey
      chart.timeScale().fitContent()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candlesResp.data, tf, priceMode, quoteMode, chartMode, maLen, pair, address, tradesResp.data, baseOnToken1, baseDec, baseToken?.total_supply, quoteToken?.price_usd8])

  const ownerRead = useReadContract({
    address: (baseAddr || zeroAddress) as Address,
    abi: ownerAbi,
    functionName: 'owner',
    query: { enabled: !!baseAddr },
  } as any)

  const tokenName =
    baseAddr.toLowerCase() === ADDR.weth.toLowerCase()
      ? 'QMS'
      : (tokenDetail.data?.name ?? baseSym)
  const displayName = tokenName.toLowerCase() === baseSym.toLowerCase() ? baseSym : tokenName
  const isNew = (row?.age_seconds ?? Infinity) < 86400
  const liquidity18 = parseBig(row?.liquidity_usd18)
  const isLowLiq = liquidity18 !== undefined && liquidity18 < 10000n * 10n ** 18n
  const isKnownCore = isKnownDeploymentToken(baseAddr)
  const watched = watchlist.includes(pair)

  const ownerAddr = ownerRead.data as string | undefined
  const ownerRenounced = ownerAddr ? ownerAddr === zeroAddress : undefined

  const holders: any[] = holdersResp.data?.holders ?? []
  const topHolder = holders.find((h: any) => String(h.holder).toLowerCase() !== pair)
  const supplyRaw = parseBig(tokenDetail.data?.total_supply ?? baseToken?.total_supply)
  const basePriceUsd8 = parseBig(baseToken?.price_usd8 ?? row?.price_usd8)
  const baseFdvUsd18 =
    baseOnToken1 && supplyRaw !== undefined && basePriceUsd8 !== undefined
      ? value18(supplyRaw, Number(baseToken?.decimals ?? baseDec), basePriceUsd8)
      : parseBig(row?.fdv_token0_usd18)
  const change24hRaw = row?.windows?.['24h']?.price_change_bps
  const change24hBps =
    change24hRaw === undefined || change24hRaw === null
      ? null
      : (() => {
          const n = Number(change24hRaw)
          if (!Number.isFinite(n)) return null
          return baseOnToken1 ? -n : n
        })()
  const topHolderBalance = topHolder ? parseBig(topHolder.balance) : undefined
  const topShareBps =
    topHolderBalance !== undefined && supplyRaw && supplyRaw > 0n
      ? (topHolderBalance * 10000n) / supplyRaw
      : undefined

  const buyCount = trades.filter((t: any) => String(t.token_in).toLowerCase() === quoteAddr.toLowerCase()).length
  const sellCount = trades.length - buyCount
  const buyPct = trades.length > 0 ? Math.round((buyCount / trades.length) * 100) : 50

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(key)
      setTimeout(() => setCopied(''), 1400)
    } catch {}
  }

  const legendCandle = legend ?? candles[candles.length - 1]
  const legendSupply = supplyRaw ? Number(fmtUnits(supplyRaw, baseDec)) : 1
  const legendFactor =
    (quoteMode === 'usd' ? priceUsdNumber(quoteToken?.price_usd8) : 1) *
    (priceMode === 'marketCap' ? legendSupply : 1)
  const fmtLegendPrice = (v: any) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return String(v ?? '—')
    const value = (baseOnToken1 && n > 0 ? 1 / n : n) * legendFactor
    return Number.isFinite(value) && value !== 0 ? String(Number(value.toPrecision(6))) : String(v ?? '—')
  }
  const fmtLegendVol = (v: any) => {
    const n = Number(v)
    return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(v ?? '—')
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div className="row" style={{ margin: 0 }}>
            <div className="avatar-pair">
              <TokenAvatar address={baseAddr} symbol={baseSym} size={46} />
              <TokenAvatar address={quoteAddr} symbol={quoteSym} size={46} />
            </div>
            <div>
              <h2 className="page-title" style={{ margin: 0 }}>
                {displayName}
                {displayName.toLowerCase() !== baseSym.toLowerCase() && <span className="muted"> ({baseSym})</span>}
              </h2>
              <div className="muted small numbers">
                {baseSym}/{quoteSym} · Pair {shortAddr(pair)}
              </div>
              <div className="row" style={{ marginTop: 6 }}>
                {isNew && <span className="badge badge-info">New</span>}
                {isLowLiq && <span className="badge" title="Low liquidity">Low liquidity</span>}
              </div>
            </div>
          </div>
          <div className="row" style={{ margin: 0 }}>
            <button className="btn btn-ghost icon-btn" title={watched ? 'Remove from watchlist' : 'Add to watchlist'} onClick={() => toggleWatch(pair)}>
              <Star size={18} fill={watched ? 'var(--accent2)' : 'none'} color={watched ? 'var(--accent2)' : 'var(--muted)'} />
            </button>
            <button className="btn btn-ghost icon-btn" title="Copy page link" onClick={() => copyText(window.location.href, 'share')}>
              {copied === 'share' ? <Check size={18} /> : <Share2 size={18} />}
            </button>
          </div>
        </div>

        <div className="row small numbers" style={{ marginTop: 10 }}>
          <span className="muted">Token:</span>
          <span>{shortAddr(baseAddr)}</span>
          <button className="btn btn-ghost icon-btn" title="Copy token address" onClick={() => copyText(baseAddr, 'token')}>
            {copied === 'token' ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <a href={explorerAddress(baseAddr)} target="_blank" rel="noreferrer">
            <ExternalLink size={14} /> Explorer
          </a>
          <span className="muted">Pair:</span>
          <span>{shortAddr(pair)}</span>
          <button className="btn btn-ghost icon-btn" title="Copy pair address" onClick={() => copyText(pair, 'pair')}>
            {copied === 'pair' ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <Link className="btn btn-ghost" to={`/dex?pair=${pair}`}>Open in Swap</Link>
        </div>
      </section>

      <div className="token-layout">
        <div className="stack">
          <section className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="segmented" role="group" aria-label="Chart timeframe">
                {TFS.map((t) => (
                  <button
                    key={t}
                    aria-pressed={tf === t}
                    className={`segmented-item${tf === t ? ' active' : ''}`}
                    onClick={() => setTf(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="segmented" role="group" aria-label="Chart type">
                {(['candles', 'line', 'area'] as const).map((mode) => (
                  <button
                    key={mode}
                    aria-pressed={chartMode === mode}
                    className={`segmented-item${chartMode === mode ? ' active' : ''}`}
                    onClick={() => setChartMode(mode)}
                  >
                    {mode[0].toUpperCase() + mode.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <div className="row">
              <div className="segmented" role="group" aria-label="Price unit">
                <button
                  aria-pressed={priceMode === 'price'}
                  className={`segmented-item${priceMode === 'price' ? ' active' : ''}`}
                  onClick={() => setPriceMode('price')}
                >
                  Price
                </button>
                <button
                  aria-pressed={priceMode === 'marketCap'}
                  className={`segmented-item${priceMode === 'marketCap' ? ' active' : ''}`}
                  onClick={() => setPriceMode('marketCap')}
                >
                  Market cap
                </button>
              </div>
              <div className="segmented" role="group" aria-label="Quote currency">
                <button
                  aria-pressed={quoteMode === 'usd'}
                  className={`segmented-item${quoteMode === 'usd' ? ' active' : ''}`}
                  onClick={() => setQuoteMode('usd')}
                >
                  USD
                </button>
                <button
                  aria-pressed={quoteMode === 'quote'}
                  className={`segmented-item${quoteMode === 'quote' ? ' active' : ''}`}
                  onClick={() => setQuoteMode('quote')}
                >
                  {quoteSym}
                </button>
              </div>
              <label className="check-row" style={{ margin: 0 }}>
                <input type="checkbox" checked={logScale} onChange={(e) => setLogScale(e.target.checked)} /> Log scale
              </label>
              <label className="check-row" style={{ margin: 0 }}>
                <input type="checkbox" checked={showMa} onChange={(e) => setShowMa(e.target.checked)} /> MA
              </label>
              <label className="check-row" style={{ margin: 0 }}>
                <input type="checkbox" checked={showEma} onChange={(e) => setShowEma(e.target.checked)} /> EMA
              </label>
              <select className="input" style={{ width: 110 }} value={maLen} onChange={(e) => setMaLen(Number(e.target.value))} aria-label="Indicator length">
                {[9, 20, 50].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <span style={{ flex: 1 }} />
              <button className="btn btn-ghost icon-btn" title="Reset zoom" onClick={() => chartRef.current?.timeScale().fitContent()}>
                <RotateCcw size={16} />
              </button>
              <button
                className="btn btn-ghost icon-btn"
                title="Fullscreen"
                onClick={() => {
                  const el = containerRef.current
                  if (el && document.fullscreenElement) void document.exitFullscreen()
                  else void el?.requestFullscreen().catch(() => {})
                }}
              >
                <Maximize size={16} />
              </button>
            </div>

            <div className="chart-wrap">
              <div ref={containerRef} className="chart-host" />
              {legendCandle && (
                <div className="chart-legend numbers">
                  <span>O {fmtLegendPrice(legendCandle.open)}</span>
                  <span>H {fmtLegendPrice(baseOnToken1 ? legendCandle.low : legendCandle.high)}</span>
                  <span>L {fmtLegendPrice(baseOnToken1 ? legendCandle.high : legendCandle.low)}</span>
                  <span>C {fmtLegendPrice(legendCandle.close)}</span>
                  <span>Vol {fmtLegendVol(baseOnToken1 ? legendCandle.volume_token1_formatted ?? legendCandle.volume_token1_raw : legendCandle.volume_token0_formatted ?? legendCandle.volume_token0_raw)}</span>
                </div>
              )}
              {candles.length === 0 && !candlesResp.isLoading && (
                <div className="chart-empty">
                  <div className="muted">Not enough trades yet</div>
                  <div className="muted small">Candles appear after the first swaps in this pool.</div>
                </div>
              )}
            </div>
          </section>

          <section className="card">
            <h2>Stats</h2>
            <div className="kv"><span>Price ({baseSym})</span><b>{fmtUsd8(basePriceUsd8)}</b></div>
            <div className="kv"><span>24h change</span><b>{change24hBps === null ? '—' : `${change24hBps >= 0 ? '+' : ''}${change24hBps} bps`}</b></div>
            <div className="kv"><span>Liquidity</span><b>{fmtUsdCompact(liquidity18)}</b></div>
            <div className="kv"><span>FDV ({baseSym} supply)</span><b>{fmtUsdCompact(baseFdvUsd18)}</b></div>
            {(['5m', '1h', '6h', '24h'] as const).map((w) => (
              <div key={w} className="kv">
                <span>Volume {w}</span>
                <b>{fmtUsdCompact(parseBig(row?.windows?.[w]?.volume_usd18))} · {row?.windows?.[w]?.txns ?? 0} txns · {row?.windows?.[w]?.makers ?? 0} makers</b>
              </div>
            ))}
            <div className="kv"><span>Pair age</span><b>{fmtAge(row?.age_seconds)}</b></div>
            <div style={{ marginTop: 12 }}>
              <div className="muted small">Buys vs sells in the recent trade list</div>
              <div className="ratio-bar">
                <div className="ratio-buy" style={{ width: `${buyPct}%` }} />
                <div className="ratio-sell" style={{ width: `${100 - buyPct}%` }} />
              </div>
              <div className="row small numbers">
                <span className="good-text">Buys {buyCount}</span>
                <span className="bad-text">Sells {sellCount}</span>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="segmented" role="tablist" aria-label="Pair data">
                <button
                  role="tab"
                  aria-selected={tab === 'trades'}
                  className={`segmented-item${tab === 'trades' ? ' active' : ''}`}
                  onClick={() => setTab('trades')}
                >
                  Trades
                </button>
                <button
                  role="tab"
                  aria-selected={tab === 'liquidity'}
                  className={`segmented-item${tab === 'liquidity' ? ' active' : ''}`}
                  onClick={() => setTab('liquidity')}
                >
                  Liquidity events
                </button>
                <button
                  role="tab"
                  aria-selected={tab === 'holders'}
                  className={`segmented-item${tab === 'holders' ? ' active' : ''}`}
                  onClick={() => setTab('holders')}
                >
                  Top holders
                </button>
              </div>
              {tab === 'trades' && (
                <label className="row small" style={{ margin: 0 }}>
                  <input type="checkbox" checked={myOnly} disabled={!address} onChange={(e) => setMyOnly(e.target.checked)} />
                  My trades only
                </label>
              )}
            </div>

            {tab === 'trades' && (
              trades.length === 0 ? (
                <p className="muted">No trades recorded yet.</p>
              ) : (
                <div className="list">
                  {trades.map((t: any, i: number) => {
                    const inAddr = String(t.token_in).toLowerCase()
                    const isBuy = inAddr === quoteAddr.toLowerCase()
                    const inDec = inAddr === token0Addr.toLowerCase() ? dec0 : dec1
                    const inSym = inAddr === token0Addr.toLowerCase() ? sym0 : sym1
                    return (
                      <div key={`${t.tx_hash}-${t.log_index ?? i}`} className="list-row numbers trade-row">
                        <span className={isBuy ? 'badge badge-ok' : 'badge badge-danger'}>{isBuy ? 'Buy' : 'Sell'}</span>
                        <span>{t.timestamp ? new Date(Number(t.timestamp) * 1000).toLocaleTimeString('en-GB') : `Block ${t.block_number}`}</span>
                        <span>{t.usd18 ? `$${fmtUnits(parseBig(t.usd18) ?? 0n, 18)}` : '—'}</span>
                        <span>{fmtUnits(parseBig(t.amount_in_raw) ?? 0n, inDec)} {inSym}</span>
                        <span>@ {tradePriceText(t, baseOnToken1)}</span>
                        <button className="btn btn-ghost" onClick={() => copyText(String(t.sender), `maker-${i}`)}>
                          {copied === `maker-${i}` ? <Check size={13} /> : <Copy size={13} />} {shortAddr(String(t.sender))}
                        </button>
                        <a href={explorerTx(t.tx_hash)} target="_blank" rel="noreferrer">Tx</a>
                      </div>
                    )
                  })}
                </div>
              )
            )}

            {tab === 'liquidity' && (
              (liquidityResp.data?.events ?? []).length === 0 ? (
                <p className="muted">No liquidity events recorded yet.</p>
              ) : (
                <div className="list">
                  {(liquidityResp.data.events as any[]).map((e: any, i: number) => (
                    <div key={`${e.tx_hash}-${e.log_index ?? i}`} className="list-row numbers">
                      <span className={e.kind === 'add' ? 'badge badge-ok' : 'badge badge-warn'}>{e.kind === 'add' ? 'Add' : 'Remove'}</span>
                      <span>{fmtUnits(parseBig(e.amount0) ?? 0n, dec0)} {sym0}</span>
                      <span>{fmtUnits(parseBig(e.amount1) ?? 0n, dec1)} {sym1}</span>
                      <span className="muted">Block {e.block_number}</span>
                      <a href={explorerTx(e.tx_hash)} target="_blank" rel="noreferrer">Tx</a>
                    </div>
                  ))}
                </div>
              )
            )}

            {tab === 'holders' && (
              holders.length === 0 ? (
                <p className="muted">No holder balances recorded yet.</p>
              ) : (
                <div className="list">
                  {holders.map((h: any, i: number) => (
                    <div key={h.holder} className="list-row numbers">
                      <span>#{i + 1} {shortAddr(h.holder)}{String(h.holder).toLowerCase() === pair ? ' (pair)' : ''}</span>
                      <span>{h.balance_formatted ?? fmtUnits(parseBig(h.balance) ?? 0n, baseDec)} {baseSym}</span>
                    </div>
                  ))}
                </div>
              )
            )}
          </section>
        </div>

        <div className="stack">
          <TokenSwapPanel
            pair={pair}
            token0Addr={token0Addr}
            token1Addr={token1Addr}
            sym0={sym0}
            sym1={sym1}
            dec0={dec0}
            dec1={dec1}
          />

          <section className="card">
            <h3>Token Info</h3>
            <div className="kv"><span>Total supply</span><b>{fmtUnits(supplyRaw, baseDec)} {baseSym}</b></div>
            <div className="kv"><span>Owner</span><b>{ownerAddr ? shortAddr(ownerAddr) : 'Unknown'}</b></div>
            <div className="kv"><span>Known deployment</span><b>{isKnownCore ? 'Yes (LiberSwap core)' : 'No'}</b></div>
            <div className="kv"><span>Pair created</span><b>{row?.created_block ? `Block ${row.created_block}` : '—'}</b></div>
            <div className="row">
              <a className="btn btn-ghost" href={explorerToken(baseAddr)} target="_blank" rel="noreferrer">
                Token on explorer <ExternalLink size={14} />
              </a>
              <a className="btn btn-ghost" href={explorerAddress(pair)} target="_blank" rel="noreferrer">
                Pair on explorer <ExternalLink size={14} />
              </a>
            </div>
          </section>

          <section className="card">
            <h3 className="row" style={{ marginTop: 0 }}>
              <Info size={17} /> Risk Summary
            </h3>
            <div className="list">
              <div className="list-row risk-row">
                {isLowLiq ? <TriangleAlert size={16} className="warn-text" /> : <Check size={16} className="good-text" />}
                <span>Liquidity {isLowLiq ? 'is below $10,000' : 'looks sufficient for this testnet pair'}</span>
              </div>
              <div className="list-row risk-row">
                {ownerRenounced === false ? <TriangleAlert size={16} className="warn-text" /> : <Check size={16} className="good-text" />}
                <span>Ownership {ownerRenounced === undefined ? 'status unknown' : ownerRenounced ? 'is renounced' : 'is not renounced'}</span>
              </div>
              <div className="list-row risk-row">
                <TriangleAlert size={16} className="warn-text" />
                <span>Mintable: unknown from this UI. Ownership alone does not prove mint ability.</span>
              </div>
              <div className="list-row risk-row">
                {isNew ? <TriangleAlert size={16} className="warn-text" /> : <Check size={16} className="good-text" />}
                <span>Pair age {isNew ? 'is under 24 hours' : 'is over 24 hours'}</span>
              </div>
              <div className="list-row risk-row">
                {topShareBps !== undefined && topShareBps > 5000n ? <TriangleAlert size={16} className="warn-text" /> : <Check size={16} className="good-text" />}
                <span>Top non-pair holder owns {topShareBps !== undefined ? fmtRatioBps(topShareBps) : '—'} of supply</span>
              </div>
            </div>
            <p className="muted small">Basic checks. Not financial advice. Never implies a token is safe.</p>
          </section>
        </div>
      </div>

      <button
        className="btn btn-primary mobile-trade-bar"
        onClick={() => document.getElementById('trade-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
      >
        Trade
      </button>
    </div>
  )
}

function TokenSwapPanel({
  pair,
  token0Addr,
  token1Addr,
  sym0,
  sym1,
  dec0,
  dec1,
}: {
  pair: string
  token0Addr: string
  token1Addr: string
  sym0: string
  sym1: string
  dec0: number
  dec1: number
}) {
  const { address, isConnected } = useAccount()
  const [flip, setFlip] = useState(false)
  const [amountStr, setAmountStr] = useState('')
  const [slippageStr, setSlippageStr] = useState('0.5')
  const [deadlineStr, setDeadlineStr] = useState('20')
  const tx = useTx()

  const tokenInAddr = (flip ? token1Addr : token0Addr) as Address
  const tokenOutAddr = (flip ? token0Addr : token1Addr) as Address
  const isWeth = (a: string) => a.toLowerCase() === ADDR.weth.toLowerCase()
  const inNative = isWeth(tokenInAddr)
  const outNative = isWeth(tokenOutAddr)
  const tokenInSym = inNative ? 'QMS' : flip ? sym1 : sym0
  const tokenOutSym = outNative ? 'QMS' : flip ? sym0 : sym1
  const inDec = flip ? dec1 : dec0
  const outDec = flip ? dec0 : dec1

  const amountIn = useMemo(() => {
    try {
      if (!amountStr.trim()) return null
      const v = parseUnits(amountStr.trim(), inDec)
      return v > 0n ? v : null
    } catch {
      return null
    }
  }, [amountStr, inDec])

  const slippageBps = parsePercentToBps(slippageStr)
  const slippageIssue = slippageError(slippageStr)
  const deadline = parseDeadlineMinutes(deadlineStr)
  const balIn = useReadContract({ address: tokenInAddr, abi: erc20Abi, functionName: 'balanceOf', args: [address ?? zeroAddress], query: { enabled: !!address && !!tokenInAddr } } as any)
  const allowIn = useReadContract({ address: tokenInAddr, abi: erc20Abi, functionName: 'allowance', args: [address ?? zeroAddress, ADDR.router], query: { enabled: !!address && !!tokenInAddr } } as any)
  const userNativeBal = useBalance({ address, query: { enabled: !!address } })
  const balInValue = inNative ? userNativeBal.data?.value : (balIn.data as bigint | undefined)
  const amountsRead = useReadContract({
    address: ADDR.router,
    abi: routerAbi,
    functionName: 'getAmountsOut',
    args: amountIn && tokenInAddr && tokenOutAddr ? [amountIn, [tokenInAddr, tokenOutAddr]] : undefined,
    query: { enabled: !!amountIn && !!tokenInAddr && !!tokenOutAddr },
  } as any)

  const expectedOut = (amountsRead.data as unknown as bigint[] | undefined)?.[1]
  const minOut = expectedOut !== undefined ? (expectedOut * (10000n - slippageBps)) / 10000n : undefined
  const allowanceIn = allowIn.data as bigint | undefined
  const needsApprove = !inNative && amountIn !== null && (allowanceIn ?? 0n) < amountIn
  const spendableIn = spendableBalance(balInValue, inNative)
  const insufficientBalance = amountIn !== null && spendableIn !== undefined && amountIn > spendableIn

  function refresh() {
    balIn.refetch()
    allowIn.refetch()
    amountsRead.refetch()
    userNativeBal.refetch()
  }

  async function handleApprove() {
    if (!amountIn) return
    await tx.run(
      { address: tokenInAddr, abi: erc20Abi, functionName: 'approve', args: [ADDR.router, MAX_UINT] },
      refresh,
      'Approval confirmed. Now click Swap to complete the trade.',
    )
  }

  async function handleSwap() {
    if (!amountIn || minOut === undefined || !address || insufficientBalance) return
    if (slippageIssue || deadline.error) return
    const txDeadline = deadlineFromNow(deadline.minutes)
    if (inNative && !outNative) {
      await tx.run(
        {
          address: ADDR.router,
          abi: routerAbi,
          functionName: 'swapExactETHForTokens',
          args: [minOut, [ADDR.weth, tokenOutAddr], address, txDeadline],
          value: amountIn,
        },
        refresh,
      )
    } else if (!inNative && outNative) {
      await tx.run(
        {
          address: ADDR.router,
          abi: routerAbi,
          functionName: 'swapExactTokensForETH',
          args: [amountIn, minOut, [tokenInAddr, ADDR.weth], address, txDeadline],
        },
        refresh,
      )
    } else {
      await tx.run(
        {
          address: ADDR.router,
          abi: routerAbi,
          functionName: 'swapExactTokensForTokens',
          args: [amountIn, minOut, [tokenInAddr, tokenOutAddr], address, txDeadline],
        },
        refresh,
      )
    }
  }

  if (!token0Addr || !token1Addr) {
    return (
      <section className="card" id="trade-panel">
        <h3>Trade</h3>
        <div className="skeleton" style={{ height: 42 }} />
      </section>
    )
  }

  return (
    <section className="card" id="trade-panel">
      <h3>Trade</h3>
      <p className="muted small">Pair {shortAddr(pair)} via the deployed Router.</p>

      <label className="field-label">From</label>
      <div className="row">
        <input className="input grow numbers" inputMode="decimal" placeholder="0.0" value={amountStr} onChange={(e) => setAmountStr(e.target.value)} />
        {isConnected && spendableIn !== undefined && (
          <button
            className="btn btn-ghost"
            disabled={spendableIn === 0n}
            onClick={() => setAmountStr(formatUnits(spendableIn, inDec))}
          >
            Max
          </button>
        )}
        <span className="token-badge">
          <TokenAvatar address={tokenInAddr} symbol={tokenInSym} size={20} />
          {tokenInSym}
        </span>
      </div>
      <div className="muted small">
        Balance: {fmtUnitsShort(balInValue, inDec)} {tokenInSym}
        {inNative && <span> · 0.01 QMS reserved for gas</span>}
      </div>
      {insufficientBalance && (
        <div className="alert alert-error">
          Insufficient {tokenInSym} balance. You have {fmtUnitsShort(balInValue, inDec)} {tokenInSym}, but this swap
          needs {fmtUnitsShort(amountIn ?? undefined, inDec)} {tokenInSym}.
        </div>
      )}

      <div className="row center">
        <button className="btn btn-ghost" onClick={() => setFlip(!flip)}>Flip direction</button>
      </div>

      <label className="field-label">To (estimate)</label>
      <div className="row">
        <div className="input grow readonly-box numbers">{expectedOut !== undefined ? fmtUnitsShort(expectedOut, outDec, 8) : '-'}</div>
        <span className="token-badge">
          <TokenAvatar address={tokenOutAddr} symbol={tokenOutSym} size={20} />
          {tokenOutSym}
        </span>
      </div>

      <label className="field-label">Slippage tolerance (%)</label>
      <input className="input numbers" inputMode="decimal" value={slippageStr} onChange={(e) => setSlippageStr(e.target.value)} />
      {slippageIssue && <div className="alert alert-warn">{slippageIssue}</div>}

      <label className="field-label">Transaction deadline (minutes)</label>
      <input className="input numbers" inputMode="numeric" value={deadlineStr} onChange={(e) => setDeadlineStr(e.target.value)} />
      {deadline.error && <div className="alert alert-warn">{deadline.error}</div>}

      <div className="kv">
        <span>Minimum received</span>
        <b>{minOut !== undefined ? `${fmtUnitsShort(minOut, outDec, 8)} ${tokenOutSym}` : '-'}</b>
      </div>
      <div className="kv">
        <span>Transaction deadline</span>
        <b>{deadline.error ? 'Invalid' : `${deadline.minutes} minutes`}</b>
      </div>

      {!isConnected && <div className="alert">Connect your wallet first to trade.</div>}
      {isConnected && needsApprove && (
        <>
          <button
            className="btn btn-secondary full"
            onClick={handleApprove}
            disabled={tx.state.status === 'preparing' || tx.state.status === 'signing' || tx.state.status === 'pending'}
          >
            Approve {tokenInSym} (one time)
          </button>
          <div className="muted small">
            Approval is a separate transaction. After it confirms, click Swap below to complete the trade.
          </div>
        </>
      )}
      <button
        className="btn btn-primary full"
        disabled={!isConnected || !amountIn || expectedOut === undefined || needsApprove || insufficientBalance || !!slippageIssue || !!deadline.error}
        onClick={handleSwap}
      >
        Swap {tokenInSym} to {tokenOutSym}
      </button>
      <Link to="/liquidity" className="btn btn-ghost full">Add liquidity</Link>
      <TxStatus state={tx.state} />
    </section>
  )
}
