import { useEffect, useMemo, useState } from 'react'
import { formatUnits, isAddress, parseUnits, zeroAddress, type Address } from 'viem'
import { useAccount, useBalance, useReadContract, useReadContracts } from 'wagmi'
import { useSearchParams } from 'react-router-dom'
import { ADDR, LEGACY_STABLES, STABLE } from '../lib/addresses'
import { erc20Abi, factoryAbi, launchFactoryAbi, pairAbi, routerAbi } from '../lib/abis'
import { QWAP_FACTORY, QWAP_ROUTER, QWAP_TOKEN_ADDRESSES, QWAP_TOKEN_MAP, QWAP_WETH } from '../lib/qwap'
import { fmtUnits, fmtUnitsShort, deadlineFromNow, parseDeadlineMinutes, parsePercentToBps, slippageError, spendableBalance } from '../lib/format'
import { useTx } from '../lib/useTx'
import { useIndexer } from '../lib/useIndexer'
import { explorerAddress } from '../lib/chain'
import TxStatus from '../components/TxStatus'
import TokenSelect from '../components/TokenSelect'
import { SHOW_QWAP_UI } from '../lib/ui'
import { displaySymbol } from '../lib/pairs'

const MAX_UINT = (1n << 256n) - 1n
const EXCLUDED = new Set([...LEGACY_STABLES, '0xb5d815a19847c039584e11f9e8f81fdb56abc260'])

type TokenOpt = {
  address: string
  symbol: string
  decimals: number
  source: 'builtin' | 'indexer' | 'launched' | 'manual' | 'qwap'
  native?: boolean
}

const BUILTINS: { symbol: string; address: Address; decimals: number; native?: boolean }[] = [
  ...(STABLE.lusd ? [{ symbol: 'LiberUSD', address: STABLE.lusd, decimals: 18 }] : []),
  { symbol: 'kUSDC', address: ADDR.kusdc, decimals: 18 },
  { symbol: 'kUSDT', address: ADDR.kusdt, decimals: 18 },
  { symbol: 'QMS', address: ADDR.weth, decimals: 18, native: true },
]

function tryParse(str: string, decimals: number): bigint | null {
  try {
    if (!str.trim()) return null
    const v = parseUnits(str.trim(), decimals)
    return v > 0n ? v : null
  } catch {
    return null
  }
}

function shortAddr(a: string) {
  return a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a
}

export default function LiquidityPage() {
  const { address, isConnected } = useAccount()
  const [searchParams] = useSearchParams()
  const paramAddr = (key: string): string | undefined => {
    const v = searchParams.get(key)?.trim()
    return v && isAddress(v) ? v.toLowerCase() : undefined
  }
  const [addrA, setAddrA] = useState<string>(paramAddr('tokenA') ?? ADDR.kusdc.toLowerCase())
  const [addrB, setAddrB] = useState<string>(paramAddr('tokenB') ?? ADDR.kusdt.toLowerCase())
  const [amountA, setAmountA] = useState('')
  const [amountB, setAmountB] = useState('')
  const [slippageStr, setSlippageStr] = useState('0.5')
  const [deadlineStr, setDeadlineStr] = useState('20')
  const [lpStr, setLpStr] = useState('')

  useEffect(() => {
    const a = paramAddr('tokenA')
    const b = paramAddr('tokenB')
    if (a) setAddrA(a)
    if (b) setAddrB(b)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams.toString()])

  const approveTx = useTx()
  const addTx = useTx()
  const approveLpTx = useTx()
  const removeTx = useTx()

  // ---- Token sources: builtins + launch factory + indexer ----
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
      ...(indexerTokens
        .map((t) => (t?.address && isAddress(t.address) ? String(t.address).toLowerCase() : undefined))
        .filter(Boolean) as string[]),
      addrA,
      addrB,
    ]
    return Array.from(
      new Set(raw.filter((a) => a && isAddress(a) && (!EXCLUDED.has(a) || a === addrA || a === addrB))),
    ).slice(0, 200)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indexerTokensQ.dataUpdatedAt, launchedAddrs.join(','), addrA, addrB])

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
      return {
        address: a,
        symbol: displaySymbol(a, qwapTok?.symbol || onChainSym || idxTok?.symbol || builtin?.symbol || shortAddr(a)),
        decimals:
          qwapTok?.decimals ??
          (onChainDec !== undefined && !Number.isNaN(onChainDec)
            ? onChainDec
            : typeof idxTok?.decimals === 'number'
              ? idxTok.decimals
              : builtin?.decimals ?? 18),
        source: qwapTok ? 'qwap' : builtin ? 'builtin' : launchedAddrs.includes(a) ? 'launched' : idxTok ? 'indexer' : 'manual',
        native: isQms,
      } as TokenOpt
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allAddrs.join(','), metaResults.length, indexerTokensQ.dataUpdatedAt, launchedAddrs.join(',')])

  const uiTokenOptions = useMemo(
    () =>
      SHOW_QWAP_UI
        ? tokenOptions
        : tokenOptions.filter(
            (o) =>
              o.source !== 'qwap' ||
              o.address === addrA.toLowerCase() ||
              o.address === addrB.toLowerCase(),
          ),
    [tokenOptions, addrA, addrB],
  )

  function optOf(addr: string): TokenOpt {
    return (
      tokenOptions.find((o) => o.address === addr) ?? {
        address: addr,
        symbol: displaySymbol(addr, shortAddr(addr)),
        decimals: 18,
        source: 'manual',
        native: addr === ADDR.weth.toLowerCase(),
      }
    )
  }
  const tokenA = optOf(addrA)
  const tokenB = optOf(addrB)

  function handleSelectA(v: string) {
    if (v === addrB) setAddrB(addrA)
    setAddrA(v)
  }
  function handleSelectB(v: string) {
    if (v === addrA) setAddrA(addrB)
    setAddrB(v)
  }

  // ---- Pair + reserves (LiberSwap first, then QWAP) ----
  const qwapAddrA = (tokenA.native ? QWAP_WETH : tokenA.address).toLowerCase()
  const qwapAddrB = (tokenB.native ? QWAP_WETH : tokenB.address).toLowerCase()
  const liberPairRead = useReadContract({
    address: ADDR.factory,
    abi: factoryAbi,
    functionName: 'getPair',
    args: addrA !== addrB ? [addrA as Address, addrB as Address] : undefined,
    query: { enabled: addrA !== addrB },
  } as any)
  const qwapPairRead = useReadContract({
    address: QWAP_FACTORY,
    abi: factoryAbi,
    functionName: 'getPair',
    args: qwapAddrA !== qwapAddrB ? [qwapAddrA as Address, qwapAddrB as Address] : undefined,
    query: { enabled: qwapAddrA !== qwapAddrB },
  } as any)
  const zero = zeroAddress.toLowerCase()
  const liberPairAddr =
    liberPairRead.data && String(liberPairRead.data).toLowerCase() !== zero
      ? String(liberPairRead.data).toLowerCase()
      : undefined
  const qwapPairAddr =
    qwapPairRead.data && String(qwapPairRead.data).toLowerCase() !== zero
      ? String(qwapPairRead.data).toLowerCase()
      : undefined
  const pairDex: 'liber' | 'qwap' | undefined = liberPairAddr ? 'liber' : qwapPairAddr ? 'qwap' : undefined
  const pairAddr = pairDex === 'liber' ? liberPairAddr : pairDex === 'qwap' ? qwapPairAddr : undefined
  const activeRouter = pairDex === 'qwap' ? QWAP_ROUTER : ADDR.router
  const pairLookupDone = liberPairRead.isSuccess && qwapPairRead.isSuccess
  const pairTokenA = (pairDex === 'qwap' && tokenA.native ? QWAP_WETH : tokenA.address).toLowerCase()
  const pairTokenB = (pairDex === 'qwap' && tokenB.native ? QWAP_WETH : tokenB.address).toLowerCase()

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
  const lpBal = useReadContract({
    address: pairAddr as Address | undefined,
    abi: pairAbi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address && !!pairAddr },
  } as any)
  const lpAllow = useReadContract({
    address: pairAddr as Address | undefined,
    abi: pairAbi,
    functionName: 'allowance',
    args: [address ?? zeroAddress, activeRouter],
    query: { enabled: !!address && !!pairAddr },
  } as any)
  const lpTotal = useReadContract({
    address: pairAddr as Address | undefined,
    abi: pairAbi,
    functionName: 'totalSupply',
    query: { enabled: !!pairAddr },
  } as any)

  const reserves = reservesRead.data as unknown as [bigint, bigint, number] | undefined
  const token0 = (token0Read.data as string | undefined)?.toLowerCase()
  const reserveA =
    reserves && token0 ? (pairTokenA === token0 ? reserves[0] : reserves[1]) : undefined
  const reserveB =
    reserves && token0 ? (pairTokenB === token0 ? reserves[0] : reserves[1]) : undefined

  // ---- Balances + allowances ----
  const balARead = useReadContract({
    address: tokenA.address as Address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address },
  } as any)
  const balBRead = useReadContract({
    address: tokenB.address as Address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address },
  } as any)
  const allowARead = useReadContract({
    address: tokenA.address as Address,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [address ?? zeroAddress, activeRouter],
    query: { enabled: !!address },
  } as any)
  const allowBRead = useReadContract({
    address: tokenB.address as Address,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [address ?? zeroAddress, activeRouter],
    query: { enabled: !!address },
  } as any)
  const userNativeBal = useBalance({ address, query: { enabled: !!address } })

  const balA = tokenA.native ? userNativeBal.data?.value : (balARead.data as bigint | undefined)
  const balB = tokenB.native ? userNativeBal.data?.value : (balBRead.data as bigint | undefined)
  const spendableA = spendableBalance(balA, !!tokenA.native)
  const spendableB = spendableBalance(balB, !!tokenB.native)
  const allowA = allowARead.data as bigint | undefined
  const allowB = allowBRead.data as bigint | undefined
  const allowanceText = (value: bigint | undefined, decimals: number): string =>
    value === undefined ? '-' : value >= MAX_UINT / 2n ? 'Unlimited' : fmtUnitsShort(value, decimals)

  // ---- Amounts ----
  const amountABig = tryParse(amountA, tokenA.decimals)
  const amountBBig = tryParse(amountB, tokenB.decimals)
  const slippageBps = parsePercentToBps(slippageStr)
  const slippageIssue = slippageError(slippageStr)
  const deadline = parseDeadlineMinutes(deadlineStr)

  const used = useMemo(() => {
    if (!amountABig || !amountBBig) return null
    if (!reserveA || !reserveB || reserveA === 0n || reserveB === 0n) {
      return { usedA: amountABig, usedB: amountBBig }
    }
    const optimalB = (amountABig * reserveB) / reserveA
    if (optimalB <= amountBBig) return { usedA: amountABig, usedB: optimalB }
    const optimalA = (amountBBig * reserveA) / reserveB
    return { usedA: optimalA, usedB: amountBBig }
  }, [amountABig, amountBBig, reserveA, reserveB])

  const minA = used ? (used.usedA * (10000n - slippageBps)) / 10000n : 0n
  const minB = used ? (used.usedB * (10000n - slippageBps)) / 10000n : 0n

  // Native input sends the full typed value in msg.value, so validate the typed
  // amount. ERC-20 inputs only pull the pool-optimal amount, so validate `used`.
  const needA: bigint | null = used ? (tokenA.native ? amountABig : used.usedA) : null
  const needB: bigint | null = used ? (tokenB.native ? amountBBig : used.usedB) : null
  const insufficientA = needA !== null && spendableA !== undefined && needA > spendableA
  const insufficientB = needB !== null && spendableB !== undefined && needB > spendableB
  const zeroLiquidity = used !== null && (used.usedA === 0n || used.usedB === 0n)

  const lpBig = tryParse(lpStr, 18)
  const lpBalance = lpBal.data as bigint | undefined
  const lpAllowance = lpAllow.data as bigint | undefined
  const lpTotalSupply = lpTotal.data as bigint | undefined
  const estRemoveA =
    lpBig && lpTotalSupply && reserveA && lpTotalSupply > 0n ? (lpBig * reserveA) / lpTotalSupply : undefined
  const estRemoveB =
    lpBig && lpTotalSupply && reserveB && lpTotalSupply > 0n ? (lpBig * reserveB) / lpTotalSupply : undefined
  const minRemoveA =
    estRemoveA !== undefined ? (estRemoveA * (10000n - slippageBps)) / 10000n : 0n
  const minRemoveB =
    estRemoveB !== undefined ? (estRemoveB * (10000n - slippageBps)) / 10000n : 0n

  const needsApproveA = !tokenA.native && amountABig !== null && (allowA ?? 0n) < amountABig
  const needsApproveB = !tokenB.native && amountBBig !== null && (allowB ?? 0n) < amountBBig
  const needsLpApprove = lpBig !== null && (lpAllowance ?? 0n) < lpBig
  const insufficientLp = lpBig !== null && lpBalance !== undefined && lpBig > lpBalance

  function refresh() {
    balARead.refetch()
    balBRead.refetch()
    allowARead.refetch()
    allowBRead.refetch()
    userNativeBal.refetch()
    lpBal.refetch()
    lpAllow.refetch()
    lpTotal.refetch()
    reservesRead.refetch()
    liberPairRead.refetch()
    qwapPairRead.refetch()
  }

  async function approveSide(which: 'A' | 'B'): Promise<boolean> {
    const token = which === 'A' ? tokenA : tokenB
    const amount = which === 'A' ? amountABig : amountBBig
    if (!amount || token.native) return true
    return approveTx.run(
      { address: token.address as Address, abi: erc20Abi, functionName: 'approve', args: [activeRouter, amount] },
      refresh,
    )
  }

  async function handleApproveBoth() {
    if (needsApproveA) {
      const ok = await approveSide('A')
      if (!ok) return
    }
    if (needsApproveB) {
      await approveSide('B')
    }
  }

  async function handleAdd() {
    if (!amountABig || !amountBBig || !address || !pairLookupDone || insufficientA || insufficientB || zeroLiquidity) return
    if (slippageIssue || deadline.error) return
    const txDeadline = deadlineFromNow(deadline.minutes)
    if (tokenA.native && !tokenB.native) {
      await addTx.run(
        {
          address: activeRouter,
          abi: routerAbi,
          functionName: 'addLiquidityETH',
          args: [tokenB.address as Address, amountBBig, minB, minA, address, txDeadline],
          value: amountABig,
        },
        refresh,
      )
    } else if (!tokenA.native && tokenB.native) {
      await addTx.run(
        {
          address: activeRouter,
          abi: routerAbi,
          functionName: 'addLiquidityETH',
          args: [tokenA.address as Address, amountABig, minA, minB, address, txDeadline],
          value: amountBBig,
        },
        refresh,
      )
    } else {
      await addTx.run(
        {
          address: activeRouter,
          abi: routerAbi,
          functionName: 'addLiquidity',
          args: [tokenA.address as Address, tokenB.address as Address, amountABig, amountBBig, minA, minB, address, txDeadline],
        },
        refresh,
      )
    }
  }

  async function handleApproveLp() {
    if (!lpBig || !pairAddr) return
    await approveLpTx.run(
      { address: pairAddr as Address, abi: erc20Abi, functionName: 'approve', args: [activeRouter, lpBig] },
      refresh,
    )
  }

  async function handleRemove() {
    if (!lpBig || !address || insufficientLp) return
    if (slippageIssue || deadline.error) return
    const txDeadline = deadlineFromNow(deadline.minutes)
    if (tokenA.native && !tokenB.native) {
      await removeTx.run(
        {
          address: activeRouter,
          abi: routerAbi,
          functionName: 'removeLiquidityETH',
          args: [tokenB.address as Address, lpBig, minRemoveB, minRemoveA, address, txDeadline],
        },
        refresh,
      )
    } else if (!tokenA.native && tokenB.native) {
      await removeTx.run(
        {
          address: activeRouter,
          abi: routerAbi,
          functionName: 'removeLiquidityETH',
          args: [tokenA.address as Address, lpBig, minRemoveA, minRemoveB, address, txDeadline],
        },
        refresh,
      )
    } else {
      await removeTx.run(
        {
          address: activeRouter,
          abi: routerAbi,
          functionName: 'removeLiquidity',
          args: [tokenA.address as Address, tokenB.address as Address, lpBig, minRemoveA, minRemoveB, address, txDeadline],
        },
        refresh,
      )
    }
  }

  function setPercent(pct: number) {
    if (!lpBalance) return
    const amt = (lpBalance * BigInt(pct)) / 100n
    setLpStr(formatUnits(amt, 18))
  }

  function setMaxA() {
    if (spendableA !== undefined) setAmountA(formatUnits(spendableA, tokenA.decimals))
  }

  function setMaxB() {
    if (spendableB !== undefined) setAmountB(formatUnits(spendableB, tokenB.decimals))
  }

  const busy =
    approveTx.state.status === 'preparing' ||
    approveTx.state.status === 'signing' ||
    approveTx.state.status === 'pending' ||
    addTx.state.status === 'preparing' ||
    addTx.state.status === 'signing' ||
    addTx.state.status === 'pending'

  const removeBusy =
    approveLpTx.state.status === 'preparing' ||
    approveLpTx.state.status === 'signing' ||
    approveLpTx.state.status === 'pending' ||
    removeTx.state.status === 'preparing' ||
    removeTx.state.status === 'signing' ||
    removeTx.state.status === 'pending'

  return (
    <div className="page-grid">
      <section className="card">
        <h2>Add Liquidity</h2>

        <label className="field-label">{tokenA.symbol}</label>
        <div className="row">
          <input
            className="input grow numbers"
            inputMode="decimal"
            placeholder="0.0"
            value={amountA}
            onChange={(e) => setAmountA(e.target.value)}
          />
          {isConnected && spendableA !== undefined && (
            <button className="btn btn-ghost" disabled={spendableA === 0n} onClick={setMaxA}>
              Max
            </button>
          )}
          <TokenSelect options={uiTokenOptions} value={addrA} onChange={handleSelectA} label="Token A" />
        </div>
        <div className="muted small">
          Balance: {fmtUnitsShort(balA, tokenA.decimals)} {tokenA.symbol}
          {!tokenA.native && <> · Allowance: {allowanceText(allowA, tokenA.decimals)}</>}
          {tokenA.native && <span> · 0.01 QMS reserved for gas</span>}
        </div>
        {insufficientA && (
          <div className="alert alert-error">
            Insufficient {tokenA.symbol} balance. You have {fmtUnitsShort(balA, tokenA.decimals)} {tokenA.symbol},
            but this position needs {fmtUnitsShort(needA ?? undefined, tokenA.decimals)} {tokenA.symbol}.
          </div>
        )}

        <label className="field-label">{tokenB.symbol}</label>
        <div className="row">
          <input
            className="input grow numbers"
            inputMode="decimal"
            placeholder="0.0"
            value={amountB}
            onChange={(e) => setAmountB(e.target.value)}
          />
          {isConnected && spendableB !== undefined && (
            <button className="btn btn-ghost" disabled={spendableB === 0n} onClick={setMaxB}>
              Max
            </button>
          )}
          <TokenSelect options={uiTokenOptions} value={addrB} onChange={handleSelectB} label="Token B" />
        </div>
        <div className="muted small">
          Balance: {fmtUnitsShort(balB, tokenB.decimals)} {tokenB.symbol}
          {!tokenB.native && <> · Allowance: {allowanceText(allowB, tokenB.decimals)}</>}
          {tokenB.native && <span> · 0.01 QMS reserved for gas</span>}
        </div>
        {insufficientB && (
          <div className="alert alert-error">
            Insufficient {tokenB.symbol} balance. You have {fmtUnitsShort(balB, tokenB.decimals)} {tokenB.symbol},
            but this position needs {fmtUnitsShort(needB ?? undefined, tokenB.decimals)} {tokenB.symbol}.
          </div>
        )}

        <label className="field-label">Slippage tolerance (%)</label>
        <input className="input numbers" inputMode="decimal" value={slippageStr} onChange={(e) => setSlippageStr(e.target.value)} />
        {slippageIssue && <div className="alert alert-warn">{slippageIssue}</div>}

        <label className="field-label">Transaction deadline (minutes)</label>
        <input className="input numbers" inputMode="numeric" value={deadlineStr} onChange={(e) => setDeadlineStr(e.target.value)} />
        {deadline.error && <div className="alert alert-warn">{deadline.error}</div>}

        <div className="kv">
          <span>Pool</span>
          <b className="numbers">
            {pairAddr ? (
              <a href={explorerAddress(pairAddr)} target="_blank" rel="noreferrer">
                {shortAddr(pairAddr)}
              </a>
            ) : pairLookupDone ? (
              'new pool'
            ) : (
              'checking…'
            )}
          </b>
        </div>
        <div className="kv">
          <span>Venue</span>
          <b>{SHOW_QWAP_UI && pairDex === 'qwap' ? 'QWAP' : pairDex === 'liber' ? 'LiberSwap' : pairLookupDone ? 'LiberSwap (new pool)' : '-'}</b>
        </div>
        <div className="kv">
          <span>Reserves</span>
          <b>
            {pairAddr
              ? `${fmtUnits(reserveA, tokenA.decimals)} ${tokenA.symbol} / ${fmtUnits(reserveB, tokenB.decimals)} ${tokenB.symbol}`
              : '-'}
          </b>
        </div>
        {used && (
          <div className="kv">
            <span>Estimated used</span>
            <b>
              {fmtUnits(used.usedA, tokenA.decimals)} {tokenA.symbol} / {fmtUnits(used.usedB, tokenB.decimals)} {tokenB.symbol}
            </b>
          </div>
        )}
        <div className="kv">
          <span>Minimum</span>
          <b>
            {fmtUnitsShort(minA, tokenA.decimals, 8)} / {fmtUnitsShort(minB, tokenB.decimals, 8)}
          </b>
        </div>
        <div className="kv">
          <span>Transaction deadline</span>
          <b>{deadline.error ? 'Invalid' : `${deadline.minutes} minutes`}</b>
        </div>

        {pairLookupDone && !pairAddr && (
          <div className="alert alert-info">
            No pool exists yet for {tokenA.symbol}/{tokenB.symbol}. Adding liquidity will create a new
            LiberSwap pool and set its starting price from your deposit.
          </div>
        )}
        {zeroLiquidity && (
          <div className="alert alert-warn">
            This amount is too small for the current pool ratio. Increase both amounts.
          </div>
        )}
        {!isConnected && <div className="alert">Connect your wallet first.</div>}
        {(needsApproveA || needsApproveB) && (
          <button className="btn btn-secondary full" disabled={busy} onClick={handleApproveBoth}>
            Approve tokens
          </button>
        )}
        <TxStatus state={approveTx.state} />
        <button
          className="btn btn-primary full"
          disabled={
            !isConnected ||
            !amountABig ||
            !amountBBig ||
            !pairLookupDone ||
            needsApproveA ||
            needsApproveB ||
            insufficientA ||
            insufficientB ||
            zeroLiquidity ||
            !!slippageIssue ||
            !!deadline.error ||
            busy
          }
          onClick={handleAdd}
        >
          Add Liquidity
        </button>
        <TxStatus state={addTx.state} />
      </section>

      <section className="card">
        <h2>Remove Liquidity</h2>
        <div className="kv">
          <span>Pair</span>
          <b>
            {tokenA.symbol}
            {' / '}
            {tokenB.symbol}
          </b>
        </div>
        <div className="kv">
          <span>Your LP</span>
          <b>{fmtUnits(lpBalance, 18)}</b>
        </div>
        <div className="kv">
          <span>Total LP</span>
          <b>{fmtUnits(lpTotalSupply, 18)}</b>
        </div>

        <label className="field-label">LP amount</label>
        <input className="input numbers" inputMode="decimal" placeholder="0.0" value={lpStr} onChange={(e) => setLpStr(e.target.value)} />
        {insufficientLp && (
          <div className="alert alert-error">
            You only have {fmtUnits(lpBalance, 18)} LP tokens, but this removal needs {fmtUnits(lpBig ?? undefined, 18)} LP.
          </div>
        )}
        <div className="row">
          {[25, 50, 75, 100].map((p) => (
            <button key={p} className="btn btn-ghost" onClick={() => setPercent(p)}>
              {p}%
            </button>
          ))}
        </div>
        {estRemoveA !== undefined && estRemoveB !== undefined && (
          <>
            <div className="kv">
              <span>Estimated receive</span>
              <b>
                {fmtUnits(estRemoveA, tokenA.decimals)} {tokenA.symbol} / {fmtUnits(estRemoveB, tokenB.decimals)} {tokenB.symbol}
              </b>
            </div>
            <div className="kv">
              <span>Minimum receive</span>
              <b>
                {fmtUnitsShort(minRemoveA, tokenA.decimals, 8)} {tokenA.symbol} / {fmtUnitsShort(minRemoveB, tokenB.decimals, 8)} {tokenB.symbol}
              </b>
            </div>
          </>
        )}

        {!isConnected && <div className="alert">Connect your wallet first.</div>}
        {needsLpApprove && (
          <button className="btn btn-secondary full" disabled={removeBusy} onClick={handleApproveLp}>
            Approve LP to Router
          </button>
        )}
        <TxStatus state={approveLpTx.state} />
        <button
          className="btn btn-primary full"
          disabled={!isConnected || !lpBig || needsLpApprove || !pairAddr || insufficientLp || removeBusy || !!slippageIssue || !!deadline.error}
          onClick={handleRemove}
        >
          Remove Liquidity
        </button>
        <TxStatus state={removeTx.state} />
      </section>
    </div>
  )
}
