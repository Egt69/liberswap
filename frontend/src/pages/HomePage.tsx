import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  Droplets,
  Landmark,
  LineChart,
  Wallet,
} from 'lucide-react'
import { CHAIN_ID, EXPLORER_URL, RPC_URL } from '../lib/chain'
import { LEGACY_PAIRS, LEGACY_STABLES } from '../lib/addresses'
import { fmtUsdCompact18 } from '../lib/format'
import { useIndexer } from '../lib/useIndexer'

const MODULES = [
  {
    to: '/dex',
    label: 'Open swap',
    icon: ArrowLeftRight,
    title: 'Swap',
    description: 'Trade against LiberSwap pools with one direct route per pair.',
  },
  {
    to: '/liquidity',
    label: 'Manage pools',
    icon: Droplets,
    title: 'Liquidity',
    description: 'Add or remove liquidity in LiberSwap pools.',
  },
  {
    to: '/market',
    label: 'View markets',
    icon: LineChart,
    title: 'Markets',
    description: 'Prices, volume, and candles read directly from QMS and QMSScan.',
  },
  {
    to: '/stablecoin',
    label: 'Open vault',
    icon: Landmark,
    title: 'LiberUSD Vault',
    description: 'Lock WETH or QMS, mint LiberUSD, and manage your collateral ratio.',
  },
]

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function bigOrZero(value: unknown): bigint {
  try {
    return BigInt(String(value ?? '0'))
  } catch {
    return 0n
  }
}

function LiveStat({ label, value, loading }: { label: string; value: string; loading: boolean }) {
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      {loading ? (
        <div className="skeleton" style={{ height: 25, width: '72%', marginTop: 8 }} />
      ) : (
        <b key={value} className="stat-value tick">{value}</b>
      )}
    </div>
  )
}

export default function HomePage() {
  const marketsQ: any = useIndexer('/markets')
  const healthQ: any = useIndexer('/health')
  const markets: any[] = (marketsQ.data?.markets ?? []).filter((m: any) => {
    const pair = String(m.pair ?? '').toLowerCase()
    if (LEGACY_PAIRS.has(pair)) return false
    const a0 = String(m.token0?.address ?? m.token0 ?? '').toLowerCase()
    const a1 = String(m.token1?.address ?? m.token1 ?? '').toLowerCase()
    return !LEGACY_STABLES.has(a0) && !LEGACY_STABLES.has(a1)
  })
  const stats = useMemo(() => {
    let liquidity = 0n
    let volume = 0n
    for (const m of markets) {
      liquidity += bigOrZero(m.liquidity_usd18)
      volume += bigOrZero(m.windows?.['24h']?.volume_usd18)
    }
    return {
      liquidity: fmtUsdCompact18(liquidity.toString()),
      volume: fmtUsdCompact18(volume.toString()),
      pairs: String(markets.length),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketsQ.dataUpdatedAt])

  const block = healthQ.data?.last_processed_block as string | undefined

  return (
    <>
      <section className="home-hero">
        <div className="home-copy">
          <span className="eyebrow">
            <span className="pulse-live" /> Live on QMS Testnet
            {block ? ` · Block #${block}` : ''}
          </span>
          <h1>Swap, provide, and mint LiberUSD on QMS.</h1>
          <p className="home-lede">
            LiberSwap is a non-custodial exchange for the QMS testnet. Swaps, liquidity, live market
            data, and the LiberUSD collateral vault share one interface and one wallet connection.
          </p>
          <div className="home-actions">
            <Link className="btn btn-primary btn-lg" to="/dex">
              Open app <ArrowUpRight size={15} />
            </Link>
            <Link className="btn btn-secondary btn-lg" to="/docs">
              <BookOpen size={15} /> Read docs
            </Link>
          </div>
          <div className="home-stats" aria-label="Live network statistics">
            <LiveStat label="Total liquidity" value={stats.liquidity} loading={marketsQ.isLoading} />
            <LiveStat label="24h volume" value={stats.volume} loading={marketsQ.isLoading} />
            <LiveStat label="Pairs" value={stats.pairs} loading={marketsQ.isLoading} />
            <LiveStat label="Latest block" value={block ? `#${block}` : '—'} loading={healthQ.isLoading} />
          </div>
          <div className="home-facts">
            <div>
              <span>Network</span>
              <b>QMS Testnet</b>
            </div>
            <div>
              <span>Chain ID</span>
              <b className="numbers">{CHAIN_ID}</b>
            </div>
            <div>
              <span>Custody</span>
              <b>Self-custodial</b>
            </div>
          </div>
        </div>

        <aside className="network-panel" aria-label="Network details">
          <div className="network-panel-head">
            <span className="eyebrow">Network</span>
            <span className="badge badge-ok">Live</span>
          </div>
          <div className="network-row">
            <span>Chain ID</span>
            <b className="numbers">{CHAIN_ID}</b>
          </div>
          <div className="network-row">
            <span>RPC</span>
            <a href={RPC_URL} target="_blank" rel="noreferrer">
              {hostOf(RPC_URL)} <ArrowUpRight size={12} />
            </a>
          </div>
          <div className="network-row">
            <span>Explorer</span>
            <a href={EXPLORER_URL} target="_blank" rel="noreferrer">
              {hostOf(EXPLORER_URL)} <ArrowUpRight size={12} />
            </a>
          </div>
          <div className="network-row">
            <span>Native asset</span>
            <b>QMS</b>
          </div>
          <div className="network-row">
            <span>Stable assets</span>
            <b>LiberUSD · kUSDC · kUSDT</b>
          </div>
          <p className="network-note">
            Testnet only. These assets carry no monetary value and should never be treated as real
            funds.
          </p>
        </aside>
      </section>

      <section className="home-modules" aria-label="LiberSwap modules">
        {MODULES.map(({ to, label, icon: Icon, title, description }) => (
          <Link key={to} to={to} className="module-card">
            <span className="module-icon">
              <Icon size={17} />
            </span>
            <h2>{title}</h2>
            <p>{description}</p>
            <span className="module-link">
              {label} <ArrowUpRight size={12} />
            </span>
          </Link>
        ))}
        <div className="module-card module-card-soon" aria-label="Liber Wallet coming soon">
          <span className="module-icon">
            <Wallet size={17} />
          </span>
          <h2>Liber Wallet</h2>
          <p>Experimental hybrid smart-account wallet.</p>
          <span className="module-link"><span className="badge badge-warn">Soon</span></span>
        </div>
      </section>
    </>
  )
}
