import { useEffect, useMemo, useRef, useState } from 'react'
import { encodeFunctionData, formatUnits, isAddress, parseUnits, zeroAddress, type Address, type Hex } from 'viem'
import { useAccount, useBalance, usePublicClient, useReadContract, useReadContracts } from 'wagmi'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowUpDown, Search, X } from 'lucide-react'
import { ADDR, LEGACY_STABLES, STABLE } from '../lib/addresses'
import { erc20Abi, factoryAbi, launchFactoryAbi, pairAbi, routerAbi } from '../lib/abis'
import { QWAP_FACTORY, QWAP_ROUTER, QWAP_TOKEN_ADDRESSES, QWAP_TOKEN_MAP, QWAP_WETH, isQwapToken } from '../lib/qwap'
import { fmtRatioBps, fmtUnits, fmtUnitsShort, deadlineFromNow, parseDeadlineMinutes, parsePercentToBps, slippageError, spendableBalance } from '../lib/format'
import { useTx } from '../lib/useTx'
import { useIndexer } from '../lib/useIndexer'
import { explorerAddress, explorerTx } from '../lib/chain'
import TxStatus from '../components/TxStatus'
import TokenSelect from '../components/TokenSelect'
import TokenAvatar from '../components/TokenAvatar'
import QwapPoolsPanel from '../components/QwapPoolsPanel'
import { SHOW_QWAP_UI } from '../lib/ui'
import { displaySymbol } from '../lib/pairs'
import * as core from '../lib/wallet/core'
import { buildAndSendUserOperation, waitForReceipt } from '../lib/wallet/userOperation'
import { requestApproval } from '../lib/wallet/approval'
import { createChart, ColorType, AreaSeries } from 'lightweight-charts'

const MAX_UINT = (1n << 256n) - 1n

type TokenOpt = {
  address: string
  symbol: string
  name?: string
  decimals: number
  source: 'builtin' | 'indexer' | 'launched' | 'manual' | 'qwap'
  native?: boolean
  /** Listed without searching. Other tokens appear only in search results. */
  defaultVisible?: boolean
}

// QMS is the native token, represented on-chain by its WETH wrapper address.
const BUILTINS: { symbol: string; address: Address; decimals: number; native?: boolean }[] = [
  ...(STABLE.lusd ? [{ symbol: 'LiberUSD', address: STABLE.lusd, decimals: 18 }] : []),
  { symbol: 'kUSDC', address: ADDR.kusdc, decimals: 18 },
  { symbol: 'kUSDT', address: ADDR.kusdt, decimals: 18 },
  { symbol: 'QMS', address: ADDR.weth, decimals: 18, native: true },
]

function shortAddr(a: string) {
  return a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

function validAddr(v: string | null | undefined): string | undefined {
  if (!v || !isAddress(v)) return undefined
  return v.toLowerCase()
}

function bigOrZero(v: unknown): bigint {
  try {
    return BigInt(String(v ?? '0'))
  } catch {
    return 0n
  }
}

function PairMiniChart({ pairAddr }: { pairAddr?: string }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<any>(null)
  const seriesRef = useRef<any>(null)
  const candlesResp: any = useIndexer(pairAddr ? `/pairs/${pairAddr}/candles?timeframe=15m&limit=300` : null, !!pairAddr)
  const candles: any[] = candlesResp.data?.candles ?? []

  useEffect(() => {
    if (!containerRef.current || chartRef.current) return
    const isLight = document.documentElement.classList.contains('light')
    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: 260,
      layout: {
        background: { type: ColorType.Solid, color: isLight ? '#ffffff' : '#0d0d10' },
        textColor: isLight ? '#71717a' : '#9a9aa4',
        fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
        horzLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
    })
    seriesRef.current = chart.addSeries(AreaSeries, {
      lineColor: '#a78bfa',
      topColor: 'rgba(139,92,246,0.20)',
      bottomColor: 'rgba(139,92,246,0.01)',
      lineWidth: 2,
    })
    chartRef.current = chart
    const applyTheme = () => {
      const isLight = document.documentElement.classList.contains('light')
      chart.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: isLight ? '#ffffff' : '#0d0d10' },
          textColor: isLight ? '#71717a' : '#9a9aa4',
          fontFamily: "'JetBrains Mono', ui-monospace, monospace",
          fontSize: 11,
        },
        grid: {
          vertLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
          horzLines: { color: isLight ? 'rgba(24,24,27,0.06)' : 'rgba(255,255,255,0.055)' },
        },
      })
    }
    const themeObserver = new MutationObserver(applyTheme)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    const onResize = () => {
      if (containerRef.current) chart.resize(containerRef.current.clientWidth, 260)
    }
    window.addEventListener('resize', onResize)
    return () => {
      themeObserver.disconnect()
      window.removeEventListener('resize', onResize)
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!seriesRef.current) return
    const data = candles
      .map((c: any) => ({ time: Number(c.time) as any, value: Number(c.close) }))
      .filter((d: any) => Number.isFinite(d.value))
    try {
      seriesRef.current.setData(data)
      if (data.length) chartRef.current?.timeScale().fitContent()
    } catch {
      // ignore transient chart data errors
    }
  }, [candles, pairAddr])

  return (
    <div style={{ position: 'relative' }}>
      <div ref={containerRef} className="mini-chart-host" />
      {pairAddr && candles.length === 0 && (
        <div
          className="muted small"
          style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', pointerEvents: 'none', zIndex: 2 }}
        >
          No swaps yet for this pair.
        </div>
      )}
    </div>
  )
}

export default function DexPage() {
  const { address, isConnected, connector } = useAccount()
  const publicClient = usePublicClient()
  const [searchParams] = useSearchParams()
  const [inAddr, setInAddr] = useState<string>(ADDR.kusdc.toLowerCase())
  const [outAddr, setOutAddr] = useState<string>(ADDR.kusdt.toLowerCase())
  const [customAddrs, setCustomAddrs] = useState<string[]>([])
  const [customInput, setCustomInput] = useState('')
  const [customError, setCustomError] = useState('')
  const [amountStr, setAmountStr] = useState('')
  const [slippageStr, setSlippageStr] = useState('0.5')
  const [deadlineStr, setDeadlineStr] = useState('20')
  const [tokenSearchOpen, setTokenSearchOpen] = useState(false)
  const [tokenQuery, setTokenQuery] = useState('')
  const [batchStatus, setBatchStatus] = useState('')
  const tx = useTx()

  // ---- URL presets: /dex?pair=0x… or /dex?from=0x…&to=0x… -----------------
  const pairParam = validAddr(searchParams.get('pair'))
  const fromParam = validAddr(searchParams.get('from'))
  const toParam = validAddr(searchParams.get('to'))
  const presetPairT0 = useReadContract({
    address: pairParam as Address | undefined,
    abi: pairAbi,
    functionName: 'token0',
    query: { enabled: !!pairParam },
  } as any)
  const presetPairT1 = useReadContract({
    address: pairParam as Address | undefined,
    abi: pairAbi,
    functionName: 'token1',
    query: { enabled: !!pairParam },
  } as any)
  const presetApplied = useRef(false)
  useEffect(() => {
    if (presetApplied.current) return
    if (pairParam && presetPairT0.data && presetPairT1.data) {
      const t0 = String(presetPairT0.data).toLowerCase()
      const t1 = String(presetPairT1.data).toLowerCase()
      if (t0 !== t1) {
        setCustomAddrs((prev) => Array.from(new Set([t0, t1, ...prev])))
        setInAddr(t0)
        setOutAddr(t1)
        presetApplied.current = true
      }
      return
    }
    if (fromParam && toParam && fromParam !== toParam) {
      setCustomAddrs((prev) => Array.from(new Set([fromParam, toParam, ...prev])))
      setInAddr(fromParam)
      setOutAddr(toParam)
      presetApplied.current = true
    }
  }, [pairParam, fromParam, toParam, presetPairT0.data, presetPairT1.data])

  // ---- Token sources: builtins + indexer + launch factory + manual -------
  const indexerTokensQ: any = useIndexer('/tokens')
  const indexerTokens: any[] = indexerTokensQ.data?.tokens ?? []

  const launchCountRead = useReadContract({
    address: ADDR.launchFactory,
    abi: launchFactoryAbi,
    functionName: 'launchedCount',
    query: { enabled: !!ADDR.launchFactory, refetchInterval: 10000 },
  } as any)
  const launchedCount = Math.min(200, Number((launchCountRead.data as bigint | undefined) ?? 0n))
  const launchedAddrReads: any = useReadContracts({
    contracts: Array.from({ length: launchedCount }, (_, i) => ({
      address: ADDR.launchFactory,
      abi: launchFactoryAbi,
      functionName: 'launchedTokens',
      args: [BigInt(i)],
    })),
    query: { enabled: launchedCount > 0 && !!ADDR.launchFactory, refetchInterval: 10000 },
  } as any)
  const launchedAddrs: string[] = (launchedAddrReads.data ?? [])
    .filter((r: any) => r?.status === 'success' && r.result)
    .map((r: any) => String(r.result).toLowerCase())

  const allAddrs = useMemo(() => {
    const raw = [
      ...BUILTINS.map((b) => b.address.toLowerCase()),
      ...QWAP_TOKEN_ADDRESSES,
      ...launchedAddrs,
      ...indexerTokens.map((t) => validAddr(t?.address)).filter(Boolean) as string[],
      ...customAddrs,
      inAddr,
      outAddr,
    ]
    return Array.from(
      new Set(raw.filter((a) => validAddr(a) && (!LEGACY_STABLES.has(a) || a === inAddr || a === outAddr))),
    ).slice(0, 200)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indexerTokensQ.dataUpdatedAt, launchedAddrs.join(','), customAddrs.join(','), inAddr, outAddr])

  const metaReads: any = useReadContracts({
    contracts: allAddrs.flatMap((a) => [
      { address: a as Address, abi: erc20Abi, functionName: 'symbol' },
      { address: a as Address, abi: erc20Abi, functionName: 'decimals' },
    ]),
    query: { enabled: allAddrs.length > 0 },
  } as any)
  const metaResults: any[] = metaReads.data ?? []

  const tokenOptions: TokenOpt[] = useMemo(() => {
    return allAddrs.map((a, idx) => {
      const builtin = BUILTINS.find((b) => b.address.toLowerCase() === a)
      const qwapTok = QWAP_TOKEN_MAP.get(a)
      const idxTok = indexerTokens.find((t) => String(t?.address ?? '').toLowerCase() === a)
      const symRes = metaResults[idx * 2]
      const decRes = metaResults[idx * 2 + 1]
      const onChainSym =
        symRes?.status === 'success' && symRes.result ? String(symRes.result) : undefined
      const onChainDec = decRes?.status === 'success' ? Number(decRes.result) : undefined
      const isQms = a === ADDR.weth.toLowerCase()
      const source: TokenOpt['source'] = qwapTok
        ? 'qwap'
        : builtin
          ? 'builtin'
          : launchedAddrs.includes(a)
            ? 'launched'
            : idxTok
              ? 'indexer'
              : 'manual'
      const isCurrent = a === inAddr.toLowerCase() || a === outAddr.toLowerCase()
      return {
        address: a,
        symbol: displaySymbol(a, qwapTok?.symbol || onChainSym || idxTok?.symbol || builtin?.symbol || shortAddr(a)),
        name: qwapTok?.name || idxTok?.name || undefined,
        native: isQms,
        decimals:
          qwapTok?.decimals ??
          (onChainDec !== undefined && !Number.isNaN(onChainDec)
            ? onChainDec
            : typeof idxTok?.decimals === 'number'
              ? idxTok.decimals
              : builtin?.decimals ?? 18),
        source,
        // Main assets and the user's own imports stay listed. Launched and
        // indexer-only tokens appear once the user searches for them.
        defaultVisible: isCurrent || source === 'builtin' || source === 'qwap' || source === 'manual',
      } as TokenOpt
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allAddrs.join(','), metaResults.length, indexerTokensQ.dataUpdatedAt, launchedAddrs.join(','), inAddr, outAddr])

  // QWAP stays in the data layer, but LiberSwap-only UI never lists its tokens.
  const uiTokenOptions = useMemo(
    () =>
      SHOW_QWAP_UI
        ? tokenOptions
        : tokenOptions.filter(
            (o) =>
              o.source !== 'qwap' ||
              o.address === inAddr.toLowerCase() ||
              o.address === outAddr.toLowerCase(),
          ),
    [tokenOptions, inAddr, outAddr],
  )

  const tokenSearchResults = useMemo(() => {
    const q = tokenQuery.trim().toLowerCase()
    if (!q) return []
    return uiTokenOptions
      .filter(
        (o) =>
          o.symbol.toLowerCase().includes(q) ||
          (o.name ?? '').toLowerCase().includes(q) ||
          o.address.toLowerCase().includes(q),
      )
      .slice(0, 12)
  }, [uiTokenOptions, tokenQuery])

  const tokenIn: TokenOpt =
    tokenOptions.find((o) => o.address.toLowerCase() === inAddr.toLowerCase()) ??
    {
      address: inAddr.toLowerCase(),
      symbol: displaySymbol(inAddr, shortAddr(inAddr)),
      decimals: 18,
      source: 'manual',
      native: inAddr.toLowerCase() === ADDR.weth.toLowerCase(),
    }
  const tokenOut: TokenOpt =
    tokenOptions.find((o) => o.address.toLowerCase() === outAddr.toLowerCase()) ??
    {
      address: outAddr.toLowerCase(),
      symbol: displaySymbol(outAddr, shortAddr(outAddr)),
      decimals: 18,
      source: 'manual',
      native: outAddr.toLowerCase() === ADDR.weth.toLowerCase(),
    }

  function handleSelectIn(v: string) {
    const next = v.toLowerCase()
    if (next === outAddr.toLowerCase()) setOutAddr(inAddr)
    setInAddr(next)
  }
  function handleSelectOut(v: string) {
    const next = v.toLowerCase()
    if (next === inAddr.toLowerCase()) setInAddr(outAddr)
    setOutAddr(next)
  }

  function pickSearchResult(addr: string, side: 'in' | 'out') {
    if (side === 'in') handleSelectIn(addr)
    else handleSelectOut(addr)
    setTokenSearchOpen(false)
    setTokenQuery('')
  }

  function addCustomToken() {
    const v = validAddr(customInput.trim())
    if (!v) {
      setCustomError('Enter a valid EVM address (0x…). Its symbol and decimals will be read on-chain.')
      return
    }
    setCustomError('')
    setCustomAddrs((prev) => (prev.includes(v) ? prev : [v, ...prev]))
    if (v === inAddr) {
      setInAddr(outAddr)
      setOutAddr(v)
    } else {
      setOutAddr(v)
    }
    setCustomInput('')
  }

  // ---- Pair + reserves + quote (LiberSwap first, then QWAP) ---------------
  const nativeIn = inAddr === ADDR.weth.toLowerCase()
  const nativeOut = outAddr === ADDR.weth.toLowerCase()
  const qwapInAddr = (nativeIn ? QWAP_WETH : inAddr).toLowerCase()
  const qwapOutAddr = (nativeOut ? QWAP_WETH : outAddr).toLowerCase()

  const liberPairRead = useReadContract({
    address: ADDR.factory,
    abi: factoryAbi,
    functionName: 'getPair',
    args: inAddr !== outAddr ? [inAddr as Address, outAddr as Address] : undefined,
    query: { enabled: inAddr !== outAddr },
  } as any)
  const qwapPairRead = useReadContract({
    address: QWAP_FACTORY,
    abi: factoryAbi,
    functionName: 'getPair',
    args: qwapInAddr !== qwapOutAddr ? [qwapInAddr as Address, qwapOutAddr as Address] : undefined,
    query: { enabled: qwapInAddr !== qwapOutAddr },
  } as any)
  const zero = zeroAddress.toLowerCase()
  const liberPair = validAddr(liberPairRead.data as string | undefined)
  const qwapPair = validAddr(qwapPairRead.data as string | undefined)
  const liberPairAddr = liberPair && liberPair !== zero ? liberPair : undefined
  const qwapPairAddr = qwapPair && qwapPair !== zero ? qwapPair : undefined
  const pairDex: 'liber' | 'qwap' | undefined = liberPairAddr ? 'liber' : qwapPairAddr ? 'qwap' : undefined
  const pairAddr = pairDex === 'liber' ? liberPairAddr : pairDex === 'qwap' ? qwapPairAddr : undefined
  const activeRouter = pairDex === 'qwap' ? QWAP_ROUTER : ADDR.router
  const activeWeth = pairDex === 'qwap' ? QWAP_WETH : ADDR.weth
  const swapPathIn = pairDex === 'qwap' && nativeIn ? QWAP_WETH : tokenIn.address
  const swapPathOut = pairDex === 'qwap' && nativeOut ? QWAP_WETH : tokenOut.address
  const pairLookupDone = liberPairRead.isSuccess && qwapPairRead.isSuccess

  // Auto-detect the real on-chain partner for each side via both factories.
  const partnerCandidates = Array.from(
    new Set([...tokenOptions.map((o) => o.address), ...LEGACY_STABLES]),
  ).slice(0, 120)
  const inCandidates = partnerCandidates.filter((a) => a !== inAddr)
  const outCandidates = partnerCandidates.filter((a) => a !== outAddr)
  const inPairReads: any = useReadContracts({
    contracts: inCandidates.map((c) => ({
      address: ADDR.factory,
      abi: factoryAbi,
      functionName: 'getPair',
      args: [inAddr as Address, c as Address],
    })),
    query: { enabled: !!inAddr && inCandidates.length > 0 },
  } as any)
  const outPairReads: any = useReadContracts({
    contracts: outCandidates.map((c) => ({
      address: ADDR.factory,
      abi: factoryAbi,
      functionName: 'getPair',
      args: [outAddr as Address, c as Address],
    })),
    query: { enabled: !!outAddr && outCandidates.length > 0 },
  } as any)

  const qwapInCandidates = QWAP_TOKEN_ADDRESSES.filter((a) => a !== qwapInAddr)
  const qwapOutCandidates = QWAP_TOKEN_ADDRESSES.filter((a) => a !== qwapOutAddr)
  const qwapDetectIn = isQwapToken(inAddr) || nativeIn
  const qwapDetectOut = isQwapToken(outAddr) || nativeOut
  const qwapInPairReads: any = useReadContracts({
    contracts: qwapInCandidates.map((c) => ({
      address: QWAP_FACTORY,
      abi: factoryAbi,
      functionName: 'getPair',
      args: [qwapInAddr as Address, c as Address],
    })),
    query: { enabled: qwapDetectIn && qwapInCandidates.length > 0 },
  } as any)
  const qwapOutPairReads: any = useReadContracts({
    contracts: qwapOutCandidates.map((c) => ({
      address: QWAP_FACTORY,
      abi: factoryAbi,
      functionName: 'getPair',
      args: [qwapOutAddr as Address, c as Address],
    })),
    query: { enabled: qwapDetectOut && qwapOutCandidates.length > 0 },
  } as any)

  const detectedForIn: string[] = [
    ...(inPairReads.data ?? [])
      .map((r: any, i: number) =>
        r?.status === 'success' && r.result && String(r.result).toLowerCase() !== zero
          ? inCandidates[i]
          : null,
      )
      .filter(Boolean),
    ...(qwapDetectIn ? qwapInPairReads.data ?? [] : [])
      .map((r: any, i: number) =>
        r?.status === 'success' && r.result && String(r.result).toLowerCase() !== zero
          ? qwapInCandidates[i]
          : null,
      )
      .filter(Boolean),
  ] as string[]
  const detectedForOut: string[] = [
    ...(outPairReads.data ?? [])
      .map((r: any, i: number) =>
        r?.status === 'success' && r.result && String(r.result).toLowerCase() !== zero
          ? outCandidates[i]
          : null,
      )
      .filter(Boolean),
    ...(qwapDetectOut ? qwapOutPairReads.data ?? [] : [])
      .map((r: any, i: number) =>
        r?.status === 'success' && r.result && String(r.result).toLowerCase() !== zero
          ? qwapOutCandidates[i]
          : null,
      )
      .filter(Boolean),
  ] as string[]

  // No silent auto-switching: picking a different token can change what the
  // user is about to trade. When no direct pool exists we show explicit
  // suggestions instead of rewriting the selection behind their back.
  const inSuggestions = detectedForIn.filter((a) => a !== outAddr).slice(0, 6)
  const outSuggestions = detectedForOut.filter((a) => a !== inAddr).slice(0, 6)

  const token0Read = useReadContract({
    address: pairAddr as Address | undefined,
    abi: pairAbi,
    functionName: 'token0',
    query: { enabled: !!pairAddr },
  } as any)
  const reservesRead = useReadContract({
    address: pairAddr as Address | undefined,
    abi: pairAbi,
    functionName: 'getReserves',
    query: { enabled: !!pairAddr },
  } as any)

  const amountIn = useMemo(() => {
    try {
      if (!amountStr.trim()) return null
      const v = parseUnits(amountStr.trim(), tokenIn.decimals)
      return v > 0n ? v : null
    } catch {
      return null
    }
  }, [amountStr, tokenIn.decimals])

  const slippageBps = parsePercentToBps(slippageStr)
  const slippageIssue = slippageError(slippageStr)
  const deadline = parseDeadlineMinutes(deadlineStr)

  const balIn = useReadContract({
    address: tokenIn.address as Address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address },
  } as any)
  const balOut = useReadContract({
    address: tokenOut.address as Address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address },
  } as any)
  const allowIn = useReadContract({
    address: tokenIn.address as Address,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [address ?? zeroAddress, activeRouter],
    query: { enabled: !!address },
  } as any)
  const userNativeBal = useBalance({ address, query: { enabled: !!address } })
  const amountsRead = useReadContract({
    address: activeRouter,
    abi: routerAbi,
    functionName: 'getAmountsOut',
    args: amountIn && pairAddr ? [amountIn, [swapPathIn as Address, swapPathOut as Address]] : undefined,
    query: { enabled: !!amountIn && !!pairAddr },
  } as any)

  const indexerPair: any = useIndexer(pairAddr ? `/pairs/${pairAddr}` : null)
  const indexerTrades: any = useIndexer(pairAddr ? `/pairs/${pairAddr}/trades?limit=5` : null)
  const indexerVolume: any = useIndexer(pairAddr ? `/pairs/${pairAddr}/volume` : null)

  const reserves = reservesRead.data as unknown as [bigint, bigint, number] | undefined
  const token0 = (token0Read.data as string | undefined)?.toLowerCase()
  const reserveIn =
    reserves && token0
      ? swapPathIn.toLowerCase() === token0
        ? reserves[0]
        : reserves[1]
      : undefined
  const reserveOut =
    reserves && token0
      ? swapPathOut.toLowerCase() === token0
        ? reserves[0]
        : reserves[1]
      : undefined

  const expectedOut = (amountsRead.data as unknown as bigint[] | undefined)?.[1]
  const minOut =
    expectedOut !== undefined ? (expectedOut * (10000n - slippageBps)) / 10000n : undefined
  const allowanceIn = allowIn.data as bigint | undefined
  const needsApprove = !tokenIn.native && amountIn !== null && (allowanceIn ?? 0n) < amountIn
  const balInValue = tokenIn.native ? userNativeBal.data?.value : (balIn.data as bigint | undefined)
  const balOutValue = tokenOut.native ? userNativeBal.data?.value : (balOut.data as bigint | undefined)
  const spendableIn = spendableBalance(balInValue, !!tokenIn.native)
  const insufficientBalance =
    amountIn !== null && spendableIn !== undefined && amountIn > spendableIn

  const priceImpactBps = useMemo(() => {
    if (!amountIn || !expectedOut || !reserveIn || !reserveOut || reserveIn === 0n) return undefined
    const spotOut = (amountIn * reserveOut) / reserveIn
    if (spotOut === 0n || expectedOut >= spotOut) return 0n
    return ((spotOut - expectedOut) * 10000n) / spotOut
  }, [amountIn, expectedOut, reserveIn, reserveOut])

  function refresh() {
    balIn.refetch()
    balOut.refetch()
    userNativeBal.refetch()
    allowIn.refetch()
    reservesRead.refetch()
    amountsRead.refetch()
    indexerPair.refetch()
    indexerTrades.refetch()
    indexerVolume.refetch()
  }

  async function handleApprove() {
    if (!amountIn) return
    await tx.run(
      {
        address: tokenIn.address as Address,
        abi: erc20Abi,
        functionName: 'approve',
        args: [activeRouter, MAX_UINT],
      },
      refresh,
      'Approval confirmed. Now click Swap to complete the trade.',
    )
  }

  function swapRequest(): {
    address: Address
    abi: typeof routerAbi
    functionName: 'swapExactETHForTokens' | 'swapExactTokensForETH' | 'swapExactTokensForTokens'
    args: readonly unknown[]
    value: bigint
  } | null {
    if (!amountIn || minOut === undefined || !pairAddr || !address) return null
    const txDeadline = deadlineFromNow(deadline.minutes)
    if (tokenIn.native && !tokenOut.native) {
      return {
        address: activeRouter,
        abi: routerAbi,
        functionName: 'swapExactETHForTokens',
        args: [minOut, [activeWeth, swapPathOut as Address], address, txDeadline],
        value: amountIn,
      }
    }
    if (!tokenIn.native && tokenOut.native) {
      return {
        address: activeRouter,
        abi: routerAbi,
        functionName: 'swapExactTokensForETH',
        args: [amountIn, minOut, [swapPathIn as Address, activeWeth], address, txDeadline],
        value: 0n,
      }
    }
    return {
      address: activeRouter,
      abi: routerAbi,
      functionName: 'swapExactTokensForTokens',
      args: [amountIn, minOut, [swapPathIn as Address, swapPathOut as Address], address, txDeadline],
      value: 0n,
    }
  }

  async function handleSwap() {
    if (slippageIssue || deadline.error) return
    const request = swapRequest()
    if (request) await tx.run(request, refresh)
  }

  async function handleHybridBatch() {
    const state = core.getState()
    const request = swapRequest()
    if (!state.ecdsaAddress || !state.mlPublicKeyHex || !publicClient || !address || !request) return
    setBatchStatus('Waiting for approval…')
    const approved = await requestApproval({
      action: 'Approve & swap',
      destination: request.address,
      amount: `${fmtUnits(amountIn ?? 0n, tokenIn.decimals)} ${tokenIn.symbol}`,
      fee: 'Estimated at send time',
      approval: { token: tokenIn.symbol, spender: activeRouter, amount: 'Unlimited', unlimited: true },
      notes: ['Approval and swap are batched into one UserOperation.'],
    })
    if (!approved) {
      setBatchStatus('Approve & swap rejected.')
      return
    }
    setBatchStatus('Signing approve + swap in one UserOperation…')
    try {
      const approveData = encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [activeRouter, MAX_UINT],
      })
      const swapData = encodeFunctionData(request as any)
      const { hash, userOpHash } = await buildAndSendUserOperation({
        client: publicClient,
        account: address as Address,
        factory: ADDR.hybridFactory!,
        entryPoint: ADDR.entryPointV07!,
        ecdsaOwner: state.ecdsaAddress as Address,
        mlPublicKey: state.mlPublicKeyHex as Hex,
        target: address as Address,
        value: 0n,
        data: '0x',
        calls: [
          { target: tokenIn.address as Address, value: 0n, data: approveData },
          { target: request.address, value: request.value, data: swapData },
        ],
      })
      setBatchStatus('Waiting for a block (~12s)…')
      const receipt = await waitForReceipt(hash, userOpHash)
      setBatchStatus(receipt.success ? 'Approve + swap confirmed.' : receipt.reason ? `Approve + swap reverted: ${receipt.reason}` : 'Approve + swap reverted.')
      refresh()
    } catch (cause) {
      setBatchStatus(cause instanceof Error ? cause.message : 'Batched swap failed.')
    }
  }

  const statsPair = pairDex === 'liber' ? indexerPair.data : undefined
  const recentSwaps: any[] = pairDex === 'liber' ? indexerTrades.data?.trades ?? [] : []
  const symFor = (addr: string | undefined): string => {
    if (!addr) return '?'
    const a = addr.toLowerCase()
    if (a === ADDR.weth.toLowerCase()) return 'QMS'
    return tokenOptions.find((o) => o.address === a)?.symbol ?? shortAddr(a)
  }
  const decFor = (addr: string | undefined): number => {
    if (!addr) return 18
    return tokenOptions.find((o) => o.address === addr.toLowerCase())?.decimals ?? 18
  }
  const volume0Sym = symFor(statsPair?.token0)
  const volume1Sym = symFor(statsPair?.token1)
  const reserveInText = statsPair
    ? token0 === swapPathIn.toLowerCase()
      ? statsPair.reserve0_formatted ?? statsPair.reserve0 ?? '-'
      : statsPair.reserve1_formatted ?? statsPair.reserve1 ?? '-'
    : fmtUnits(reserveIn, tokenIn.decimals)
  const reserveOutText = statsPair
    ? token0 === swapPathOut.toLowerCase()
      ? statsPair.reserve0_formatted ?? statsPair.reserve0 ?? '-'
      : statsPair.reserve1_formatted ?? statsPair.reserve1 ?? '-'
    : fmtUnits(reserveOut, tokenOut.decimals)

  return (
    <div className={`dex-layout${SHOW_QWAP_UI ? '' : ' solo'}`}>
      <div className={`dex-top${SHOW_QWAP_UI ? '' : ' solo'}`}>
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', margin: 0 }}>
          <h2 style={{ margin: 0 }}>Swap</h2>
          {!tokenSearchOpen && (
            <button type="button" className="btn btn-ghost" onClick={() => setTokenSearchOpen(true)}>
              <Search size={15} /> Search token
            </button>
          )}
        </div>

        {tokenSearchOpen && (
          <div className="token-search">
            <div className="token-search-bar">
              <Search size={15} aria-hidden="true" />
              <input
                className="input grow"
                autoFocus
                aria-label="Search token by name or contract address"
                placeholder="Search by token name or contract address"
                value={tokenQuery}
                onChange={(e) => setTokenQuery(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-ghost icon-btn"
                aria-label="Close token search"
                title="Close search"
                onClick={() => {
                  setTokenSearchOpen(false)
                  setTokenQuery('')
                }}
              >
                <X size={15} />
              </button>
            </div>
            {tokenQuery.trim() && (
              <div className="token-search-results">
                {tokenSearchResults.length === 0 && (
                  <div className="muted small" style={{ padding: '10px 12px' }}>No tokens found.</div>
                )}
                {tokenSearchResults.map((o) => (
                  <div className="token-search-result" key={o.address}>
                    <TokenAvatar address={o.address} symbol={o.symbol} size={24} />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>
                        {o.symbol}
                        {(o.source === 'launched' || o.source === 'manual' || (SHOW_QWAP_UI && o.source === 'qwap')) && (
                          <span className="muted small" style={{ marginLeft: 6, fontWeight: 500 }}>
                            {o.source === 'launched' ? 'Launched' : o.source === 'manual' ? 'Custom' : 'QWAP'}
                          </span>
                        )}
                      </div>
                      <div className="muted small numbers">
                        {o.name ? `${o.name} · ` : ''}
                        {shortAddr(o.address)}
                      </div>
                    </div>
                    <button type="button" className="btn btn-ghost" onClick={() => pickSearchResult(o.address, 'in')}>
                      From
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => pickSearchResult(o.address, 'out')}>
                      To
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <label className="field-label">From</label>
        <div className="row">
          <input
            className="input grow numbers"
            inputMode="decimal"
            placeholder="0.0"
            value={amountStr}
            onChange={(e) => setAmountStr(e.target.value)}
          />
          {amountStr.trim() && amountIn === null && (
            <p className="error-text small">Enter a valid positive amount with at most {tokenIn.decimals} decimals.</p>
          )}
          {isConnected && spendableIn !== undefined && (
            <button
              className="btn btn-ghost"
              disabled={spendableIn === 0n}
              onClick={() => setAmountStr(formatUnits(spendableIn, tokenIn.decimals))}
            >
              Max
            </button>
          )}
          <TokenSelect options={uiTokenOptions} value={tokenIn.address} onChange={handleSelectIn} label="From token" />
        </div>
        <div className="muted small">
          Balance: {fmtUnitsShort(balInValue, tokenIn.decimals)} {tokenIn.symbol}
          <span className="numbers"> · {shortAddr(tokenIn.address)}</span>
          {tokenIn.native && <span> · 0.01 QMS reserved for gas</span>}
        </div>
        {insufficientBalance && (
          <div className="alert alert-error">
            Insufficient {tokenIn.symbol} balance. You have {fmtUnitsShort(balInValue, tokenIn.decimals)}{' '}
            {tokenIn.symbol}, but this swap needs {fmtUnitsShort(amountIn, tokenIn.decimals)} {tokenIn.symbol}.
          </div>
        )}
        {balInValue === 0n &&
          (tokenIn.address === ADDR.kusdc.toLowerCase() || tokenIn.address === ADDR.kusdt.toLowerCase()) && (
            <div className="small">
              <Link to="/faucet">Need {tokenIn.symbol}? Claim free test tokens</Link>
            </div>
          )}

        <div className="row center">
          <button
            className="btn btn-ghost"
            aria-label="Flip direction"
            title="Flip direction"
            onClick={() => {
              setInAddr(outAddr)
              setOutAddr(inAddr)
            }}
          >
            <ArrowUpDown size={16} /> Flip direction
          </button>
        </div>

        <label className="field-label">To (estimate)</label>
        <div className="row">
          <div className="input grow readonly-box numbers">
            {expectedOut !== undefined ? fmtUnitsShort(expectedOut, tokenOut.decimals, 8) : '-'}
          </div>
          <TokenSelect options={uiTokenOptions} value={tokenOut.address} onChange={handleSelectOut} label="To token" />
        </div>
        <div className="muted small">
          Balance: {fmtUnitsShort(balOutValue, tokenOut.decimals)} {tokenOut.symbol}
          <span className="numbers"> · {shortAddr(tokenOut.address)}</span>
        </div>

        <details className="advanced">
          <summary>Advanced settings</summary>
          <label className="field-label">Slippage tolerance (%)</label>
          <input className="input numbers" inputMode="decimal" value={slippageStr} onChange={(e) => setSlippageStr(e.target.value)} />
          {slippageIssue && <div className="alert alert-warn">{slippageIssue}</div>}

          <label className="field-label">Transaction deadline (minutes)</label>
          <input className="input numbers" inputMode="numeric" value={deadlineStr} onChange={(e) => setDeadlineStr(e.target.value)} />
          {deadline.error && <div className="alert alert-warn">{deadline.error}</div>}
          <div className="muted small">
            The swap must be mined within this window from the moment you confirm it in your wallet.
          </div>

          <label className="field-label">Add any ERC-20 by address</label>
          <div className="row">
            <input
              className="input grow numbers"
              placeholder="0x… token address"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
            />
            <button className="btn btn-secondary" onClick={addCustomToken}>
              Add token
            </button>
          </div>
          {customError && <div className="alert alert-warn">{customError}</div>}
        </details>

        {pairLookupDone && !pairAddr && (inSuggestions.length > 0 || outSuggestions.length > 0) && (
          <div className="alert alert-warn">
            <div>
              No direct pool for {tokenIn.symbol}/{tokenOut.symbol}. Multi-hop routing is disabled, so choose a
              token that shares a direct pool:
            </div>
            {inSuggestions.length > 0 && (
              <div className="row" style={{ flexWrap: 'wrap', marginTop: 6 }}>
                <span className="muted small">Paired with {tokenIn.symbol}:</span>
                {inSuggestions.map((a) => (
                  <button key={a} type="button" className="token-chip" title={a} onClick={() => setOutAddr(a)}>
                    {symFor(a)}
                  </button>
                ))}
              </div>
            )}
            {outSuggestions.length > 0 && (
              <div className="row" style={{ flexWrap: 'wrap', marginTop: 6 }}>
                <span className="muted small">Paired with {tokenOut.symbol}:</span>
                {outSuggestions.map((a) => (
                  <button key={a} type="button" className="token-chip" title={a} onClick={() => setInAddr(a)}>
                    {symFor(a)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {pairLookupDone && !pairAddr && detectedForIn.length === 0 && detectedForOut.length === 0 && (
          <div className="alert alert-warn">
            No pool found for {tokenIn.symbol}/{tokenOut.symbol} on QMS.{' '}
            <Link to={`/liquidity?tokenA=${inAddr}&tokenB=${outAddr}`}>Add liquidity</Link> to create one.
          </div>
        )}
        {amountsRead.isError && amountIn && pairAddr && (
          <div className="alert alert-warn">Could not quote this amount for the selected pair. Try a smaller amount.</div>
        )}

        <div className="kv">
          <span>Minimum received</span>
          <b>{minOut !== undefined ? `${fmtUnitsShort(minOut, tokenOut.decimals, 8)} ${tokenOut.symbol}` : '-'}</b>
        </div>
        <div className="kv">
          <span>Price impact</span>
          <b className={priceImpactBps !== undefined && priceImpactBps > 300n ? 'warn-text' : ''}>
            {priceImpactBps !== undefined ? fmtRatioBps(priceImpactBps) : '-'}
          </b>
        </div>
        <div className="kv">
          <span>Allowance to Router</span>
          <b>{tokenIn.native ? '—' : allowanceIn !== undefined ? (allowanceIn >= MAX_UINT / 2n ? 'Unlimited' : fmtUnitsShort(allowanceIn, tokenIn.decimals)) : '-'}</b>
        </div>
        <div className="kv">
          <span>Transaction deadline</span>
          <b>{deadline.error ? 'Invalid' : `${deadline.minutes} minutes`}</b>
        </div>

        {priceImpactBps !== undefined && priceImpactBps > 300n && (
          <div className="alert alert-warn">High price impact. A large swap can lose value because the price moves.</div>
        )}

        {!isConnected && <div className="alert">Connect your wallet first to swap.</div>}
        {isConnected && needsApprove && (
          <>
            <button className="btn btn-secondary full" onClick={handleApprove} disabled={tx.state.status === 'preparing' || tx.state.status === 'signing' || tx.state.status === 'pending'}>
              Approve {tokenIn.symbol} to Router (one time)
            </button>
            <div className="muted small">
              Approval is a separate transaction. After it confirms, click Swap below to complete the trade.
            </div>
            {connector?.id === 'liberWallet' && (
              <>
                <button
                  className="btn btn-primary full"
                  disabled={!amountIn || expectedOut === undefined || !pairAddr || insufficientBalance || !!slippageIssue || !!deadline.error}
                  onClick={() => void handleHybridBatch()}
                >
                  Approve &amp; Swap in one UserOperation
                </button>
                {batchStatus && <p className="muted small">{batchStatus}</p>}
              </>
            )}
          </>
        )}
        <button
          className="btn btn-primary full"
          disabled={!isConnected || !amountIn || expectedOut === undefined || needsApprove || !pairAddr || insufficientBalance || !!slippageIssue || !!deadline.error}
          onClick={handleSwap}
        >
          Swap {tokenIn.symbol} to {tokenOut.symbol}
        </button>
        <TxStatus state={tx.state} />
      </section>

      {SHOW_QWAP_UI && (
        <QwapPoolsPanel
          onTrade={(from, to) => {
            setInAddr(from)
            setOutAddr(to)
          }}
        />
      )}
      </div>

      <div className="stack">
        <section className="card">
          <h2>Price Chart</h2>
          {SHOW_QWAP_UI && pairDex === 'qwap' ? (
            <p className="muted">Chart unavailable for external QWAP pools. Swaps still route through the QWAP router.</p>
          ) : (
            <PairMiniChart pairAddr={pairAddr} />
          )}
        </section>

        <section className="card">
          <h2>Pool Stats</h2>
        <div className="kv">
          <span>Pair</span>
          <b className="numbers">
            {pairAddr ? (
              <a href={explorerAddress(pairAddr)} target="_blank" rel="noreferrer">
                {shortAddr(pairAddr)}
              </a>
            ) : (
              'none for this pair'
            )}
          </b>
        </div>
        <div className="kv">
          <span>Venue</span>
          <b>{SHOW_QWAP_UI && pairDex === 'qwap' ? 'QWAP' : pairDex === 'liber' ? 'LiberSwap' : '-'}</b>
        </div>
        <div className="kv">
          <span>{tokenIn.symbol} reserve</span>
          <b>{pairAddr ? reserveInText : '-'}</b>
        </div>
        <div className="kv">
          <span>{tokenOut.symbol} reserve</span>
          <b>{pairAddr ? reserveOutText : '-'}</b>
        </div>
        <div className="kv">
          <span>{volume0Sym} volume (all-time)</span>
          <b>{pairDex === 'liber' && indexerVolume.data ? `${indexerVolume.data.volume_token0_formatted ?? indexerVolume.data.volume_token0_raw} · ${indexerVolume.data.swap_count} swaps` : SHOW_QWAP_UI && pairDex === 'qwap' ? 'External venue (not indexed)' : pairAddr ? 'Market data unavailable' : '-'}</b>
        </div>
        <div className="kv">
          <span>{volume1Sym} volume (all-time)</span>
          <b>{pairDex === 'liber' && indexerVolume.data ? `${indexerVolume.data.volume_token1_formatted ?? indexerVolume.data.volume_token1_raw}` : SHOW_QWAP_UI && pairDex === 'qwap' ? 'External venue (not indexed)' : '-'}</b>
        </div>
        <div className="muted small">Indexed volume counts both sides of each swap.</div>
        <h3>Recent swaps</h3>
        {!pairAddr ? (
          <div className="empty-state">
            <b>No pool for this pair yet</b>
            <span>Pick tokens that share a direct pool above, or create the pool by adding liquidity.</span>
            <Link className="btn btn-secondary" to={`/liquidity?tokenA=${inAddr}&tokenB=${outAddr}`}>Add liquidity</Link>
          </div>
        ) : SHOW_QWAP_UI && pairDex === 'qwap' ? (
          <p className="muted">QWAP pools are external. Recent swaps are only indexed for LiberSwap pools.</p>
        ) : recentSwaps.length === 0 ? (
          <div className="empty-state">
            <b>No swaps yet for this pair</b>
            <span>Be the first to trade it — swaps will be listed here as they happen.</span>
          </div>
        ) : (
          <div className="list">
            {recentSwaps.map((s: any, i: number) => {
              const inSym = symFor(s.token_in)
              const outSym = symFor(s.token_out)
              return (
                <div key={`${s.tx_hash}-${s.log_index ?? i}`} className="list-row numbers">
                  <span>Block {s.block_number}</span>
                  <span>{fmtUnitsShort(bigOrZero(s.amount_in_raw), decFor(s.token_in), 6)} {inSym}</span>
                  <span>→ {fmtUnitsShort(bigOrZero(s.amount_out_raw), decFor(s.token_out), 6)} {outSym}</span>
                  <a href={explorerTx(s.tx_hash)} target="_blank" rel="noreferrer">Tx</a>
                </div>
              )
            })}
          </div>
        )}
        </section>
      </div>
    </div>
  )
}
