import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  Droplets,
  Landmark,
  LineChart,
} from 'lucide-react'
import { CHAIN_ID, EXPLORER_URL, RPC_URL } from '../lib/chain'
import { LEGACY_PAIRS } from '../lib/addresses'
import { fmtUsdCompact18 } from '../lib/format'
import { useIndexer } from '../lib/useIndexer'
import { FaqAccordion, HOME_FAQ } from '../components/Faq'
import { handleSpotlightMove } from '../lib/spotlight'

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

function LiveStat({ label, value, loading, error }: { label: string; value: string; loading: boolean; error?: boolean }) {
  return (
    <div className="stat-card spotlight">
      <span className="stat-label">{label}</span>
      {loading ? (
        <div className="skeleton" style={{ height: 25, width: '72%', marginTop: 8 }} aria-label="Loading" />
      ) : (
        <b key={value} className="stat-value tick">{error ? '—' : value}</b>
      )}
    </div>
  )
}

const STEPS = [
  {
    to: '/wallet',
    title: 'Create your wallet',
    description: 'One 24-word phrase gives you two addresses: an owner that pays gas and a smart account that holds your assets. No extension needed.',
    cta: 'Create wallet',
  },
  {
    to: '/faucet',
    title: 'Get testnet tokens',
    description: 'Claim free QMS from the faucet. Keep about 0.05 QMS on the owner address for gas; the smart account repays it.',
    cta: 'Open faucet',
  },
  {
    to: '/dex',
    title: 'Make your first swap',
    description: 'Trade in a LiberSwap pool, then try liquidity or minting LiberUSD. Everything is testnet-only and free to try.',
    cta: 'Open swap',
  },
]

export default function HomePage() {
  const marketsQ: any = useIndexer('/markets')
  const healthQ: any = useIndexer('/health')
  const markets: any[] = (marketsQ.data?.markets ?? []).filter(
    (m: any) => !LEGACY_PAIRS.has(String(m.pair ?? '').toLowerCase()),
  )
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
    <div onPointerMove={handleSpotlightMove}>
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
            <LiveStat label="Total liquidity (testnet mock)" value={stats.liquidity} loading={marketsQ.isLoading} error={marketsQ.isError} />
            <LiveStat label="24h volume (testnet)" value={stats.volume} loading={marketsQ.isLoading} error={marketsQ.isError} />
            <LiveStat label="Pairs" value={stats.pairs} loading={marketsQ.isLoading} error={marketsQ.isError} />
            <LiveStat label="Latest block" value={block ? `#${block}` : '—'} loading={healthQ.isLoading} error={healthQ.isError} />
          </div>
          {marketsQ.isError ? (
            <div className="state-note" role="alert">
              <span>Live stats could not be loaded. The app still works — check your connection and try again.</span>
              <button className="btn btn-secondary" onClick={() => { void marketsQ.refetch(); void healthQ.refetch() }}>
                Retry
              </button>
            </div>
          ) : (
            <p className="muted small">
              USD values use mock testnet prices and are not real market value.
            </p>
          )}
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

        <aside className="network-panel spotlight" aria-label="Network details">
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

      <section className="getting-started" aria-label="Getting started">
        <h2>New here? Start in three steps</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Free on QMS Testnet. No real funds, no extension, nothing to install.
        </p>
        <div className="steps-grid">
          {STEPS.map((step, i) => (
            <Link key={step.to} to={step.to} className="step-card spotlight">
              <span className="step-num" aria-hidden="true">{i + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
              <span className="module-link">
                {step.cta} <ArrowUpRight size={12} />
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="faq-section" aria-label="Frequently asked questions">
        <div className="faq-section-head">
          <h2>Frequently asked questions</h2>
          <Link to="/faq" className="faq-all-link">
            View all questions <ArrowUpRight size={12} />
          </Link>
        </div>
        <FaqAccordion items={HOME_FAQ} spotlight />
      </section>

      <section className="home-modules" aria-label="LiberSwap modules">
        {MODULES.map(({ to, label, icon: Icon, title, description }) => (
          <Link key={to} to={to} className="module-card spotlight">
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
      </section>
    </div>
  )
}
