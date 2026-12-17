import { useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { ArrowLeftRight, Droplets, Gift, Landmark, Moon, Rocket, Sun, TrendingUp, Wallet } from 'lucide-react'
import ConnectButton from './components/ConnectButton'
import HomePage from './pages/HomePage'
import DexPage from './pages/DexPage'
import LiquidityPage from './pages/LiquidityPage'
import MarketPage from './pages/MarketPage'
import TokenPage from './pages/TokenPage'
import LaunchPage from './pages/LaunchPage'
import FaucetPage from './pages/FaucetPage'
import StablecoinPage from './pages/StablecoinPage'
import BrandLogo from './components/BrandLogo'
import DocsPage from './pages/DocsPage'
import DisclaimerPage from './pages/DisclaimerPage'
import NotFoundPage from './pages/NotFoundPage'
import WalletPage from './pages/WalletPage'
import SigningPrompt from './components/wallet/SigningPrompt'
import { CHAIN_ID } from './lib/chain'

const NAV = [
  { to: '/wallet', label: 'Wallet', icon: Wallet },
  { to: '/dex', label: 'Swap', icon: ArrowLeftRight },
  { to: '/liquidity', label: 'Liquidity', icon: Droplets },
  { to: '/market', label: 'Market', icon: TrendingUp },
  { to: '/stablecoin', label: 'Stablecoin', icon: Landmark },
  { to: '/launch', label: 'Launch', icon: Rocket },
  { to: '/faucet', label: 'Faucet', icon: Gift },
]

function SiteFooter() {
  return (
    <footer className="footer">
      <span>LiberSwap is a testnet experiment. Never use real funds.</span>
      <span className="footer-links">
        <Link to="/docs">Docs</Link>
        <span aria-hidden="true">·</span>
        <a href="https://github.com/Egt69/liberswap" target="_blank" rel="noreferrer">GitHub</a>
        <span aria-hidden="true">·</span>
        <Link to="/disclaimer">Disclaimer</Link>
      </span>
    </footer>
  )
}

function readInitialTheme(): 'dark' | 'light' {
  try {
    return window.localStorage.getItem('liberswap-theme') === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(readInitialTheme)
  const location = useLocation()

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light')
    document.documentElement.style.colorScheme = theme
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'light' ? '#f7f7f8' : '#0a0a0c')
    try {
      window.localStorage.setItem('liberswap-theme', theme)
    } catch {
      // Theme persistence is optional; private modes can block storage.
    }
  }, [theme])

  const navClass = ({ isActive }: { isActive: boolean }) => `nav-link${isActive ? ' active' : ''}`

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand-link" aria-label="LiberSwap home">
            <BrandLogo className="brand-logo" />
          </Link>

          <nav className="top-nav" aria-label="Primary">
            {NAV.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} className={navClass}>
                <Icon size={15} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="wallet-box">
            <span className="network-chip" title={`QMS Testnet, chain ID ${CHAIN_ID}`}>
              <span className="pulse-dot" /> QMS Testnet
            </span>
            <button
              className="btn btn-ghost icon-btn"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <ConnectButton />
          </div>
        </div>
      </header>

      <main className="main">
        <div key={location.pathname} className="page-transition">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/wallet" element={<WalletPage theme={theme} onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />} />
            <Route path="/dex" element={<DexPage />} />
            <Route path="/liquidity" element={<LiquidityPage />} />
            <Route path="/market" element={<MarketPage />} />
            <Route path="/market/:pairAddress" element={<TokenPage />} />
            <Route path="/stablecoin" element={<StablecoinPage />} />
            <Route path="/launch" element={<LaunchPage />} />
            <Route path="/faucet" element={<FaucetPage />} />
            <Route path="/docs" element={<DocsPage />} />
            <Route path="/disclaimer" element={<DisclaimerPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </div>
      </main>

      {location.pathname !== '/dex' && !location.pathname.startsWith('/market/') && (
        <Link to="/dex" className="btn btn-primary mobile-swap-fab" aria-label="Open swap">
          <ArrowLeftRight size={18} />
        </Link>
      )}

      <nav className="mobile-nav" aria-label="Mobile">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={navClass}>
            <Icon size={19} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <SiteFooter />
      <SigningPrompt />
    </div>
  )
}
