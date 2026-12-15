// On-chain market data adapter.
//
// The Rust indexer is the fastest way to serve long histories, but it is an
// optional deployment component. When VITE_INDEXER_URL is not configured the
// app builds its market view directly from QMS Testnet RPC plus the public
// QMSScan (Blockscout) API. The adapter mirrors the small subset of the
// indexer REST API that the frontend actually consumes.
import { createPublicClient, formatUnits, http, isAddress, parseAbi, type Address } from 'viem'
import { EXPLORER_URL, RPC_URL, qmsTestnet } from './chain'
import { ADDR, LEGACY_PAIRS, STABLE } from './addresses'
import { QWAP_TOKENS } from './qwap'
import { pow10, value18 } from './format'

const client = createPublicClient({
  chain: qmsTestnet,
  transport: http(RPC_URL, { batch: true, retryCount: 2 }),
})

const factoryReadAbi = parseAbi([
  'function allPairsLength() view returns (uint256)',
  'function allPairs(uint256 index) view returns (address)',
])

const pairReadAbi = parseAbi([
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
])

const tokenReadAbi = parseAbi([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
])

const launchReadAbi = parseAbi([
  'function launchedCount() view returns (uint256)',
  'function launchedTokens(uint256 index) view returns (address)',
])

const oracleReadAbi = parseAbi([
  'function latestPrice() view returns (uint256 price, uint256 updatedAt)',
])

const SWAP_TOPIC = '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822'
const MINT_TOPIC = '0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f'
const BURN_TOPIC = '0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496'

const STABLE_PRICE = 100_000_000n // $1 in 8 decimals, matching the indexer.
const ZERO = '0x0000000000000000000000000000000000000000'

type TokenMeta = {
  address: string
  name: string | null
  symbol: string | null
  decimals: number
  totalSupply: string | null
}

type PairBase = {
  pair: string
  token0: string
  token1: string
  reserve0: bigint
  reserve1: bigint
  reserveBlock: number
  dec0: number
  dec1: number
}

type RawLog = {
  blockNumber: number
  logIndex: number
  txHash: string
  timestamp: number
  topic0: string
  topics: (string | null)[]
  data: string
}

type SwapRow = {
  blockNumber: number
  logIndex: number
  txHash: string
  timestamp: number
  sender: string
  to: string
  amount0In: bigint
  amount1In: bigint
  amount0Out: bigint
  amount1Out: bigint
}

type LiquidityRow = {
  kind: 'add' | 'remove'
  blockNumber: number
  logIndex: number
  txHash: string
  timestamp: number
  sender: string
  to: string
  amount0: bigint
  amount1: bigint
}

type PairHistory = {
  logs: RawLog[]
  swaps: SwapRow[]
  liquidity: LiquidityRow[]
}

type PriceInfo = { price: bigint; source: string }

type PairContext = {
  pair: PairBase
  meta0: TokenMeta
  meta1: TokenMeta
  price0: PriceInfo | null
  price1: PriceInfo | null
  history: PairHistory
  createdAt: number | null
}

type MarketContext = {
  pairs: PairContext[]
  metas: Map<string, TokenMeta>
  prices: Map<string, PriceInfo>
  latestBlock: bigint
  latestTimestamp: number
}

const cache = new Map<string, { at: number; value: Promise<unknown> }>()
const tokenMetaCache = new Map<string, { at: number; value: TokenMeta }>()
const META_TTL = 5 * 60_000

function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && now - hit.at < ttlMs) return hit.value as Promise<T>
  const value = load()
  cache.set(key, { at: now, value })
  value.catch(() => {
    const current = cache.get(key)
    if (current?.value === value) cache.delete(key)
  })
  return value
}

function okResult(row: any): boolean {
  return row?.status === 'success'
}

async function multicall(contracts: any[]): Promise<any[]> {
  if (contracts.length === 0) return []
  const result = await client.multicall({ contracts, allowFailure: true } as any)
  return (result as any[]) ?? []
}

function toAddress(value: unknown): string {
  const raw = String(value ?? '').toLowerCase()
  return isAddress(raw) ? raw : ''
}

function safeDecimals(value: unknown, fallback = 18): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 && n <= 36 ? n : fallback
}

function safeTimestamp(value: string | undefined | null): number {
  if (!value) return 0
  const trimmed = value.replace(/\.(\d{3})\d*Z$/, '.$1Z')
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

function wordAt(data: string, index: number): bigint {
  const start = 2 + index * 64
  const hex = data.slice(start, start + 64)
  if (hex.length !== 64) return 0n
  try {
    return BigInt(`0x${hex}`)
  } catch {
    return 0n
  }
}

function topicAddress(topic: string | null | undefined): string {
  if (!topic || topic.length < 42) return ''
  return `0x${topic.slice(-40)}`.toLowerCase()
}

function format18(value: bigint): string {
  return formatUnits(value, 18)
}

function decimalRatioScaled18(
  numer: bigint,
  denom: bigint,
  decNumer: number,
  decDenom: number,
): bigint | null {
  if (denom === 0n) return null
  const exp = 18 + decDenom - decNumer
  if (exp >= 0) return (numer * pow10(exp)) / denom
  const den = denom * pow10(-exp)
  return den === 0n ? null : numer / den
}

function adjustedAmount(amount: bigint, decimals: number): bigint {
  return decimals <= 18 ? amount * pow10(18 - decimals) : amount / pow10(decimals - 18)
}

function derivePrice(
  knownPrice: bigint,
  knownReserve: bigint,
  knownDecimals: number,
  otherReserve: bigint,
  otherDecimals: number,
): bigint | null {
  const known = adjustedAmount(knownReserve, knownDecimals)
  const other = adjustedAmount(otherReserve, otherDecimals)
  if (other === 0n) return null
  return (knownPrice * known) / other
}

function spotPrice(pair: PairBase): bigint | null {
  return decimalRatioScaled18(pair.reserve1, pair.reserve0, pair.dec1, pair.dec0)
}

function swapPrice(swap: SwapRow, dec0: number, dec1: number): bigint | null {
  if (swap.amount0In > 0n && swap.amount1Out > 0n) {
    return decimalRatioScaled18(swap.amount1Out, swap.amount0In, dec1, dec0)
  }
  if (swap.amount1In > 0n && swap.amount0Out > 0n) {
    return decimalRatioScaled18(swap.amount1In, swap.amount0Out, dec1, dec0)
  }
  return null
}

function signedBps(current: bigint | null, reference: bigint | null): string | null {
  if (current === null || reference === null || reference === 0n) return null
  if (current >= reference) {
    return `+${((current - reference) * 10_000n) / reference}`
  }
  return `-${((reference - current) * 10_000n) / reference}`
}

function parseLimit(raw: string | null, fallback: number): number {
  if (raw === null || raw.trim() === '') return fallback
  const n = Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(1000, Math.max(1, Math.trunc(n)))
}

function timeframeSecs(raw: string | null): { label: string; secs: number } | null {
  const label = raw ?? '5m'
  const secs =
    label === '1m'
      ? 60
      : label === '5m'
        ? 300
        : label === '15m'
          ? 900
          : label === '1h'
            ? 3600
            : label === '4h'
              ? 14_400
              : label === '1d'
                ? 86_400
                : null
  return secs === null ? null : { label, secs }
}

async function loadLatestBlock(): Promise<{ number: bigint; timestamp: number }> {
  return cached('block:latest', 10_000, async () => {
    const block = await client.getBlock({ blockTag: 'latest' })
    return { number: block.number ?? 0n, timestamp: Number(block.timestamp) }
  })
}

async function loadPairAddresses(): Promise<string[]> {
  return cached('factory:pairs', 60_000, async () => {
    if (!ADDR.factory) return []
    const length = (await client.readContract({
      address: ADDR.factory,
      abi: factoryReadAbi,
      functionName: 'allPairsLength',
    })) as bigint
    const count = Math.min(500, Number(length))
    if (!Number.isFinite(count) || count <= 0) return []
    const rows = await multicall(
      Array.from({ length: count }, (_, i) => ({
        address: ADDR.factory,
        abi: factoryReadAbi,
        functionName: 'allPairs',
        args: [BigInt(i)],
      })),
    )
    return Array.from(
      new Set(
        rows
          .filter(okResult)
          .map((row) => toAddress(row.result))
          .filter((address) => address !== '' && address !== ZERO),
      ),
    )
  })
}

async function loadLaunchedTokens(): Promise<string[]> {
  return cached('launch:tokens', 60_000, async () => {
    if (!ADDR.launchFactory) return []
    try {
      const length = (await client.readContract({
        address: ADDR.launchFactory,
        abi: launchReadAbi,
        functionName: 'launchedCount',
      })) as bigint
      const count = Math.min(200, Number(length))
      if (!Number.isFinite(count) || count <= 0) return []
      const rows = await multicall(
        Array.from({ length: count }, (_, i) => ({
          address: ADDR.launchFactory,
          abi: launchReadAbi,
          functionName: 'launchedTokens',
          args: [BigInt(i)],
        })),
      )
      return rows
        .filter(okResult)
        .map((row) => toAddress(row.result))
        .filter((address) => address !== '' && address !== ZERO)
    } catch {
      return []
    }
  })
}

function knownTokenAddresses(): string[] {
  return [
    ADDR.kusdc,
    ADDR.kusdt,
    ADDR.weth,
    STABLE.lusd,
    ...QWAP_TOKENS.map((token) => token.address),
  ]
    .map((address) => String(address ?? '').toLowerCase())
    .filter((address) => isAddress(address) && address !== ZERO)
}

async function loadTokenMetas(addresses: string[]): Promise<Map<string, TokenMeta>> {
  const unique = Array.from(
    new Set(addresses.map((address) => address.toLowerCase()).filter((address) => isAddress(address))),
  )
  const now = Date.now()
  const out = new Map<string, TokenMeta>()
  const missing: string[] = []
  for (const address of unique) {
    const hit = tokenMetaCache.get(address)
    if (hit && now - hit.at < META_TTL) out.set(address, hit.value)
    else missing.push(address)
  }
  if (missing.length === 0) return out

  const rows = await multicall(
    missing.flatMap((address) => [
      { address: address as Address, abi: tokenReadAbi, functionName: 'name' },
      { address: address as Address, abi: tokenReadAbi, functionName: 'symbol' },
      { address: address as Address, abi: tokenReadAbi, functionName: 'decimals' },
      { address: address as Address, abi: tokenReadAbi, functionName: 'totalSupply' },
    ]),
  )

  missing.forEach((address, index) => {
    const name = rows[index * 4]
    const symbol = rows[index * 4 + 1]
    const decimals = rows[index * 4 + 2]
    const supply = rows[index * 4 + 3]
    const meta: TokenMeta = {
      address,
      name: okResult(name) && typeof name.result === 'string' ? name.result : null,
      symbol: okResult(symbol) && typeof symbol.result === 'string' ? symbol.result : null,
      decimals: okResult(decimals) ? safeDecimals(decimals.result) : 18,
      totalSupply: okResult(supply) ? String(supply.result) : null,
    }
    tokenMetaCache.set(address, { at: now, value: meta })
    out.set(address, meta)
  })
  return out
}

async function loadPairBases(): Promise<PairBase[]> {
  const addresses = await loadPairAddresses()
  const latest = await loadLatestBlock()
  return cached(`pairs:${addresses.join(',')}`, 12_000, async () => {
    const rows = await multicall(
      addresses.flatMap((pair) => [
        { address: pair as Address, abi: pairReadAbi, functionName: 'token0' },
        { address: pair as Address, abi: pairReadAbi, functionName: 'token1' },
        { address: pair as Address, abi: pairReadAbi, functionName: 'getReserves' },
      ]),
    )
    const bases: PairBase[] = []
    addresses.forEach((pair, index) => {
      const token0 = rows[index * 3]
      const token1 = rows[index * 3 + 1]
      const reserves = rows[index * 3 + 2]
      if (!okResult(token0) || !okResult(token1) || !okResult(reserves)) return
      const t0 = toAddress(token0.result)
      const t1 = toAddress(token1.result)
      if (!t0 || !t1 || t0 === ZERO || t1 === ZERO) return
      const values = reserves.result as readonly [bigint, bigint, number] | undefined
      bases.push({
        pair,
        token0: t0,
        token1: t1,
        reserve0: values?.[0] ?? 0n,
        reserve1: values?.[1] ?? 0n,
        reserveBlock: Number(latest.number),
        dec0: 18,
        dec1: 18,
      })
    })
    return bases
  })
}

async function readPairBase(pair: string): Promise<PairBase | null> {
  const rows = await multicall([
    { address: pair as Address, abi: pairReadAbi, functionName: 'token0' },
    { address: pair as Address, abi: pairReadAbi, functionName: 'token1' },
    { address: pair as Address, abi: pairReadAbi, functionName: 'getReserves' },
  ])
  if (!rows.every(okResult)) return null
  const token0 = toAddress(rows[0].result)
  const token1 = toAddress(rows[1].result)
  if (!token0 || !token1) return null
  const latest = await loadLatestBlock()
  const values = rows[2].result as readonly [bigint, bigint, number] | undefined
  return {
    pair,
    token0,
    token1,
    reserve0: values?.[0] ?? 0n,
    reserve1: values?.[1] ?? 0n,
    reserveBlock: Number(latest.number),
    dec0: 18,
    dec1: 18,
  }
}

async function fetchPairLogs(pair: string, maxPages = 8): Promise<RawLog[]> {
  const base = `${EXPLORER_URL}/api/v2/addresses/${pair}/logs`
  const out: RawLog[] = []
  let url = base

  // Newest-first pages. The market screens use a shallow scan so that one noisy
  // pool cannot make the screener slow, while a pair page reads a longer tail.
  // Pages stop early when QMSScan reports no next page.
  const pages = Math.min(8, Math.max(1, Math.trunc(maxPages)))
  for (let page = 0; page < pages; page += 1) {
    let payload: any
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`QMSScan logs ${res.status}`)
      payload = await res.json()
    } catch (error) {
      if (page === 0) throw error
      break
    }
    const items: any[] = Array.isArray(payload?.items) ? payload.items : []
    for (const item of items) {
      const topics = (Array.isArray(item?.topics) ? item.topics : []).map((topic: unknown) =>
        typeof topic === 'string' ? topic.toLowerCase() : null,
      )
      const topic0 = topics[0]
      if (!topic0) continue
      out.push({
        blockNumber: Number(item?.block_number ?? 0),
        logIndex: Number(item?.index ?? 0),
        txHash: String(item?.transaction_hash ?? ''),
        timestamp: safeTimestamp(item?.block_timestamp),
        topic0,
        topics,
        data: String(item?.data ?? '0x').toLowerCase(),
      })
    }
    const next = payload?.next_page_params
    if (!next || typeof next !== 'object') break
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(next)) {
      if (value !== null && value !== undefined) query.set(key, String(value))
    }
    url = query.size > 0 ? `${base}?${query.toString()}` : base
  }

  return out.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex)
}

function historyFromLogs(logs: RawLog[]): PairHistory {
  const swaps: SwapRow[] = []
  const liquidity: LiquidityRow[] = []
  for (const log of logs) {
    if (log.topic0 === SWAP_TOPIC) {
      swaps.push({
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
        txHash: log.txHash,
        timestamp: log.timestamp,
        sender: topicAddress(log.topics[1]),
        to: topicAddress(log.topics[2]),
        amount0In: wordAt(log.data, 0),
        amount1In: wordAt(log.data, 1),
        amount0Out: wordAt(log.data, 2),
        amount1Out: wordAt(log.data, 3),
      })
    } else if (log.topic0 === MINT_TOPIC) {
      liquidity.push({
        kind: 'add',
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
        txHash: log.txHash,
        timestamp: log.timestamp,
        sender: topicAddress(log.topics[1]),
        to: topicAddress(log.topics[1]),
        amount0: wordAt(log.data, 0),
        amount1: wordAt(log.data, 1),
      })
    } else if (log.topic0 === BURN_TOPIC) {
      liquidity.push({
        kind: 'remove',
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
        txHash: log.txHash,
        timestamp: log.timestamp,
        sender: topicAddress(log.topics[1]),
        to: topicAddress(log.topics[2]),
        amount0: wordAt(log.data, 0),
        amount1: wordAt(log.data, 1),
      })
    }
  }
  return { logs, swaps, liquidity }
}

async function loadPairHistory(pair: string, maxPages = 8): Promise<PairHistory> {
  const pages = Math.min(8, Math.max(1, Math.trunc(maxPages)))
  return cached(`history:${pair}:${pages}`, 20_000, async () =>
    historyFromLogs(await fetchPairLogs(pair, pages)),
  )
}

async function loadWethPrice(): Promise<bigint | null> {
  return cached('oracle:weth', 60_000, async () => {
    const fallback =
      STABLE.wethPriceUsd8 !== undefined
        ? BigInt(STABLE.wethPriceUsd8)
        : STABLE.nativePriceUsd8 !== undefined
          ? BigInt(STABLE.nativePriceUsd8)
          : null
    if (!STABLE.nativeOracle) return fallback
    try {
      const result = (await client.readContract({
        address: STABLE.nativeOracle,
        abi: oracleReadAbi,
        functionName: 'latestPrice',
      })) as readonly [bigint, bigint]
      return result[0] > 0n ? result[0] : fallback
    } catch {
      return fallback
    }
  })
}

function stableAddresses(): Set<string> {
  return new Set(
    [ADDR.kusdc, ADDR.kusdt, STABLE.lusd]
      .map((address) => String(address ?? '').toLowerCase())
      .filter((address) => isAddress(address)),
  )
}

function directPrice(address: string, wethPrice: bigint | null): PriceInfo | null {
  const a = address.toLowerCase()
  if (stableAddresses().has(a)) return { price: STABLE_PRICE, source: 'assumed_1usd' }
  if (a === ADDR.weth.toLowerCase()) {
    return wethPrice === null ? null : { price: wethPrice, source: 'oracle' }
  }
  return null
}

function buildPrices(pairs: PairBase[], wethPrice: bigint | null): Map<string, PriceInfo> {
  const prices = new Map<string, PriceInfo>()
  const setIfBetter = (address: string, info: PriceInfo | null) => {
    if (info && !prices.has(address)) prices.set(address, info)
  }

  for (const pair of pairs) {
    setIfBetter(pair.token0, directPrice(pair.token0, wethPrice))
    setIfBetter(pair.token1, directPrice(pair.token1, wethPrice))
  }

  // Derive unknown token prices from a pool with a priced side. A few passes
  // cover launch tokens paired with kUSDC/kUSDT as well as longer WETH paths.
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false
    for (const pair of pairs) {
      const p0 = prices.get(pair.token0)
      const p1 = prices.get(pair.token1)
      if (!p0 && p1) {
        const derived = derivePrice(p1.price, pair.reserve1, pair.dec1, pair.reserve0, pair.dec0)
        if (derived !== null) {
          prices.set(pair.token0, { price: derived, source: 'pair_spot' })
          changed = true
        }
      }
      if (!p1 && p0) {
        const derived = derivePrice(p0.price, pair.reserve0, pair.dec0, pair.reserve1, pair.dec1)
        if (derived !== null) {
          prices.set(pair.token1, { price: derived, source: 'pair_spot' })
          changed = true
        }
      }
    }
    if (!changed) break
  }
  return prices
}

function hydratePair(base: PairBase, metas: Map<string, TokenMeta>): PairBase {
  const meta0 = metas.get(base.token0)
  const meta1 = metas.get(base.token1)
  return {
    ...base,
    dec0: meta0?.decimals ?? 18,
    dec1: meta1?.decimals ?? 18,
  }
}

function pairPriceFor(address: string, pairs: PairBase[], wethPrice: bigint | null): PriceInfo | null {
  const direct = directPrice(address, wethPrice)
  if (direct) return direct
  for (const pair of pairs) {
    if (pair.token0 === address) {
      const other = directPrice(pair.token1, wethPrice)
      if (other) {
        const derived = derivePrice(other.price, pair.reserve1, pair.dec1, pair.reserve0, pair.dec0)
        if (derived !== null) return { price: derived, source: 'pair_spot' }
      }
    }
    if (pair.token1 === address) {
      const other = directPrice(pair.token0, wethPrice)
      if (other) {
        const derived = derivePrice(other.price, pair.reserve0, pair.dec0, pair.reserve1, pair.dec1)
        if (derived !== null) return { price: derived, source: 'pair_spot' }
      }
    }
  }
  return null
}

type MarketSnapshot = {
  pairs: PairBase[]
  metas: Map<string, TokenMeta>
  prices: Map<string, PriceInfo>
  latestBlock: bigint
  latestTimestamp: number
}

// Pool state and token prices do not need swap history. Keeping this snapshot
// separate lets pair/token pages render immediately instead of waiting for the
// screener to scan every pool.
async function loadSnapshot(): Promise<MarketSnapshot> {
  return cached('market:snapshot', 20_000, async () => {
    const [bases, launched, wethPrice, latest] = await Promise.all([
      loadPairBases(),
      loadLaunchedTokens(),
      loadWethPrice(),
      loadLatestBlock(),
    ])
    const allAddresses = Array.from(
      new Set([
        ...bases.flatMap((pair) => [pair.token0, pair.token1]),
        ...knownTokenAddresses(),
        ...launched,
      ]),
    )
    const metas = await loadTokenMetas(allAddresses)
    const pairs = bases.map((base) => hydratePair(base, metas))
    const prices = buildPrices(pairs, wethPrice)
    for (const address of allAddresses) {
      const info = directPrice(address, wethPrice)
      if (info && !prices.has(address)) prices.set(address, info)
    }
    return {
      pairs,
      metas,
      prices,
      latestBlock: latest.number,
      latestTimestamp: latest.timestamp,
    }
  })
}

function contextFromSnapshot(
  snapshot: MarketSnapshot,
  pair: PairBase,
  history: PairHistory,
): PairContext {
  const firstMint = history.liquidity.find((event) => event.kind === 'add')
  return {
    pair,
    meta0: snapshot.metas.get(pair.token0) ?? emptyMeta(pair.token0),
    meta1: snapshot.metas.get(pair.token1) ?? emptyMeta(pair.token1),
    price0: snapshot.prices.get(pair.token0) ?? null,
    price1: snapshot.prices.get(pair.token1) ?? null,
    history,
    createdAt: firstMint?.timestamp || history.logs[0]?.timestamp || null,
  }
}

async function loadMarketContext(): Promise<MarketContext> {
  return cached('market:context', 20_000, async () => {
    const snapshot = await loadSnapshot()
    const livePairs = snapshot.pairs.filter(
      (pair) =>
        !LEGACY_PAIRS.has(pair.pair) && (pair.reserve0 > 0n || pair.reserve1 > 0n),
    )

    const histories = await Promise.all(
      livePairs.map(async (pair) => {
        try {
          // Three pages is enough for the 24h windows on testnet. Deep history
          // is still fetched by the individual pair page.
          return await loadPairHistory(pair.pair, 3)
        } catch {
          return emptyHistory()
        }
      }),
    )

    const contexts = livePairs.map((pair, index) =>
      contextFromSnapshot(snapshot, pair, histories[index]),
    )
    return {
      pairs: contexts,
      metas: snapshot.metas,
      prices: snapshot.prices,
      latestBlock: snapshot.latestBlock,
      latestTimestamp: snapshot.latestTimestamp,
    }
  })
}

function emptyMeta(address: string): TokenMeta {
  return { address, name: null, symbol: null, decimals: 18, totalSupply: null }
}

function emptyHistory(): PairHistory {
  return { logs: [], swaps: [], liquidity: [] }
}

function initialSpot(history: PairHistory, pair: PairBase): bigint | null {
  const mint = history.liquidity.find((event) => event.kind === 'add')
  if (!mint || mint.amount0 === 0n) return null
  return decimalRatioScaled18(mint.amount1, mint.amount0, pair.dec1, pair.dec0)
}

function windowStats(
  context: PairContext,
  nowTs: number,
  secs: number,
  spot: bigint | null,
) {
  const { pair, history, createdAt } = context
  const start = nowTs - secs
  const inWindow = history.swaps.filter((swap) => swap.timestamp > start && swap.timestamp <= nowTs)
  const makers = new Set(inWindow.map((swap) => swap.sender).filter(Boolean))
  let vol0 = 0n
  let vol1 = 0n
  for (const swap of inWindow) {
    vol0 += swap.amount0In + swap.amount0Out
    vol1 += swap.amount1In + swap.amount1Out
  }

  const p0 = context.price0?.price ?? null
  const p1 = context.price1?.price ?? null
  const volumeUsd =
    p0 !== null && p1 !== null
      ? value18(vol0, pair.dec0, p0) + value18(vol1, pair.dec1, p1)
      : null

  let reference: bigint | null = null
  for (const swap of history.swaps) {
    if (swap.timestamp > start) continue
    const price = swapPrice(swap, pair.dec0, pair.dec1)
    if (price !== null) reference = price
  }
  if (reference === null && createdAt !== null && createdAt > start) {
    reference = initialSpot(history, pair)
  }
  if (reference === null) {
    for (const swap of inWindow) {
      const price = swapPrice(swap, pair.dec0, pair.dec1)
      if (price !== null) {
        reference = price
        break
      }
    }
  }

  return {
    txns: inWindow.length,
    makers: makers.size,
    volume_token0_raw: vol0.toString(),
    volume_token0_formatted: formatUnits(vol0, pair.dec0),
    volume_token1_raw: vol1.toString(),
    volume_token1_formatted: formatUnits(vol1, pair.dec1),
    volume_usd18: volumeUsd?.toString() ?? null,
    price_change_bps: signedBps(spot, reference),
  }
}

type TokenContext = Pick<MarketContext, 'metas' | 'prices' | 'latestBlock'>

function tokenJson(address: string, context: TokenContext) {
  const meta = context.metas.get(address)
  const price = context.prices.get(address)
  return {
    address,
    name: meta?.name ?? null,
    symbol: meta?.symbol ?? null,
    decimals: meta?.decimals ?? null,
    total_supply: meta?.totalSupply ?? null,
    price_usd8: price?.price.toString() ?? null,
    price_source: price?.source ?? null,
    holders_count: 0,
    updated_block: Number(context.latestBlock),
  }
}

function pairJson(context: PairContext) {
  const { pair } = context
  return {
    pair: pair.pair,
    token0: pair.token0,
    token1: pair.token1,
    factory: ADDR.factory,
    created_block: null,
    reserve0: pair.reserve0.toString(),
    reserve0_formatted: formatUnits(pair.reserve0, pair.dec0),
    reserve1: pair.reserve1.toString(),
    reserve1_formatted: formatUnits(pair.reserve1, pair.dec1),
    token0_decimals: pair.dec0,
    token1_decimals: pair.dec1,
    reserve_block: pair.reserveBlock,
  }
}

function marketRow(context: PairContext, global: MarketContext, nowTs: number) {
  const { pair } = context
  const spot = spotPrice(pair)
  const p0 = context.price0?.price ?? null
  const p1 = context.price1?.price ?? null
  const liquidity =
    p0 !== null && p1 !== null
      ? value18(pair.reserve0, pair.dec0, p0) + value18(pair.reserve1, pair.dec1, p1)
      : null
  const supply = context.meta0.totalSupply
  const fdv =
    p0 !== null && supply !== null ? value18(BigInt(supply), pair.dec0, p0) : null
  const firstAdd = context.history.liquidity.find((event) => event.kind === 'add')
  const createdBlock =
    firstAdd?.blockNumber ?? context.history.logs[0]?.blockNumber ?? null

  const windows: Record<string, ReturnType<typeof windowStats>> = {}
  for (const [label, secs] of [
    ['5m', 300],
    ['1h', 3600],
    ['6h', 21_600],
    ['24h', 86_400],
  ] as const) {
    windows[label] = windowStats(context, nowTs, secs, spot)
  }

  return {
    pair: pair.pair,
    token0: tokenJson(pair.token0, global),
    token1: tokenJson(pair.token1, global),
    price_usd8: p0?.toString() ?? null,
    price_source: context.price0?.source ?? null,
    price_token1_per_token0: spot === null ? null : format18(spot),
    reserve0: pair.reserve0.toString(),
    reserve1: pair.reserve1.toString(),
    reserve0_formatted: formatUnits(pair.reserve0, pair.dec0),
    reserve1_formatted: formatUnits(pair.reserve1, pair.dec1),
    liquidity_usd18: liquidity?.toString() ?? null,
    fdv_token0_usd18: fdv?.toString() ?? null,
    created_block: createdBlock,
    created_at: context.createdAt,
    age_seconds: context.createdAt === null ? null : Math.max(0, nowTs - context.createdAt),
    reserve_block: pair.reserveBlock,
    windows,
  }
}

function candlesFor(context: PairContext, secs: number, limit: number) {
  const { pair, history } = context
  type Agg = {
    open: bigint
    high: bigint
    low: bigint
    close: bigint
    vol0: bigint
    vol1: bigint
    trades: number
  }
  const buckets = new Map<number, Agg>()
  for (const swap of history.swaps) {
    const price = swapPrice(swap, pair.dec0, pair.dec1)
    if (price === null || !swap.timestamp) continue
    const bucket = swap.timestamp - (swap.timestamp % secs)
    const current = buckets.get(bucket)
    if (current) {
      if (price > current.high) current.high = price
      if (price < current.low) current.low = price
      current.close = price
      current.vol0 += swap.amount0In + swap.amount0Out
      current.vol1 += swap.amount1In + swap.amount1Out
      current.trades += 1
    } else {
      buckets.set(bucket, {
        open: price,
        high: price,
        low: price,
        close: price,
        vol0: swap.amount0In + swap.amount0Out,
        vol1: swap.amount1In + swap.amount1Out,
        trades: 1,
      })
    }
  }
  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .slice(-limit)
    .map(([time, agg]) => ({
      time,
      open: format18(agg.open),
      high: format18(agg.high),
      low: format18(agg.low),
      close: format18(agg.close),
      volume_token0_raw: agg.vol0.toString(),
      volume_token1_raw: agg.vol1.toString(),
      volume_token0_formatted: formatUnits(agg.vol0, pair.dec0),
      volume_token1_formatted: formatUnits(agg.vol1, pair.dec1),
      trades: agg.trades,
    }))
}

function tradesFor(context: PairContext, global: MarketContext, limit: number, maker: string | null) {
  const { pair, history } = context
  const out: any[] = []
  const wanted = maker?.toLowerCase() ?? null
  const rows = [...history.swaps].sort(
    (a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex,
  )
  for (const swap of rows) {
    if (wanted && swap.sender !== wanted && swap.to !== wanted) continue
    let tokenIn = pair.token0
    let tokenOut = pair.token1
    let amountIn = swap.amount0In
    let amountOut = swap.amount0Out
    let inDecimals = pair.dec0

    if (swap.amount0In > 0n && swap.amount1Out > 0n) {
      tokenIn = pair.token0
      tokenOut = pair.token1
      amountIn = swap.amount0In
      amountOut = swap.amount1Out
      inDecimals = pair.dec0
    } else if (swap.amount1In > 0n && swap.amount0Out > 0n) {
      tokenIn = pair.token1
      tokenOut = pair.token0
      amountIn = swap.amount1In
      amountOut = swap.amount0Out
      inDecimals = pair.dec1
    }

    const priceIn = global.prices.get(tokenIn)?.price
    const usd = priceIn === undefined ? null : value18(amountIn, inDecimals, priceIn)
    const price = swapPrice(swap, pair.dec0, pair.dec1)
    out.push({
      block_number: swap.blockNumber,
      timestamp: swap.timestamp,
      tx_hash: swap.txHash,
      log_index: swap.logIndex,
      sender: swap.sender,
      to: swap.to,
      token_in: tokenIn,
      token_out: tokenOut,
      amount_in_raw: amountIn.toString(),
      amount_out_raw: amountOut.toString(),
      amount0_in: swap.amount0In.toString(),
      amount1_in: swap.amount1In.toString(),
      amount0_out: swap.amount0Out.toString(),
      amount1_out: swap.amount1Out.toString(),
      price_token1_per_token0: price === null ? null : format18(price),
      usd18: usd?.toString() ?? null,
    })
    if (out.length >= limit) break
  }
  return out
}

async function loadHolders(address: string, limit: number) {
  const base = `${EXPLORER_URL}/api/v2/tokens/${address}/holders`
  const items: any[] = []
  let url = base
  for (let page = 0; page < 3 && items.length < limit; page += 1) {
    let payload: any
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`QMSScan holders ${res.status}`)
      payload = await res.json()
    } catch (error) {
      if (page === 0) throw error
      break
    }
    if (Array.isArray(payload?.items)) items.push(...payload.items)
    const next = payload?.next_page_params
    if (!next || typeof next !== 'object') break
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(next)) {
      if (value !== null && value !== undefined) query.set(key, String(value))
    }
    url = query.size > 0 ? `${base}?${query.toString()}` : base
  }

  const metas = await loadTokenMetas([address])
  const decimals = metas.get(address.toLowerCase())?.decimals ?? 18
  return items.slice(0, limit).map((item) => {
    const holder = String(item?.address?.hash ?? item?.address_hash ?? '').toLowerCase()
    const raw = String(item?.value ?? '0')
    let balance = '0'
    try {
      balance = BigInt(raw).toString()
    } catch {
      balance = '0'
    }
    return {
      holder,
      balance,
      balance_formatted: formatUnits(BigInt(balance), decimals),
      updated_block: 0,
    }
  })
}

async function pairContext(pair: string): Promise<{ global: MarketContext; context: PairContext }> {
  const snapshot = await loadSnapshot()
  let base = snapshot.pairs.find((entry) => entry.pair === pair) ?? null
  let prices = snapshot.prices
  let metas = snapshot.metas

  if (!base) {
    base = await readPairBase(pair)
    if (!base) throw new Error('pair not found')
    metas = await loadTokenMetas([base.token0, base.token1])
    base = hydratePair(base, metas)
    const wethPrice = await loadWethPrice()
    prices = buildPrices([...snapshot.pairs, base], wethPrice)
  }

  let history: PairHistory = emptyHistory()
  try {
    history = await loadPairHistory(pair)
  } catch {
    // Keep the pair readable even if the explorer history endpoint is down.
  }
  const context = contextFromSnapshot({ ...snapshot, metas, prices }, base, history)
  const global: MarketContext = {
    pairs: [context],
    metas,
    prices,
    latestBlock: snapshot.latestBlock,
    latestTimestamp: snapshot.latestTimestamp,
  }
  return { global, context }
}

function allTokenAddresses(snapshot: MarketSnapshot, launched: string[]): string[] {
  return Array.from(
    new Set([
      ...snapshot.pairs.flatMap((pair) => [pair.token0, pair.token1]),
      ...knownTokenAddresses(),
      ...launched,
    ]),
  ).filter((address) => isAddress(address))
}

async function buildTokenList(snapshot: MarketSnapshot): Promise<Map<string, TokenMeta>> {
  const launched = await loadLaunchedTokens()
  const addresses = allTokenAddresses(snapshot, launched)
  const metas = await loadTokenMetas(addresses)
  for (const [address, meta] of metas) snapshot.metas.set(address, meta)
  return metas
}

export async function directIndexerFetch<T>(path: string): Promise<T> {
  const queryIndex = path.indexOf('?')
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex)
  const query = new URLSearchParams(queryIndex === -1 ? '' : path.slice(queryIndex + 1))
  const parts = pathname.split('/').filter(Boolean)

  if (parts.length === 0) throw new Error('empty direct API path')

  if (parts[0] === 'health') {
    const latest = await loadLatestBlock()
    return {
      status: 'ok',
      mode: 'on-chain',
      last_processed_block: latest.number.toString(),
    } as T
  }

  if (parts[0] === 'markets') {
    const global = await loadMarketContext()
    const rows = global.pairs.map((entry) => marketRow(entry, global, global.latestTimestamp))
    rows.sort((a, b) => {
      const av = a.liquidity_usd18 ? BigInt(a.liquidity_usd18) : -1n
      const bv = b.liquidity_usd18 ? BigInt(b.liquidity_usd18) : -1n
      return av === bv ? 0 : av > bv ? -1 : 1
    })
    return { markets: rows } as T
  }

  if (parts[0] === 'tokens' && parts.length === 1) {
    const snapshot = await loadSnapshot()
    await buildTokenList(snapshot)
    const launched = await loadLaunchedTokens()
    const addresses = allTokenAddresses(snapshot, launched)
    return { tokens: addresses.map((address) => tokenJson(address, snapshot)) } as T
  }

  if (parts[0] === 'tokens' && parts.length >= 2) {
    const address = parts[1].toLowerCase()
    const snapshot = await loadSnapshot()
    await buildTokenList(snapshot)
    const detail = tokenJson(address, snapshot)
    if (parts[2] === 'holders') {
      const limit = parseLimit(query.get('limit'), 100)
      let holders: any[] = []
      try {
        holders = await loadHolders(address, limit)
      } catch {
        holders = []
      }
      return { token: address, holders } as T
    }
    const pairs = snapshot.pairs
      .filter((pair) => pair.token0 === address || pair.token1 === address)
      .map((pair) => contextFromSnapshot(snapshot, pair, emptyHistory()))
    let topHolders: any[] = []
    try {
      topHolders = await loadHolders(address, 100)
    } catch {
      topHolders = []
    }
    return {
      ...detail,
      pairs: pairs.map(pairJson),
      top_holders: topHolders.map((holder) => ({
        holder: holder.holder,
        balance: holder.balance,
        updated_block: holder.updated_block,
      })),
    } as T
  }

  if (parts[0] === 'pairs' && parts.length === 1) {
    const snapshot = await loadSnapshot()
    return {
      pairs: snapshot.pairs.map((pair) =>
        pairJson(contextFromSnapshot(snapshot, pair, emptyHistory())),
      ),
    } as T
  }

  if (parts[0] === 'pairs' && parts.length >= 2) {
    const pair = parts[1].toLowerCase()
    const { global, context } = await pairContext(pair)

    if (parts.length === 2) {
      return {
        ...pairJson(context),
        market: marketRow(context, global, global.latestTimestamp),
      } as T
    }

    if (parts[2] === 'candles') {
      const tf = timeframeSecs(query.get('timeframe'))
      if (!tf) throw new Error('invalid timeframe')
      const limit = parseLimit(query.get('limit'), 200)
      return {
        pair,
        timeframe: tf.label,
        candles: candlesFor(context, tf.secs, limit),
      } as T
    }

    if (parts[2] === 'trades') {
      const limit = parseLimit(query.get('limit'), 100)
      return {
        pair,
        trades: tradesFor(context, global, limit, query.get('maker')),
      } as T
    }

    if (parts[2] === 'volume') {
      const { pair: info, history } = context
      let vol0 = 0n
      let vol1 = 0n
      for (const swap of history.swaps) {
        vol0 += swap.amount0In + swap.amount0Out
        vol1 += swap.amount1In + swap.amount1Out
      }
      return {
        pair,
        token0: info.token0,
        token1: info.token1,
        volume_token0_raw: vol0.toString(),
        volume_token0_formatted: formatUnits(vol0, info.dec0),
        volume_token1_raw: vol1.toString(),
        volume_token1_formatted: formatUnits(vol1, info.dec1),
        swap_count: history.swaps.length,
        note: 'volume = swap in + swap out per token',
      } as T
    }

    if (parts[2] === 'liquidity-events') {
      const limit = parseLimit(query.get('limit'), 100)
      const events = [...context.history.liquidity]
        .sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
        .slice(0, limit)
        .map((event) => ({
          kind: event.kind,
          block_number: event.blockNumber,
          timestamp: event.timestamp,
          tx_hash: event.txHash,
          log_index: event.logIndex,
          sender: event.sender,
          to: event.to,
          amount0: event.amount0.toString(),
          amount1: event.amount1.toString(),
        }))
      return { pair, events } as T
    }

    if (parts[2] === 'swaps') {
      const limit = parseLimit(query.get('limit'), 100)
      const swaps = [...context.history.swaps]
        .sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
        .slice(0, limit)
        .map((swap) => ({
          block_number: swap.blockNumber,
          timestamp: swap.timestamp,
          tx_hash: swap.txHash,
          log_index: swap.logIndex,
          sender: swap.sender,
          to: swap.to,
          amount0_in: swap.amount0In.toString(),
          amount1_in: swap.amount1In.toString(),
          amount0_out: swap.amount0Out.toString(),
          amount1_out: swap.amount1Out.toString(),
        }))
      return { pair, swaps } as T
    }

    throw new Error('unknown pair endpoint')
  }

  if (parts[0] === 'search') {
    const snapshot = await loadSnapshot()
    await buildTokenList(snapshot)
    const needle = (query.get('q') ?? '').trim().toLowerCase()
    const tokenRows = Array.from(snapshot.metas.values())
      .filter((meta) => {
        if (!needle) return true
        return (
          meta.address.includes(needle) ||
          (meta.name ?? '').toLowerCase().includes(needle) ||
          (meta.symbol ?? '').toLowerCase().includes(needle)
        )
      })
      .map((meta) => tokenJson(meta.address, snapshot))
    const pairRows = snapshot.pairs
      .filter((pair) => {
        if (!needle) return true
        const meta0 = snapshot.metas.get(pair.token0)
        const meta1 = snapshot.metas.get(pair.token1)
        return (
          pair.pair.includes(needle) ||
          pair.token0.includes(needle) ||
          pair.token1.includes(needle) ||
          (meta0?.symbol ?? '').toLowerCase().includes(needle) ||
          (meta1?.symbol ?? '').toLowerCase().includes(needle)
        )
      })
      .map((pair) => pairJson(contextFromSnapshot(snapshot, pair, emptyHistory())))
    return { query: needle, tokens: tokenRows, pairs: pairRows } as T
  }

  throw new Error(`direct API does not implement ${pathname}`)
}

// Export internals for a small Node smoke test. The frontend never needs these.
export const __directTest = {
  decimalRatioScaled18,
  derivePrice,
  historyFromLogs,
  loadPairHistory,
  loadMarketContext,
  fetchPairLogs,
  LEGACY_PAIRS,
}
