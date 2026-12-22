import { useState } from 'react'
import { formatUnits, isAddress, parseUnits, zeroAddress, type Address } from 'viem'
import { useAccount, useBalance, useReadContracts } from 'wagmi'
import { Link } from 'react-router-dom'
import { ExternalLink, Landmark, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react'
import { ADDR, STABLE } from '../lib/addresses'
import { erc20Abi, mockOracleAbi, pairAbi, vaultAbi } from '../lib/abis'
import { fmtRatioBps, fmtUnits, fmtUnitsShort, fmtUsd8, shortAddr, spendableBalance } from '../lib/format'
import { useTx } from '../lib/useTx'
import { explorerAddress } from '../lib/chain'
import TxStatus from '../components/TxStatus'
import TokenAvatar from '../components/TokenAvatar'

type Action = 'deposit' | 'borrow' | 'repay' | 'withdraw'
type Asset = 'qms' | 'weth'

const ACTIONS: { id: Action; label: string }[] = [
  { id: 'deposit', label: 'Deposit' },
  { id: 'borrow', label: 'Borrow' },
  { id: 'repay', label: 'Repay' },
  { id: 'withdraw', label: 'Withdraw' },
]

function parseAmt(input: string): bigint | null {
  try {
    const raw = input.trim()
    if (!raw) return null
    const value = parseUnits(raw, 18)
    return value > 0n ? value : null
  } catch {
    return null
  }
}

function fmtUsd18(value: bigint | undefined): string {
  if (value === undefined) return '-'
  const n = Number(formatUnits(value, 18))
  if (!Number.isFinite(n)) return '-'
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
}

function fmtTimestamp(value: bigint | undefined): string {
  if (!value || value === 0n) return '-'
  return new Date(Number(value) * 1000).toLocaleString()
}

function healthClass(ratio: bigint | undefined, minRatio: bigint | undefined, threshold: bigint | undefined): string {
  if (ratio === undefined) return ''
  if (minRatio !== undefined && ratio >= minRatio) return 'ok'
  if (threshold !== undefined && ratio >= threshold) return 'warn'
  return 'danger'
}

function maxString(value: bigint | undefined): string {
  return value === undefined ? '' : formatUnits(value, 18)
}

export default function StablecoinPage() {
  const { address, isConnected } = useAccount()
  const vault = STABLE.vault
  const lusd = STABLE.lusd
  const tcol = STABLE.tcol
  const pair = STABLE.pairLusdWeth
  const vaultAddr = vault ?? zeroAddress
  const lusdAddr = lusd ?? zeroAddress
  const tcolAddr = tcol ?? zeroAddress
  const wethOracleAddr = STABLE.tcolOracle ?? zeroAddress
  const nativeOracleAddr = STABLE.nativeOracle ?? zeroAddress

  const [action, setAction] = useState<Action>('deposit')
  const [asset, setAsset] = useState<Asset>('qms')
  const [depositStr, setDepositStr] = useState('')
  const [mintStr, setMintStr] = useState('')
  const [repayStr, setRepayStr] = useState('')
  const [withdrawStr, setWithdrawStr] = useState('')
  const [liqOwner, setLiqOwner] = useState('')
  const [liqAmountStr, setLiqAmountStr] = useState('')
  const [wethPriceStr, setWethPriceStr] = useState('')
  const [qmsPriceStr, setQmsPriceStr] = useState('')

  const collateralTx = useTx()
  const debtTx = useTx()
  const liqTx = useTx()
  const adminTx = useTx()

  const protocolEnabled = !!vault && !!lusd && !!tcol

  const accountReads = useReadContracts({
    contracts: [
      { address: vaultAddr, abi: vaultAbi, functionName: 'getVaultAccount', args: [address ?? zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'getCollateralValue18', args: [address ?? zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'getCollateralRatioBps', args: [address ?? zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'getMaxAdditionalDebt', args: [address ?? zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'isLiquidatable', args: [address ?? zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'getLiquidationPriceTcol', args: [address ?? zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'getLiquidationPriceNative', args: [address ?? zeroAddress] },
      { address: lusdAddr, abi: erc20Abi, functionName: 'balanceOf', args: [address ?? zeroAddress] },
      { address: lusdAddr, abi: erc20Abi, functionName: 'allowance', args: [address ?? zeroAddress, vaultAddr] },
      { address: tcolAddr, abi: erc20Abi, functionName: 'balanceOf', args: [address ?? zeroAddress] },
      { address: tcolAddr, abi: erc20Abi, functionName: 'allowance', args: [address ?? zeroAddress, vaultAddr] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'minCollateralRatioBps' },
      { address: vaultAddr, abi: vaultAbi, functionName: 'liquidationThresholdBps' },
      { address: vaultAddr, abi: vaultAbi, functionName: 'liquidationBonusBps' },
      { address: vaultAddr, abi: vaultAbi, functionName: 'maxPriceAge' },
      { address: vaultAddr, abi: vaultAbi, functionName: 'paused' },
      { address: wethOracleAddr, abi: mockOracleAbi, functionName: 'latestPrice' },
      { address: nativeOracleAddr, abi: mockOracleAbi, functionName: 'latestPrice' },
      { address: wethOracleAddr, abi: mockOracleAbi, functionName: 'owner' },
      { address: nativeOracleAddr, abi: mockOracleAbi, functionName: 'owner' },
      { address: lusdAddr, abi: erc20Abi, functionName: 'totalSupply' },
      { address: pair ?? zeroAddress, abi: pairAbi, functionName: 'getReserves' },
      { address: pair ?? zeroAddress, abi: pairAbi, functionName: 'token0' },
    ],
    query: { enabled: protocolEnabled, refetchInterval: 12000 },
  } as any)

  const nativeBal = useBalance({
    address,
    query: { enabled: !!address, refetchInterval: 12000 },
  } as any)

  const rows = (accountReads.data as any[] | undefined) ?? []
  const val = <T,>(index: number): T | undefined => {
    const row = rows[index]
    return row?.status === 'success' ? (row.result as T) : undefined
  }

  const vaultAccount = val<readonly [bigint, bigint, bigint]>(0)
  const tcolAmount = vaultAccount?.[0] ?? 0n
  const nativeAmount = vaultAccount?.[1] ?? 0n
  const debt = vaultAccount?.[2] ?? 0n
  const collateralValue = val<bigint>(1)
  const ratio = val<bigint>(2)
  const maxAdditionalDebt = val<bigint>(3)
  const liquidatable = val<boolean>(4) ?? false
  const liqPriceTcol = val<bigint>(5)
  const liqPriceNative = val<bigint>(6)
  const lusdBal = val<bigint>(7) ?? 0n
  const lusdAllow = val<bigint>(8) ?? 0n
  const wethBal = val<bigint>(9) ?? 0n
  const wethAllow = val<bigint>(10) ?? 0n
  const minRatio = val<bigint>(11)
  const threshold = val<bigint>(12)
  const bonus = val<bigint>(13)
  const maxPriceAge = val<bigint>(14)
  const paused = val<boolean>(15) ?? false
  const wethOracle = val<readonly [bigint, bigint]>(16)
  const nativeOracle = val<readonly [bigint, bigint]>(17)
  const wethOracleOwner = val<Address>(18)
  const nativeOracleOwner = val<Address>(19)
  const lusdSupply = val<bigint>(20)
  const pairReserves = val<readonly [bigint, bigint, number]>(21)
  const pairToken0 = val<Address>(22)
  const lusdIsToken0 = !!pairToken0 && !!lusd && pairToken0.toLowerCase() === lusd.toLowerCase()
  const lusdReserve = pairReserves ? (lusdIsToken0 ? pairReserves[0] : pairReserves[1]) : undefined
  const wethReserve = pairReserves ? (lusdIsToken0 ? pairReserves[1] : pairReserves[0]) : undefined
  const qmsBal = nativeBal.data?.value
  const qmsSpendable = spendableBalance(qmsBal, true) ?? 0n

  const targetRaw = liqOwner.trim()
  const targetIsAddress = isAddress(targetRaw)
  const targetValid = targetIsAddress && targetRaw.toLowerCase() !== address?.toLowerCase()
  const targetReads = useReadContracts({
    contracts: [
      { address: vaultAddr, abi: vaultAbi, functionName: 'getVaultAccount', args: [targetIsAddress ? targetRaw : zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'getCollateralRatioBps', args: [targetIsAddress ? targetRaw : zeroAddress] },
      { address: vaultAddr, abi: vaultAbi, functionName: 'isLiquidatable', args: [targetIsAddress ? targetRaw : zeroAddress] },
    ],
    query: { enabled: protocolEnabled && targetValid, refetchInterval: 12000 },
  } as any)
  const targetRows = (targetReads.data as any[] | undefined) ?? []
  const targetVal = <T,>(index: number): T | undefined => {
    const row = targetRows[index]
    return row?.status === 'success' ? (row.result as T) : undefined
  }
  const targetAccount = targetVal<readonly [bigint, bigint, bigint]>(0)
  const targetDebt = targetAccount?.[2] ?? 0n
  const targetRatio = targetVal<bigint>(1)
  const targetLiquidatable = targetVal<boolean>(2) ?? false

  const depositAmt = parseAmt(depositStr)
  const depositMax = asset === 'weth' ? wethBal : qmsSpendable
  const depositError =
    depositStr.trim() === ''
      ? null
      : depositAmt === null
        ? 'Enter a valid amount.'
        : depositAmt > depositMax
          ? `Not enough ${asset === 'weth' ? 'WETH' : 'QMS'}.`
          : null
  const needsWethApproval = asset === 'weth' && depositAmt !== null && wethAllow < depositAmt

  const mintAmt = parseAmt(mintStr)
  const mintMax = maxAdditionalDebt ?? 0n
  const mintError =
    mintStr.trim() === ''
      ? null
      : mintAmt === null
        ? 'Enter a valid amount.'
        : mintAmt > mintMax
          ? `At most ${fmtUnitsShort(mintMax, 18)} LiberUSD can be minted with this collateral.`
          : null

  const repayAmt = parseAmt(repayStr)
  const repayMax = debt < lusdBal ? debt : lusdBal
  const repayError =
    repayStr.trim() === ''
      ? null
      : repayAmt === null
        ? 'Enter a valid amount.'
        : repayAmt > lusdBal
          ? 'Not enough LiberUSD in your wallet.'
          : repayAmt > debt
            ? 'Amount is larger than your debt.'
            : null
  const needsLusdApproval = repayAmt !== null && lusdAllow < repayAmt

  const withdrawAmt = parseAmt(withdrawStr)
  const withdrawMax = asset === 'weth' ? tcolAmount : nativeAmount
  const withdrawError =
    withdrawStr.trim() === ''
      ? null
      : withdrawAmt === null
        ? 'Enter a valid amount.'
        : withdrawAmt > withdrawMax
          ? `You only have ${fmtUnitsShort(withdrawMax, 18)} ${asset === 'weth' ? 'WETH' : 'QMS'} deposited.`
          : null

  const liqAmt = parseAmt(liqAmountStr)
  const liqMax = targetDebt < lusdBal ? targetDebt : lusdBal
  const liqError =
    liqAmountStr.trim() === ''
      ? null
      : liqAmt === null
        ? 'Enter a valid amount.'
        : liqAmt > lusdBal
          ? 'Not enough LiberUSD in your wallet.'
          : liqAmt > targetDebt
            ? 'Amount is larger than the target debt.'
            : null
  const needsLiqApproval = liqAmt !== null && lusdAllow < liqAmt

  const isOracleOwner =
    !!address &&
    ((wethOracleOwner && wethOracleOwner.toLowerCase() === address.toLowerCase()) ||
      (nativeOracleOwner && nativeOracleOwner.toLowerCase() === address.toLowerCase()))

  const health = healthClass(ratio, minRatio, threshold)
  const ratioPercent = (() => {
    if (ratio === undefined) return 0
    if (ratio > 1000000n) return 100
    return Math.min(100, Math.max(0, Number(ratio) / 200))
  })()

  function refresh() {
    accountReads.refetch()
    nativeBal.refetch()
  }

  function refreshTarget() {
    targetReads.refetch()
  }

  async function approveWeth() {
    if (!vault || !tcol || !depositAmt) return
    await collateralTx.run(
      { address: tcol, abi: erc20Abi, functionName: 'approve', args: [vault, depositAmt] },
      refresh,
      'WETH approved.',
    )
  }

  async function handleDeposit() {
    if (!vault || !depositAmt || depositError) return
    if (asset === 'weth') {
      if (!tcol) return
      if (wethAllow < depositAmt) {
        await approveWeth()
        return
      }
      await collateralTx.run(
        { address: vault, abi: vaultAbi, functionName: 'depositTcol', args: [depositAmt] },
        () => {
          refresh()
          setDepositStr('')
        },
        'WETH deposited.',
      )
    } else {
      await collateralTx.run(
        { address: vault, abi: vaultAbi, functionName: 'depositNative', args: [], value: depositAmt },
        () => {
          refresh()
          setDepositStr('')
        },
        'QMS deposited.',
      )
    }
  }

  async function handleMint() {
    if (!vault || !mintAmt || mintError) return
    await debtTx.run(
      { address: vault, abi: vaultAbi, functionName: 'mintLusd', args: [mintAmt] },
      () => {
        refresh()
        setMintStr('')
      },
      'LiberUSD minted.',
    )
  }

  async function handleRepay() {
    if (!vault || !lusd || !repayAmt || repayError) return
    if (lusdAllow < repayAmt) {
      await debtTx.run(
        { address: lusd, abi: erc20Abi, functionName: 'approve', args: [vault, repayAmt] },
        refresh,
        'LiberUSD approved.',
      )
      return
    }
    await debtTx.run(
      { address: vault, abi: vaultAbi, functionName: 'repay', args: [repayAmt] },
      () => {
        refresh()
        setRepayStr('')
      },
      'Debt repaid.',
    )
  }

  async function handleWithdraw() {
    if (!vault || !withdrawAmt || withdrawError) return
    if (asset === 'weth') {
      await collateralTx.run(
        { address: vault, abi: vaultAbi, functionName: 'withdrawTcol', args: [withdrawAmt] },
        () => {
          refresh()
          setWithdrawStr('')
        },
        'WETH withdrawn.',
      )
    } else {
      await collateralTx.run(
        { address: vault, abi: vaultAbi, functionName: 'withdrawNative', args: [withdrawAmt] },
        () => {
          refresh()
          setWithdrawStr('')
        },
        'QMS withdrawn.',
      )
    }
  }

  async function handleLiquidate() {
    if (!vault || !lusd || !targetValid || !targetLiquidatable || !liqAmt || liqError) return
    if (lusdAllow < liqAmt) {
      await liqTx.run(
        { address: lusd, abi: erc20Abi, functionName: 'approve', args: [vault, liqAmt] },
        refreshTarget,
        'LiberUSD approved.',
      )
      return
    }
    await liqTx.run(
      { address: vault, abi: vaultAbi, functionName: 'liquidate', args: [targetRaw as Address, liqAmt] },
      () => {
        refresh()
        refreshTarget()
        setLiqAmountStr('')
      },
      'Vault liquidated.',
    )
  }

  async function updateOracle(which: 'weth' | 'qms') {
    const raw = (which === 'weth' ? wethPriceStr : qmsPriceStr).trim()
    if (!/^\d+(?:\.\d{1,8})?$/.test(raw)) return
    const price = parseUnits(raw, 8)
    if (price <= 0n) return
    const oracle = which === 'weth' ? STABLE.tcolOracle : STABLE.nativeOracle
    if (!oracle) return
    await adminTx.run(
      { address: oracle, abi: mockOracleAbi, functionName: 'setPrice', args: [price] },
      refresh,
      'Price feed updated.',
    )
  }

  if (!vault || !lusd || !tcol) {
    return (
      <div className="stack">
        <section className="card">
          <h2 style={{ marginTop: 0 }}>LiberUSD stablecoin</h2>
          <div className="alert alert-warn">
            This deployment does not include a LiberUSD Vault. Redeploy the stablecoin contracts and update
            <span className="numbers"> deployments/qms-testnet.json</span>.
          </div>
        </section>
      </div>
    )
  }

  const activeTx = action === 'borrow' || action === 'repay' ? debtTx : collateralTx
  const activeBalance = asset === 'weth' ? wethBal : qmsBal

  return (
    <div className="stack stable-page">
      <section className="card stable-hero">
        <div className="stable-hero-head">
          <TokenAvatar address={lusd} symbol="LiberUSD" size={52} />
          <div className="grow" style={{ minWidth: 0 }}>
            <h2 className="page-title" style={{ margin: 0 }}>
              LiberUSD
              <span className={`badge ${paused ? 'badge-warn' : 'badge-ok'}`} style={{ marginLeft: 8 }}>
                {paused ? 'Paused' : 'Live on testnet'}
              </span>
            </h2>
            <p className="muted small" style={{ margin: '4px 0 0' }}>
              Mint LiberUSD against WETH or native QMS. Repay LiberUSD to unlock your collateral.
            </p>
          </div>
        </div>

        <p>
          LiberUSD is a testnet collateralized debt position (CDP) stablecoin. Collateral prices come from
          administrator-managed testnet feeds, not market data. This is experimental, unaudited software and LiberUSD
          has no real value.
        </p>

        <div className="stable-stats">
          <div>
            <span>LiberUSD total supply</span>
            <b>{fmtUnitsShort(lusdSupply, 18)} LiberUSD</b>
          </div>
          <div>
            <span>LiberUSD/WETH pool</span>
            <b>
              {fmtUnitsShort(lusdReserve, 18)} LiberUSD / {fmtUnitsShort(wethReserve, 18)} WETH
            </b>
          </div>
          <div>
            <span>Collateral prices (mock testnet feed)</span>
            <b>
              WETH {fmtUsd8(wethOracle?.[0])} · QMS {fmtUsd8(nativeOracle?.[0])}
            </b>
          </div>
        </div>

        <div className="row" style={{ marginBottom: 4 }}>
          <Link className="btn btn-primary" to={`/dex?from=${ADDR.weth}&to=${lusd}`}>
            Get LiberUSD on Swap
          </Link>
          <Link className="btn btn-secondary" to={`/liquidity?tokenA=${lusd}&tokenB=${STABLE.tcol ?? ''}`}>
            Add LiberUSD/WETH liquidity
          </Link>
          <a className="btn btn-ghost" href={explorerAddress(vault)} target="_blank" rel="noreferrer">
            Vault on QMSScan <ExternalLink size={13} />
          </a>
        </div>

        <details className="details-block">
          <summary>Contract addresses</summary>
          <div className="stable-addresses">
            <span className="numbers">LiberUSD {lusd}</span>
            <span className="numbers">Vault {vault}</span>
            <span className="numbers">Collateral WETH {tcol ?? '-'}</span>
          </div>
        </details>
      </section>

      <div className="stable-grid">
        <section className="card">
          <h2>Your vault</h2>
          {!isConnected ? (
            <p className="muted">Connect a wallet to open a vault.</p>
          ) : (
            <>
              <div className="stable-health">
                <div className="stable-health-track">
                  <span className={`stable-health-fill ${health}`} style={{ width: `${ratioPercent}%` }} />
                </div>
                <div className="row" style={{ justifyContent: 'space-between', margin: '6px 0 0' }}>
                  <span className="muted small">Collateral ratio</span>
                  <b className="numbers">{fmtRatioBps(ratio)}</b>
                </div>
                <div className="muted small">
                  Minimum {fmtRatioBps(minRatio)} · Liquidation threshold {fmtRatioBps(threshold)}
                </div>
              </div>

              {liquidatable && <div className="alert alert-warn">This vault is below the liquidation threshold. Repay or deposit more collateral.</div>}

              <div className="kv"><span>Collateral value</span><b>{fmtUsd18(collateralValue)}</b></div>
              <div className="kv"><span>WETH collateral</span><b>{fmtUnitsShort(tcolAmount, 18)} WETH</b></div>
              <div className="kv"><span>QMS collateral</span><b>{fmtUnitsShort(nativeAmount, 18)} QMS</b></div>
              <div className="kv"><span>LiberUSD debt</span><b>{fmtUnitsShort(debt, 18)} LiberUSD</b></div>
              <div className="kv"><span>Max additional LiberUSD</span><b>{fmtUnitsShort(maxAdditionalDebt, 18)} LiberUSD</b></div>
              <div className="kv"><span>Liquidation price (WETH)</span><b>{liqPriceTcol && liqPriceTcol > 0n ? fmtUsd8(liqPriceTcol) : '—'}</b></div>
              <div className="kv"><span>Liquidation price (QMS)</span><b>{liqPriceNative && liqPriceNative > 0n ? fmtUsd8(liqPriceNative) : '—'}</b></div>
              <div className="kv"><span>Wallet LiberUSD</span><b>{fmtUnitsShort(lusdBal, 18)} LiberUSD</b></div>
              <div className="kv"><span>Wallet WETH</span><b>{fmtUnitsShort(wethBal, 18)} WETH</b></div>
              <div className="kv"><span>Wallet QMS</span><b>{fmtUnitsShort(qmsBal, 18)} QMS</b></div>
            </>
          )}
        </section>

        <section className="card">
          <div className="stable-card-head">
            <h2 style={{ margin: 0 }}>Manage</h2>
            <button className="btn btn-ghost icon-btn" title="Refresh on-chain data" aria-label="Refresh" onClick={refresh}>
              <RefreshCw size={15} />
            </button>
          </div>

          {!isConnected ? (
            <p className="muted">Connect your wallet to deposit, borrow, repay, or withdraw.</p>
          ) : (
            <>
              <div className="action-tabs" role="tablist" aria-label="Vault action">
                {ACTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={action === item.id}
                    className={`action-tab${action === item.id ? ' active' : ''}`}
                    onClick={() => setAction(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {paused && action !== 'repay' && (
                <div className="alert alert-warn">The Vault is paused. Deposits, mints, and withdrawals are disabled.</div>
              )}

              {action === 'deposit' && (
                <>
                  <div className="segmented stable-asset-toggle" role="group" aria-label="Collateral asset">
                    <button
                      type="button"
                      aria-pressed={asset === 'qms'}
                      className={`segmented-item${asset === 'qms' ? ' active' : ''}`}
                      onClick={() => setAsset('qms')}
                    >
                      QMS
                    </button>
                    <button
                      type="button"
                      aria-pressed={asset === 'weth'}
                      className={`segmented-item${asset === 'weth' ? ' active' : ''}`}
                      onClick={() => setAsset('weth')}
                    >
                      WETH
                    </button>
                  </div>
                  <label className="field-label" htmlFor="deposit-amount">Deposit {asset === 'weth' ? 'WETH' : 'QMS'}</label>
                  <div className="row">
                    <input
                      id="deposit-amount"
                      className="input grow numbers"
                      inputMode="decimal"
                      placeholder="0.0"
                      value={depositStr}
                      onChange={(e) => setDepositStr(e.target.value)}
                    />
                    <button className="btn btn-ghost" onClick={() => setDepositStr(maxString(depositMax))}>Max</button>
                  </div>
                  <div className="muted small">
                    Wallet: {fmtUnitsShort(activeBalance, 18)} {asset === 'weth' ? 'WETH' : 'QMS'}
                    {asset === 'qms' && <span> · 0.01 QMS reserved for gas</span>}
                  </div>
                  {depositError && <div className="alert alert-error">{depositError}</div>}
                  {asset === 'weth' && needsWethApproval ? (
                    <button className="btn btn-primary full" disabled={!depositAmt || !!depositError} onClick={approveWeth}>
                      Approve WETH
                    </button>
                  ) : (
                    <button className="btn btn-primary full" disabled={!depositAmt || !!depositError || paused} onClick={handleDeposit}>
                      Deposit {asset === 'weth' ? 'WETH' : 'QMS'}
                    </button>
                  )}
                  <p className="muted small">
                    WETH is the wrapped QMS token used by LiberSwap. You can swap QMS to WETH on the Swap page.
                  </p>
                </>
              )}

              {action === 'borrow' && (
                <>
                  <label className="field-label" htmlFor="mint-amount">Mint LiberUSD</label>
                  <div className="row">
                    <input
                      id="mint-amount"
                      className="input grow numbers"
                      inputMode="decimal"
                      placeholder="0.0"
                      value={mintStr}
                      onChange={(e) => setMintStr(e.target.value)}
                    />
                    <button className="btn btn-ghost" onClick={() => setMintStr(maxString(mintMax))}>Max</button>
                  </div>
                  <div className="muted small">Available to mint: {fmtUnitsShort(mintMax, 18)} LiberUSD</div>
                  {mintError && <div className="alert alert-error">{mintError}</div>}
                  <button className="btn btn-primary full" disabled={!mintAmt || !!mintError || paused} onClick={handleMint}>
                    Mint LiberUSD
                  </button>
                  <p className="muted small">Minting increases your debt. Keep the ratio above {fmtRatioBps(minRatio)}.</p>
                </>
              )}

              {action === 'repay' && (
                <>
                  <label className="field-label" htmlFor="repay-amount">Repay LiberUSD</label>
                  <div className="row">
                    <input
                      id="repay-amount"
                      className="input grow numbers"
                      inputMode="decimal"
                      placeholder="0.0"
                      value={repayStr}
                      onChange={(e) => setRepayStr(e.target.value)}
                    />
                    <button className="btn btn-ghost" onClick={() => setRepayStr(maxString(repayMax))}>Max</button>
                  </div>
                  <div className="muted small">
                    Debt: {fmtUnitsShort(debt, 18)} LiberUSD · Wallet: {fmtUnitsShort(lusdBal, 18)} LiberUSD
                  </div>
                  {repayError && <div className="alert alert-error">{repayError}</div>}
                  <button className="btn btn-primary full" disabled={!repayAmt || !!repayError} onClick={handleRepay}>
                    {needsLusdApproval ? 'Approve LiberUSD' : 'Repay LiberUSD'}
                  </button>
                  <p className="muted small">Repaying burns LiberUSD and reduces your debt. Full repayment unlocks all collateral.</p>
                </>
              )}

              {action === 'withdraw' && (
                <>
                  <div className="segmented stable-asset-toggle" role="group" aria-label="Collateral asset">
                    <button
                      type="button"
                      aria-pressed={asset === 'qms'}
                      className={`segmented-item${asset === 'qms' ? ' active' : ''}`}
                      onClick={() => setAsset('qms')}
                    >
                      QMS
                    </button>
                    <button
                      type="button"
                      aria-pressed={asset === 'weth'}
                      className={`segmented-item${asset === 'weth' ? ' active' : ''}`}
                      onClick={() => setAsset('weth')}
                    >
                      WETH
                    </button>
                  </div>
                  <label className="field-label" htmlFor="withdraw-amount">Withdraw {asset === 'weth' ? 'WETH' : 'QMS'}</label>
                  <div className="row">
                    <input
                      id="withdraw-amount"
                      className="input grow numbers"
                      inputMode="decimal"
                      placeholder="0.0"
                      value={withdrawStr}
                      onChange={(e) => setWithdrawStr(e.target.value)}
                    />
                    <button className="btn btn-ghost" onClick={() => setWithdrawStr(maxString(withdrawMax))}>Max</button>
                  </div>
                  <div className="muted small">Deposited: {fmtUnitsShort(withdrawMax, 18)} {asset === 'weth' ? 'WETH' : 'QMS'}</div>
                  {withdrawError && <div className="alert alert-error">{withdrawError}</div>}
                  <button className="btn btn-primary full" disabled={!withdrawAmt || !!withdrawError || paused} onClick={handleWithdraw}>
                    Withdraw {asset === 'weth' ? 'WETH' : 'QMS'}
                  </button>
                  <p className="muted small">Withdrawals fail if they would drop your ratio below {fmtRatioBps(minRatio)}.</p>
                </>
              )}

              <TxStatus state={activeTx.state} />

              <div className="stable-links">
                <a href={explorerAddress(lusd)} target="_blank" rel="noreferrer">LiberUSD token <ExternalLink size={12} /></a>
                <a href={explorerAddress(vault)} target="_blank" rel="noreferrer">Vault <ExternalLink size={12} /></a>
                <a href={explorerAddress(tcol ?? '')} target="_blank" rel="noreferrer">WETH <ExternalLink size={12} /></a>
              </div>
            </>
          )}
        </section>
      </div>

      <section className="card">
        <h2>Liquidate an unhealthy vault</h2>
        <p className="muted small">
          If a vault falls below {fmtRatioBps(threshold)}, anyone can repay its LiberUSD debt and receive collateral at a
          {bonus !== undefined ? ` ${fmtRatioBps(bonus)}` : ' 5.00%'} bonus. Partial liquidations must repay at least 1%
          of the debt.
        </p>
        <div className="stable-grid">
          <div>
            <label className="field-label" htmlFor="liq-owner">Vault owner address</label>
            <input
              id="liq-owner"
              className="input numbers"
              placeholder="0x…"
              value={liqOwner}
              onChange={(e) => setLiqOwner(e.target.value)}
            />
            {liqOwner.trim() && !targetIsAddress && <div className="alert alert-error">Enter a valid address.</div>}
            {targetIsAddress && !targetValid && <div className="alert alert-error">You cannot liquidate your own vault.</div>}
            {targetValid && (
              <>
                <div className="kv"><span>Target debt</span><b>{fmtUnitsShort(targetDebt, 18)} LiberUSD</b></div>
                <div className="kv"><span>Target ratio</span><b>{fmtRatioBps(targetRatio)}</b></div>
                <div className="kv">
                  <span>Status</span>
                  <b>
                    {targetDebt === 0n ? (
                      <span className="muted">No debt</span>
                    ) : targetLiquidatable ? (
                      <span className="badge badge-danger">Liquidatable</span>
                    ) : (
                      <span className="badge badge-ok">Healthy</span>
                    )}
                  </b>
                </div>
              </>
            )}
          </div>
          <div>
            <label className="field-label" htmlFor="liq-amount">LiberUSD to repay</label>
            <div className="row">
              <input
                id="liq-amount"
                className="input grow numbers"
                inputMode="decimal"
                placeholder="0.0"
                value={liqAmountStr}
                onChange={(e) => setLiqAmountStr(e.target.value)}
              />
              <button className="btn btn-ghost" onClick={() => setLiqAmountStr(maxString(liqMax))}>Max</button>
            </div>
            <div className="muted small">Wallet: {fmtUnitsShort(lusdBal, 18)} LiberUSD · Max: {fmtUnitsShort(liqMax, 18)} LiberUSD</div>
            {liqError && <div className="alert alert-error">{liqError}</div>}
            <button
              className="btn btn-danger full"
              disabled={!isConnected || !targetValid || !targetLiquidatable || !liqAmt || !!liqError}
              onClick={handleLiquidate}
            >
              {needsLiqApproval ? 'Approve LiberUSD to liquidate' : 'Liquidate vault'}
            </button>
            {targetValid && !targetLiquidatable && targetDebt > 0n && (
              <p className="muted small">This vault is not liquidatable at the current testnet price feed prices.</p>
            )}
          </div>
        </div>
        <TxStatus state={liqTx.state} />
      </section>

      <section className="card">
        <h2>Price feeds</h2>
        <p className="muted small">
          Prices are managed by the administrator on testnet. They are not market prices and can change without
          trading. The Vault rejects prices older than{' '}
          {maxPriceAge !== undefined ? `${Number(maxPriceAge) / 86400} days` : '30 days'}.
        </p>
        <div className="stable-grid">
          <div className="stable-oracle">
            <div className="row" style={{ marginTop: 0 }}>
              <TokenAvatar address={tcol ?? ''} symbol="WETH" size={30} />
              <b>WETH collateral</b>
            </div>
            <div className="kv"><span>Price</span><b>{fmtUsd8(wethOracle?.[0])}</b></div>
            <div className="kv"><span>Updated</span><b>{fmtTimestamp(wethOracle?.[1])}</b></div>
            <div className="kv"><span>Feed contract</span><b>{shortAddr(STABLE.tcolOracle)}</b></div>
            <a className="muted small" href={explorerAddress(STABLE.tcolOracle ?? '')} target="_blank" rel="noreferrer">
              Open feed on QMSScan <ExternalLink size={12} />
            </a>
          </div>
          <div className="stable-oracle">
            <div className="row" style={{ marginTop: 0 }}>
              <TokenAvatar address={STABLE.tcol ?? ''} symbol="QMS" size={30} />
              <b>Native QMS</b>
            </div>
            <div className="kv"><span>Price</span><b>{fmtUsd8(nativeOracle?.[0])}</b></div>
            <div className="kv"><span>Updated</span><b>{fmtTimestamp(nativeOracle?.[1])}</b></div>
            <div className="kv"><span>Feed contract</span><b>{shortAddr(STABLE.nativeOracle)}</b></div>
            <a className="muted small" href={explorerAddress(STABLE.nativeOracle ?? '')} target="_blank" rel="noreferrer">
              Open feed on QMSScan <ExternalLink size={12} />
            </a>
          </div>
        </div>
        <div className="alert alert-warn">
          <TriangleAlert size={13} /> Testnet price feeds are centrally managed. Do not use this deployment in production.
        </div>
      </section>

      {isOracleOwner && (
        <section className="card">
          <h2>Price feed controls</h2>
          <p className="muted small">
            Only the feed owner can see this panel. Lowering a price can make existing vaults liquidatable; this is
            useful for testing the liquidation flow.
          </p>
          <div className="stable-grid">
            <div>
              <label className="field-label" htmlFor="weth-price">WETH price (USD)</label>
              <div className="row">
                <input
                  id="weth-price"
                  className="input grow numbers"
                  inputMode="decimal"
                  placeholder={fmtUsd8(wethOracle?.[0]).replace('$', '')}
                  value={wethPriceStr}
                  onChange={(e) => setWethPriceStr(e.target.value)}
                />
                <button className="btn btn-secondary" onClick={() => updateOracle('weth')} disabled={!wethPriceStr.trim()}>
                  Update
                </button>
              </div>
            </div>
            <div>
              <label className="field-label" htmlFor="qms-price">QMS price (USD)</label>
              <div className="row">
                <input
                  id="qms-price"
                  className="input grow numbers"
                  inputMode="decimal"
                  placeholder={fmtUsd8(nativeOracle?.[0]).replace('$', '')}
                  value={qmsPriceStr}
                  onChange={(e) => setQmsPriceStr(e.target.value)}
                />
                <button className="btn btn-secondary" onClick={() => updateOracle('qms')} disabled={!qmsPriceStr.trim()}>
                  Update
                </button>
              </div>
            </div>
          </div>
          <TxStatus state={adminTx.state} />
        </section>
      )}

      <section className="card stable-guide">
        <h2>How to try it</h2>
        <ol className="doc-list">
          <li>
            <b>Get QMS.</b> Use the{' '}
            <a href="https://faucet.testnet.qms.finance" target="_blank" rel="noreferrer">official QMS faucet</a>, or
            claim kUSDC/kUSDT from the LiberSwap faucet and swap them for QMS.
          </li>
          <li><b>Deposit collateral.</b> Deposit QMS directly, or swap QMS to WETH and deposit WETH.</li>
          <li><b>Mint LiberUSD.</b> At a 150% minimum ratio, $1,000 of collateral can mint up to about 666 LiberUSD.</li>
          <li><b>Use LiberUSD.</b> Swap LiberUSD/WETH on the Swap page or provide LiberUSD/WETH liquidity.</li>
          <li><b>Repay and withdraw.</b> Repay LiberUSD to reduce debt, then withdraw your collateral.</li>
          <li><b>Test liquidation.</b> The administrator can lower a testnet price feed to make a vault liquidatable, then repay its debt from another wallet.</li>
        </ol>
        <div className="alert alert-info">
          <ShieldCheck size={13} /> All values on this page are read directly from QMS Testnet contracts. Refresh if a
          transaction just confirmed.
        </div>
      </section>
    </div>
  )
}
