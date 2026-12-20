import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { parseUnits, zeroAddress, type Address } from 'viem'
import { useAccount, useBalance, useReadContract } from 'wagmi'
import { ADDR } from '../lib/addresses'
import { erc20Abi, factoryAbi, launchFactoryAbi, wethAbi } from '../lib/abis'
import { fmtUnits, fmtUnitsShort, parsePercentToBps, slippageError, spendableBalance } from '../lib/format'
import { useTx } from '../lib/useTx'
import { explorerAddress } from '../lib/chain'
import TokenAvatar from '../components/TokenAvatar'
import TxStatus from '../components/TxStatus'
import { Check, Copy, Rocket, ShieldCheck, Upload, X } from 'lucide-react'

function tryParse(str: string, decimals: number): bigint | null {
  try {
    if (!str.trim()) return null
    const v = parseUnits(str.trim(), decimals)
    return v > 0n ? v : null
  } catch {
    return null
  }
}

function fakeAddressFromSymbol(symbol: string): string {
  const codes = [...symbol.toUpperCase()].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
  return `0x${(codes + '0'.repeat(40)).slice(0, 40)}`
}

type LaunchResult = {
  name: string
  symbol: string
  supply: string
  address: string
  logoUrl: string
  preview?: string
}

type QuoteKey = 'weth' | 'kusdc'

function LaunchSuccessPopup({ result, onClose }: { result: LaunchResult; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const [logoFailed, setLogoFailed] = useState(false)

  async function copyAddress() {
    let done = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(result.address)
        done = true
      }
    } catch {
      done = false
    }
    if (!done) {
      try {
        const area = document.createElement('textarea')
        area.value = result.address
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        done = document.execCommand('copy')
        document.body.removeChild(area)
      } catch {
        done = false
      }
    }
    setCopied(done)
    if (done) window.setTimeout(() => setCopied(false), 1800)
  }

  return createPortal(
    <div className="wallet-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="wallet-modal launch-success"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Token launched"
      >
        <div className="launch-success-head">
          {result.preview && !logoFailed ? (
            <img
              className="token-logo"
              src={result.preview}
              alt={`${result.symbol} logo`}
              width={56}
              height={56}
              style={{ width: 56, height: 56, borderRadius: 12, objectFit: 'cover' }}
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <TokenAvatar address={result.address} symbol={result.symbol} logoUrl={result.logoUrl} size={56} />
          )}
          <div className="grow">
            <div className="launch-success-title">Token launched</div>
            <div className="muted small">{result.name} ({result.symbol}) is live on QMS Testnet</div>
          </div>
          <button className="btn btn-ghost icon-btn" aria-label="Close launch result" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="kv"><span>Name</span><b>{result.name}</b></div>
        <div className="kv"><span>Symbol</span><b>{result.symbol}</b></div>
        <div className="kv"><span>Total supply</span><b>{result.supply} {result.symbol}</b></div>
        <label className="field-label">Contract address</label>
        <div className="contract-box">
          <code>{result.address}</code>
          <button className={`btn btn-ghost copy-btn ${copied ? 'btn-primary' : ''}`} onClick={copyAddress}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <a
            className="btn btn-ghost"
            href={explorerAddress(result.address)}
            target="_blank"
            rel="noreferrer"
          >
            View on explorer
          </a>
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default function LaunchPage() {
  const { address, isConnected } = useAccount()
  const [step, setStep] = useState(1)
  const [name, setName] = useState('')
  const [symbol, setSymbol] = useState('')
  const [supplyStr, setSupplyStr] = useState('')
  const [decimalsStr, setDecimalsStr] = useState('18')
  const [logoUrl, setLogoUrl] = useState('')
  const logoInputRef = useRef<HTMLInputElement>(null)
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState('')
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [description, setDescription] = useState('')
  const [quoteKey, setQuoteKey] = useState<QuoteKey>('kusdc')
  const [tokenLiqStr, setTokenLiqStr] = useState('')
  const [quoteLiqStr, setQuoteLiqStr] = useState('')
  const [slippageStr, setSlippageStr] = useState('0.5')
  const [renounce, setRenounce] = useState(false)
  const [error, setError] = useState('')
  const [launchResult, setLaunchResult] = useState<LaunchResult | null>(null)
  const [showResult, setShowResult] = useState(false)

  const approveTx = useTx()
  const launchTx = useTx()
  const wrapTx = useTx()

  const factoryAddr = ADDR.launchFactory as Address | undefined

  const decimalsNum = Number.parseInt(decimalsStr, 10)
  const supplyBig = Number.isFinite(decimalsNum) && decimalsNum >= 0 && decimalsNum <= 36 ? tryParse(supplyStr, decimalsNum) : null
  const tokenLiqBig = supplyBig !== null && Number.isFinite(decimalsNum) ? tryParse(tokenLiqStr, decimalsNum) : null

  const quoteCfg = quoteKey === 'weth'
    ? { label: 'WETH (wrapped QMS)', address: ADDR.weth, decimals: 18 }
    : { label: 'kUSDC', address: ADDR.kusdc, decimals: 18 }
  const quoteLiqBig = tryParse(quoteLiqStr, quoteCfg.decimals)
  const slippageBps = parsePercentToBps(slippageStr)

  const quoteBal = useReadContract({
    address: quoteCfg.address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address },
  } as any)
  const nativeBal = useBalance({ address, query: { enabled: !!address } })
  const quoteAllow = useReadContract({
    address: quoteCfg.address,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [address ?? zeroAddress, factoryAddr ?? zeroAddress],
    query: { enabled: !!address && !!factoryAddr },
  } as any)
  const lastLaunchedRead = useReadContract({
    address: factoryAddr ?? zeroAddress,
    abi: launchFactoryAbi,
    functionName: 'lastLaunchedBy',
    args: [address ?? zeroAddress],
    query: { enabled: !!address && !!factoryAddr },
  } as any)
  const launchedCountRead = useReadContract({
    address: factoryAddr ?? zeroAddress,
    abi: launchFactoryAbi,
    functionName: 'launchedCount',
    query: { enabled: !!factoryAddr },
  } as any)

  const launchedTokenAddr = lastLaunchedRead.data as string | undefined
  const launchedPairRead = useReadContract({
    address: ADDR.factory,
    abi: factoryAbi,
    functionName: 'getPair',
    args: launchedTokenAddr && launchedTokenAddr !== zeroAddress ? [launchedTokenAddr, quoteCfg.address] : undefined,
    query: { enabled: !!launchedTokenAddr && launchedTokenAddr !== zeroAddress },
  } as any)
  const launchedPair = launchedPairRead.data as string | undefined

  const quoteBalance = quoteBal.data as bigint | undefined
  const spendableNative = spendableBalance(nativeBal.data?.value, true)
  const wethShortfall =
    quoteKey === 'weth' && quoteLiqBig !== null && quoteBalance !== undefined && quoteLiqBig > quoteBalance
      ? quoteLiqBig - quoteBalance
      : 0n
  const canAutoWrap =
    wethShortfall > 0n && spendableNative !== undefined && spendableNative >= wethShortfall
  const insufficientQuote =
    quoteLiqBig !== null &&
    quoteBalance !== undefined &&
    quoteLiqBig > quoteBalance &&
    !(quoteKey === 'weth' && canAutoWrap)
  const needsApprove =
    quoteLiqBig !== null && ((quoteAllow.data as bigint | undefined) ?? 0n) < quoteLiqBig

  const tokenMinimum = tokenLiqBig !== null ? (tokenLiqBig * (10000n - slippageBps)) / 10000n : 0n
  const quoteMinimum = quoteLiqBig !== null ? (quoteLiqBig * (10000n - slippageBps)) / 10000n : 0n

  const previewAddr = useMemo(() => fakeAddressFromSymbol(symbol || 'TOKEN'), [symbol])

  useEffect(() => () => {
    if (logoPreview.startsWith('blob:')) URL.revokeObjectURL(logoPreview)
  }, [logoPreview])

  function pickLogo(file: File | undefined) {
    if (!file) {
      setLogoFile(null)
      setLogoPreview('')
      setLogoUrl('')
      return
    }
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setError('Logo must be a JPG or PNG image.')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Logo must be 2 MB or smaller.')
      return
    }
    setError('')
    setLogoFile(file)
    setLogoPreview(URL.createObjectURL(file))
    setLogoUrl('')
  }

  async function uploadLogo(): Promise<string | null> {
    if (!logoFile) return logoUrl.trim()
    setUploadingLogo(true)
    try {
      const bytes = new Uint8Array(await logoFile.arrayBuffer())
      let binary = ''
      const chunk = 0x8000
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
      }
      const response = await fetch('/api/upload-logo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contentType: logoFile.type, data: btoa(binary) }),
      })
      const data: any = await response.json().catch(() => ({}))
      if (!response.ok || !data?.url) throw new Error(data?.error ?? 'Logo upload failed.')
      setLogoUrl(String(data.url))
      return String(data.url)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Logo upload failed.')
      return null
    } finally {
      setUploadingLogo(false)
    }
  }

  function validateStep1(): boolean {
    if (!name.trim()) { setError('Token name is required.'); return false }
    if (name.trim().length > 64) { setError('Token name is too long (max 64 characters).'); return false }
    if (!symbol.trim()) { setError('Token symbol is required.'); return false }
    if (symbol.trim().length > 12) { setError('Token symbol is too long (max 12 characters).'); return false }
    if (!Number.isInteger(decimalsNum) || decimalsNum < 0 || decimalsNum > 36) {
      setError('Decimals must be a whole number between 0 and 36.');
      return false
    }
    if (!supplyBig) { setError('Enter a valid total supply greater than zero.'); return false }
    if (!logoFile && logoUrl.trim()) {
      try {
        const u = new URL(logoUrl.trim())
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error('bad protocol')
      } catch {
        setError('Logo URL must be a valid http or https URL, or leave it empty.');
        return false
      }
    }
    setError('')
    return true
  }

  function validateStep2(): boolean {
    const slipErr = slippageError(slippageStr)
    if (slipErr) { setError(slipErr); return false }
    if (!tokenLiqBig || !quoteLiqBig) { setError('Enter both liquidity amounts.'); return false }
    if (supplyBig && tokenLiqBig > supplyBig) { setError('Token liquidity cannot exceed total supply.'); return false }
    if (quoteBalance !== undefined && quoteLiqBig > quoteBalance) {
      if (quoteKey === 'weth' && canAutoWrap) {
        setError('')
        return true
      }
      if (quoteKey === 'weth') {
        setError(
          `Not enough WETH or native QMS. You have ${fmtUnits(quoteBalance, 18)} WETH and ${fmtUnits(nativeBal.data?.value, 18)} QMS (0.01 QMS is reserved for gas). The launch needs ${fmtUnits(wethShortfall, 18)} more QMS to wrap. Lower the liquidity amount or top up QMS.`,
        )
      } else {
        setError(
          `Insufficient ${quoteCfg.label} balance. You have ${fmtUnits(quoteBalance, quoteCfg.decimals)} ${quoteCfg.label}. Claim free test tokens on the Faucet page or lower the liquidity amount.`,
        )
      }
      return false
    }
    setError('')
    return true
  }

  function refresh() {
    quoteBal.refetch()
    quoteAllow.refetch()
    nativeBal.refetch()
    lastLaunchedRead.refetch()
    launchedCountRead.refetch()
  }

  async function handleApproveQuote(): Promise<boolean> {
    if (!quoteLiqBig || !factoryAddr) return false
    return approveTx.run(
      { address: quoteCfg.address, abi: erc20Abi, functionName: 'approve', args: [factoryAddr, quoteLiqBig] },
      refresh,
    )
  }

  // One button: approve (if needed) and then launch in the same flow, so the
  // process cannot stall between approve and launch with funds untouched.
  async function handleApproveAndLaunch() {
    if (!factoryAddr || !supplyBig || !tokenLiqBig || !quoteLiqBig) return
    if (!validateStep2()) return
    // The launch factory pulls WETH (not native QMS), so wrap the shortfall
    // first when the user pays the liquidity in wrapped QMS.
    if (quoteKey === 'weth' && wethShortfall > 0n) {
      const okWrap = await wrapTx.run(
        { address: ADDR.weth, abi: wethAbi, functionName: 'deposit', value: wethShortfall },
        refresh,
      )
      if (!okWrap) return
    }
    if (needsApprove) {
      const okApprove = await handleApproveQuote()
      if (!okApprove) return
    }
    await handleLaunch()
  }

  async function handleLaunch() {
    if (!factoryAddr || !supplyBig || !tokenLiqBig || !quoteLiqBig) return
    const finalLogoUrl = await uploadLogo()
    if (finalLogoUrl === null) return
    const ok = await launchTx.run(
      {
        address: factoryAddr,
        abi: launchFactoryAbi,
        functionName: 'launchToken',
        args: [
          {
            name: name.trim(),
            symbol: symbol.trim().toUpperCase(),
            decimals: decimalsNum,
            totalSupply: supplyBig,
            logoUrl: finalLogoUrl,
            description: description.trim(),
            quoteToken: quoteCfg.address,
            tokenLiquidity: tokenLiqBig,
            quoteLiquidity: quoteLiqBig,
            tokenMinimum,
            quoteMinimum,
            renounceOwnership: renounce,
          },
        ],
      },
      () => {
        refresh()
      },
    )
    if (ok) {
      const res = await lastLaunchedRead.refetch()
      const token = res?.data as string | undefined
      if (token && token !== zeroAddress) {
        setLaunchResult({
          name: name.trim(),
          symbol: symbol.trim().toUpperCase(),
          supply: fmtUnits(supplyBig, decimalsNum),
          address: token,
          logoUrl: finalLogoUrl,
          preview: logoPreview || undefined,
        })
        setShowResult(true)
      }
    }
  }

  function resetAll() {
    setStep(1)
    setError('')
    setLaunchResult(null)
    setShowResult(false)
    setName('')
    setSymbol('')
    setSupplyStr('')
    setDecimalsStr('18')
    setLogoFile(null)
    setLogoUrl('')
    if (logoPreview.startsWith('blob:')) URL.revokeObjectURL(logoPreview)
    setLogoPreview('')
    setDescription('')
    setQuoteKey('kusdc')
    setTokenLiqStr('')
    setQuoteLiqStr('')
    setSlippageStr('0.5')
    setRenounce(false)
    launchTx.reset()
    approveTx.reset()
    wrapTx.reset()
  }

  const steps = ['Create token', 'Pool and liquidity', 'Review and launch', 'Done']

  return (
    <div className="stack">
      <section className="card">
        <h2 className="row page-title" style={{ marginTop: 0 }}>
          <Rocket size={20} /> Launch a token
        </h2>
        <p className="muted">
          Fixed supply. No mint function. No transfer tax. No blacklist. You approve the quote token once,
          then one launch transaction deploys the token, creates the pair, and seeds liquidity.
        </p>
        {!factoryAddr && (
          <div className="alert alert-error">Launch factory is not configured in deployments yet.</div>
        )}
        <div className="stepper" style={{ marginTop: 14 }}>
          {steps.map((label, i) => (
            <div
              key={label}
              className={`stepper-step${step === i + 1 ? ' active' : step > i + 1 ? ' done' : ''}`}
              aria-current={step === i + 1 ? 'step' : undefined}
            >
              <span className="stepper-dot">{step > i + 1 ? <Check size={12} /> : i + 1}</span>
              <span>{label}</span>
            </div>
          ))}
        </div>
        {error && <div className="alert alert-error">{error}</div>}
      </section>

      {step === 1 && (
        <div className="page-grid">
          <section className="card">
            <h3 style={{ marginTop: 0 }}>1. Token details</h3>
            <label className="field-label">Name</label>
            <input className="input" placeholder="My Token" value={name} onChange={(e) => setName(e.target.value)} />
            <label className="field-label">Symbol</label>
            <input className="input numbers" placeholder="MYTOKEN" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
            <label className="field-label">Total supply</label>
            <input className="input numbers" inputMode="decimal" placeholder="1000000" value={supplyStr} onChange={(e) => setSupplyStr(e.target.value)} />
            <label className="field-label">Decimals (default 18)</label>
            <input className="input numbers" inputMode="numeric" value={decimalsStr} onChange={(e) => setDecimalsStr(e.target.value)} />
            <label className="field-label">Logo (optional, JPG or PNG, max 2 MB)</label>
            <input
              ref={logoInputRef}
              type="file"
              accept="image/png,image/jpeg"
              hidden
              onChange={(e) => pickLogo(e.target.files?.[0])}
            />
            <button
              type="button"
              className="btn btn-secondary full"
              disabled={uploadingLogo}
              onClick={() => logoInputRef.current?.click()}
            >
              <Upload size={14} />
              {logoFile
                ? logoFile.name.length > 32 ? `${logoFile.name.slice(0, 29)}…` : logoFile.name
                : 'Choose JPG or PNG'}
            </button>
            {logoFile && (
              <button
                type="button"
                className="btn btn-ghost full"
                onClick={() => {
                  if (logoInputRef.current) logoInputRef.current.value = ''
                  pickLogo(undefined)
                }}
              >
                Remove logo
              </button>
            )}
            {logoPreview && (
              <img src={logoPreview} alt="Logo preview" style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 12, marginTop: 8 }} />
            )}
            {uploadingLogo && <p className="muted small">Uploading logo…</p>}
            {import.meta.env.DEV && (
              <details style={{ marginTop: 6 }}>
                <summary className="muted small">Dev only: paste an image URL instead</summary>
                <input className="input numbers" placeholder="https://example.com/logo.png" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} />
              </details>
            )}
            <label className="field-label">Description (optional)</label>
            <textarea className="input" rows={3} placeholder="What is this token for?" value={description} onChange={(e) => setDescription(e.target.value)} />
            <button className="btn btn-primary full" onClick={() => { if (validateStep1()) setStep(2) }}>Continue to pool</button>
          </section>

          <section className="card">
            <h3 style={{ marginTop: 0 }}>Live preview</h3>
            <div className="row">
              {logoPreview ? (
                <img src={logoPreview} alt="Logo preview" style={{ width: 46, height: 46, objectFit: 'cover', borderRadius: 10 }} />
              ) : (
                <TokenAvatar address={previewAddr} symbol={symbol || '?'} logoUrl={logoUrl.trim()} size={46} resolveFromChain={false} />
              )}
              <div>
                <div style={{ fontWeight: 850 }}>{name.trim() || 'Your Token'}</div>
                <div className="muted small numbers">{symbol.trim().toUpperCase() || 'TOKEN'} · {decimalsNum} decimals</div>
              </div>
            </div>
            <p className="muted">{description.trim() || 'Your description will appear here.'}</p>
            <div className="kv"><span>Total supply</span><b>{supplyStr || '—'}</b></div>
            <div className="kv"><span>Supply type</span><b>Fixed, minted once at deploy</b></div>
            <div className="kv"><span>Creator keeps after liquidity</span><b>{supplyBig && tokenLiqBig === null ? 'Set liquidity in step 2' : 'Supply minus initial liquidity'}</b></div>
          </section>
        </div>
      )}

      {step === 2 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>2. Pool and initial liquidity</h3>
          <label className="field-label">Quote token</label>
          <div className="row">
            <button className={`btn ${quoteKey === 'kusdc' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setQuoteKey('kusdc')}>kUSDC</button>
            <button className={`btn ${quoteKey === 'weth' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setQuoteKey('weth')}>WETH (wrapped QMS)</button>
          </div>

          <label className="field-label">{symbol.trim().toUpperCase() || 'Token'} liquidity amount</label>
          <div className="row">
            <input className="input grow numbers" inputMode="decimal" placeholder="0.0" value={tokenLiqStr} onChange={(e) => setTokenLiqStr(e.target.value)} />
            <button
              className="btn btn-ghost"
              onClick={() => {
                if (supplyBig) setTokenLiqStr(fmtUnits(supplyBig / 2n, decimalsNum))
              }}
            >
              50% of supply
            </button>
          </div>

          <label className="field-label">{quoteCfg.label} liquidity amount</label>
          <input className="input numbers" inputMode="decimal" placeholder="0.0" value={quoteLiqStr} onChange={(e) => setQuoteLiqStr(e.target.value)} />
          <div className="muted small">
            Your {quoteCfg.label} balance: {fmtUnitsShort(quoteBalance, quoteCfg.decimals)} · Allowance to launch factory:{' '}
            {fmtUnitsShort(quoteAllow.data as bigint | undefined, quoteCfg.decimals)}
          </div>
          {quoteKey === 'weth' && (
            <div className="muted small">
              Native QMS balance: {fmtUnitsShort(nativeBal.data?.value, 18)} · 0.01 QMS is reserved for gas.
              {wethShortfall > 0n && canAutoWrap && (
                <> The launch will wrap {fmtUnits(wethShortfall, 18)} QMS into WETH first.</>
              )}
            </div>
          )}

          <label className="field-label">Slippage tolerance (%)</label>
          <input className="input numbers" inputMode="decimal" value={slippageStr} onChange={(e) => setSlippageStr(e.target.value)} />
          {slippageError(slippageStr) && <p className="error-text">{slippageError(slippageStr)}</p>}

          <label className="row" style={{ marginTop: 14 }}>
            <input type="checkbox" checked={renounce} onChange={(e) => setRenounce(e.target.checked)} />
            <span>Renounce ownership after launch (optional)</span>
          </label>
          <p className="muted small">Renouncing sends the token owner to the zero address in the same launch transaction. This cannot be undone.</p>

          <div className="row">
            <button className="btn btn-ghost" onClick={() => setStep(1)}>Back</button>
            <button className="btn btn-primary" disabled={!factoryAddr} onClick={() => { if (validateStep2()) setStep(3) }}>Review launch</button>
          </div>
        </section>
      )}

      {step === 3 && factoryAddr && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>3. Review and launch</h3>
          <div className="kv"><span>Token</span><b>{name.trim()} ({symbol.trim().toUpperCase()})</b></div>
          <div className="kv"><span>Total supply</span><b>{fmtUnits(supplyBig ?? undefined, decimalsNum)} {symbol.trim().toUpperCase()}</b></div>
          <div className="kv"><span>Decimals</span><b>{decimalsNum}</b></div>
          <div className="kv"><span>Pair</span><b>{symbol.trim().toUpperCase()}/{quoteCfg.label}</b></div>
          <div className="kv"><span>Token liquidity</span><b>{fmtUnits(tokenLiqBig ?? undefined, decimalsNum)}</b></div>
          <div className="kv"><span>Quote liquidity</span><b>{fmtUnits(quoteLiqBig ?? undefined, quoteCfg.decimals)} {quoteCfg.label}</b></div>
          <div className="kv"><span>Minimums (slippage)</span><b>{fmtUnitsShort(tokenMinimum, decimalsNum, 8)} / {fmtUnitsShort(quoteMinimum, quoteCfg.decimals, 8)}</b></div>
          <div className="kv"><span>Renounce ownership</span><b>{renounce ? 'Yes' : 'No'}</b></div>
          <div className="kv"><span>Launch factory</span><b>{factoryAddr}</b></div>

          <div className="alert alert-info">
            <ShieldCheck size={16} style={{ verticalAlign: 'text-bottom' }} /> Safety by design: fixed supply minted once at
            deployment, no public mint function, no transfer tax, and no blacklist in this token contract. Your quote
            tokens go straight into the pool in the launch transaction.
          </div>
          {quoteKey === 'weth' && wethShortfall > 0n && canAutoWrap && (
            <div className="alert alert-info">
              This launch will wrap {fmtUnits(wethShortfall, 18)} QMS into WETH first, then approve and launch. You will
              be asked to sign {needsApprove ? 3 : 2} transactions.
            </div>
          )}
          {insufficientQuote && (
            <div className="alert alert-error">
              Insufficient {quoteCfg.label}. Lower the liquidity amount or get more QMS / kUSDC first.
            </div>
          )}
          <p className="muted small">
            Transactions: 1) Approve the quote token to the launch factory if needed. 2) Launch. The factory deploys
            the token, creates the pair, seeds liquidity through the Router, returns your remaining supply, and
            renounces ownership only if you ticked that box.
          </p>

          {!isConnected && <div className="alert">Connect your wallet first.</div>}
          <button
            className={`btn ${needsApprove ? 'btn-secondary' : 'btn-primary'} full`}
            disabled={
              !isConnected ||
              !tokenLiqBig ||
              !quoteLiqBig ||
              quoteBalance === undefined ||
              insufficientQuote ||
              approveTx.state.status === 'preparing' ||
              approveTx.state.status === 'signing' ||
              approveTx.state.status === 'pending' ||
              wrapTx.state.status === 'preparing' ||
              wrapTx.state.status === 'signing' ||
              wrapTx.state.status === 'pending' ||
              launchTx.state.status === 'preparing' ||
              launchTx.state.status === 'signing' ||
              launchTx.state.status === 'pending'
            }
            onClick={handleApproveAndLaunch}
          >
            <Rocket size={17} />{' '}
            {quoteKey === 'weth' && wethShortfall > 0n
              ? needsApprove
                ? 'Wrap, Approve & Launch token'
                : 'Wrap & Launch token'
              : needsApprove
                ? 'Approve & Launch token'
                : 'Launch token'}
          </button>
          <TxStatus state={wrapTx.state} />
          <TxStatus state={approveTx.state} />
          <TxStatus state={launchTx.state} />
          <div className="row">
            <button className="btn btn-ghost" onClick={() => setStep(2)}>Back</button>
          </div>
        </section>
      )}

      {step === 4 && (
        <section className="card">
          <h3 className="row" style={{ marginTop: 0 }}>
            <Check size={20} className="good-text check-pop" /> Done
          </h3>
          {launchedTokenAddr && launchedTokenAddr !== zeroAddress ? (
            <>
              <div className="kv"><span>Token</span><b>{launchedTokenAddr}</b></div>
              <div className="kv"><span>Pair</span><b>{launchedPair && launchedPair !== zeroAddress ? launchedPair : 'created in launch tx'}</b></div>
              <div className="row">
                <a className="btn btn-ghost" href={explorerAddress(launchedTokenAddr)} target="_blank" rel="noreferrer">Token on explorer</a>
                {launchedPair && launchedPair !== zeroAddress && (
                  <Link className="btn btn-primary" to={`/market/${launchedPair}`}>Open token page</Link>
                )}
                {launchedPair && launchedPair !== zeroAddress && (
                  <Link className="btn btn-secondary" to={`/dex?pair=${launchedPair}`}>Swap this token</Link>
                )}
              </div>
              <p className="muted small">Market statistics may need one or two blocks before this new pair appears in search.</p>
            </>
          ) : (
            <p className="muted">Launch transaction succeeded. Refresh in a few seconds to load the new token address from the factory, or check the transaction on the explorer.</p>
          )}
          <div className="row">
            <Link to="/market" className="btn btn-secondary">Open Market</Link>
            <button className="btn btn-ghost" onClick={resetAll}>Launch another token</button>
          </div>
          <TxStatus state={launchTx.state} />
        </section>
      )}

      {showResult && launchResult && (
        <LaunchSuccessPopup result={launchResult} onClose={() => setShowResult(false)} />
      )}
    </div>
  )
}
