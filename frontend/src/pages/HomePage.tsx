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

const MODULES = [
  {
    to: '/dex',
    label: 'Open swap',
    icon: ArrowLeftRight,
    title: 'Swap',
    description: 'Trade against LiberSwap and QWAP pools with one direct route per pair.',
  },
  {
    to: '/liquidity',
    label: 'Manage pools',
    icon: Droplets,
    title: 'Liquidity',
    description: 'Add or remove liquidity in LiberSwap pools and QWAP pairs.',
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
    title: 'lUSD Vault',
    description: 'Lock WETH or QMS, mint lUSD, and manage your collateral ratio.',
  },
]

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export default function HomePage() {
  return (
    <>
      <section className="home-hero">
        <div className="home-copy">
          <span className="eyebrow">
            <span className="status-dot" /> Live on QMS Testnet
          </span>
          <h1>Swap, provide, and mint lUSD on QMS.</h1>
          <p className="home-lede">
            LiberSwap is a non-custodial exchange for the QMS testnet. Swaps, liquidity, live market
            data, and the lUSD collateral vault share one interface and one wallet connection.
          </p>
          <div className="home-actions">
            <Link className="btn btn-primary btn-lg" to="/dex">
              Open app <ArrowUpRight size={15} />
            </Link>
            <Link className="btn btn-secondary btn-lg" to="/docs">
              <BookOpen size={15} /> Read docs
            </Link>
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
            <b>lUSD · kUSDC · kUSDT</b>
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
      </section>
    </>
  )
}
