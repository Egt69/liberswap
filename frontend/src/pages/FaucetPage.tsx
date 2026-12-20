import { useEffect, useState } from 'react'
import { zeroAddress, type Address } from 'viem'
import { useAccount, useBalance, useReadContract } from 'wagmi'
import { ADDR } from '../lib/addresses'
import { entryPointAbi, erc20Abi, faucetAbi } from '../lib/abis'
import { fmtUnits } from '../lib/format'
import { useTx } from '../lib/useTx'
import TokenAvatar from '../components/TokenAvatar'
import TxStatus from '../components/TxStatus'
import { Gift } from 'lucide-react'

interface TokenCfg {
  symbol: string
  name: string
  address: Address
  decimals: number
  blurb: string
}

const TOKENS: TokenCfg[] = [
  { symbol: 'kUSDC', name: 'kUSDC', address: ADDR.kusdc, decimals: 18, blurb: 'Stable test token for swaps and liquidity.' },
  { symbol: 'kUSDT', name: 'kUSDT', address: ADDR.kusdt, decimals: 18, blurb: 'Stable test token for swaps and liquidity.' },
]

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

function formatWait(seconds: number): string {
  if (seconds < 60) return 'less than a minute'
  const totalMinutes = Math.ceil(seconds / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}

function TokenClaimCard({
  cfg,
  refreshKey,
  now,
  onClaimed,
}: {
  cfg: TokenCfg
  refreshKey: number
  now: number
  onClaimed: () => void
}) {
  const { address, isConnected } = useAccount()
  const tx = useTx()
  const faucet = ADDR.testFaucet as Address | undefined

  const balUser = useReadContract({
    address: cfg.address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address },
  } as any)
  const balFaucet = useReadContract({
    address: cfg.address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [faucet ?? zeroAddress],
    query: { enabled: !!faucet },
  } as any)
  const nextRead = useReadContract({
    address: faucet ?? zeroAddress,
    abi: faucetAbi,
    functionName: 'nextClaimAt',
    args: [cfg.address, address ?? zeroAddress],
    query: { enabled: !!address && !!faucet },
  } as any)
  const amountRead = useReadContract({
    address: faucet ?? zeroAddress,
    abi: faucetAbi,
    functionName: 'claimAmount',
    args: [cfg.address],
    query: { enabled: !!faucet },
  } as any)

  const nextAt = nextRead.data as bigint | undefined
  const wait = nextAt !== undefined && nextAt > BigInt(now) ? Number(nextAt - BigInt(now)) : 0
  const stock = balFaucet.data as bigint | undefined
  const claimAmount = amountRead.data as bigint | undefined
  const ready = nextAt !== undefined && stock !== undefined && claimAmount !== undefined
  const empty = stock !== undefined && claimAmount !== undefined && stock < claimAmount

  // A claim-all also refreshes each card's own balance and cooldown.
  useEffect(() => {
    if (refreshKey === 0) return
    balUser.refetch()
    balFaucet.refetch()
    nextRead.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  async function handleClaim() {
    if (!faucet || !ready || empty || wait > 0) return
    await tx.run(
      { address: faucet, abi: faucetAbi, functionName: 'claim', args: [cfg.address] },
      () => {
        balUser.refetch()
        balFaucet.refetch()
        nextRead.refetch()
        onClaimed()
      },
    )
  }

  return (
    <section className="card">
      <div className="row" style={{ marginTop: 0 }}>
        <TokenAvatar address={cfg.address} symbol={cfg.symbol} size={42} />
        <div>
          <div style={{ fontWeight: 850 }}>{cfg.symbol}</div>
          <div className="muted small">{cfg.name}</div>
        </div>
      </div>
      <p className="muted small">{cfg.blurb}</p>
      <div className="kv"><span>Your balance</span><b>{fmtUnits(balUser.data as bigint | undefined, cfg.decimals)} {cfg.symbol}</b></div>
      <div className="kv"><span>Faucet stock</span><b>{fmtUnits(stock, cfg.decimals)} {cfg.symbol}</b></div>
      <div className="kv"><span>Claim amount</span><b>{fmtUnits(claimAmount, cfg.decimals)} {cfg.symbol}</b></div>
      <div className="kv">
        <span>Status</span>
        <b>
          {!isConnected
            ? 'Connect wallet'
            : !ready
              ? 'Loading…'
              : wait > 0
                ? `Available in ${formatWait(wait)}`
                : empty
                  ? 'Faucet is empty'
                  : 'Available'}
        </b>
      </div>
      {!isConnected && <div className="alert">Connect your wallet first. Each wallet can claim every 6 hours.</div>}
      {wait > 0 && <div className="alert alert-warn">Already claimed. You can claim {cfg.symbol} again in {formatWait(wait)} (6-hour cooldown).</div>}
      {empty && <div className="alert alert-warn">The faucet is out of {cfg.symbol}. Ask the deployer to refill it.</div>}
      <button
        className="btn btn-primary full"
        disabled={!isConnected || !faucet || !ready || wait > 0 || empty}
        onClick={handleClaim}
      >
        <Gift size={16} /> Claim {cfg.symbol}
      </button>
      <TxStatus state={tx.state} />
    </section>
  )
}

export default function FaucetPage() {
  const { address, isConnected } = useAccount()
  const txAll = useTx()
  const [refreshKey, setRefreshKey] = useState(0)
  const now = useNow()
  const faucet = ADDR.testFaucet as Address | undefined
  const entryPoint = ADDR.entryPointV07 as Address | undefined

  const nativeBal = useBalance({ address, query: { enabled: !!address } })
  const depositRead = useReadContract({
    address: entryPoint ?? zeroAddress,
    abi: entryPointAbi,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: !!address && !!entryPoint },
  } as any)
  const entryDeposit = entryPoint ? (depositRead.data as bigint | undefined) : 0n
  const nativeValue = address ? nativeBal.data?.value : undefined
  const needsGas =
    isConnected &&
    !!address &&
    nativeValue !== undefined &&
    entryDeposit !== undefined &&
    entryDeposit === 0n &&
    nativeValue < 50_000_000_000_000_000n

  const nextA = useReadContract({
    address: faucet ?? zeroAddress,
    abi: faucetAbi,
    functionName: 'nextClaimAt',
    args: [ADDR.kusdc, address ?? zeroAddress],
    query: { enabled: !!address && !!faucet },
  } as any)
  const nextB = useReadContract({
    address: faucet ?? zeroAddress,
    abi: faucetAbi,
    functionName: 'nextClaimAt',
    args: [ADDR.kusdt, address ?? zeroAddress],
    query: { enabled: !!address && !!faucet },
  } as any)
  const stockA = useReadContract({
    address: ADDR.kusdc,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [faucet ?? zeroAddress],
    query: { enabled: !!faucet },
  } as any)
  const stockB = useReadContract({
    address: ADDR.kusdt,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [faucet ?? zeroAddress],
    query: { enabled: !!faucet },
  } as any)
  const amountA = useReadContract({
    address: faucet ?? zeroAddress,
    abi: faucetAbi,
    functionName: 'claimAmount',
    args: [ADDR.kusdc],
    query: { enabled: !!faucet },
  } as any)
  const amountB = useReadContract({
    address: faucet ?? zeroAddress,
    abi: faucetAbi,
    functionName: 'claimAmount',
    args: [ADDR.kusdt],
    query: { enabled: !!faucet },
  } as any)

  const nowBig = BigInt(now)
  const claimable = [
    { symbol: 'kUSDC', next: nextA.data as bigint | undefined, stock: stockA.data as bigint | undefined, amount: amountA.data as bigint | undefined },
    { symbol: 'kUSDT', next: nextB.data as bigint | undefined, stock: stockB.data as bigint | undefined, amount: amountB.data as bigint | undefined },
  ].filter((t) => t.next !== undefined && (t.next === 0n || t.next <= nowBig))

  const emptyNow = claimable.filter(
    (t) => t.stock !== undefined && t.amount !== undefined && t.stock < t.amount,
  )
  const readsPending = claimable.some((t) => t.stock === undefined || t.amount === undefined)
  const readsFailed = [nextA, nextB, stockA, stockB, amountA, amountB].some((read: any) => read?.isError)
  // claimAll reverts if any token it tries to send is out of stock, so it is
  // only safe when every claimable token currently has enough balance.
  const claimAllReady =
    isConnected && !!faucet && claimable.length > 0 && !readsPending && emptyNow.length === 0

  async function handleClaimAll() {
    if (!faucet || !claimAllReady) return
    await txAll.run(
      { address: faucet, abi: faucetAbi, functionName: 'claimAll', args: [] },
      () => {
        nextA.refetch()
        nextB.refetch()
        stockA.refetch()
        stockB.refetch()
        amountA.refetch()
        amountB.refetch()
        setRefreshKey((k) => k + 1)
      },
    )
  }

  return (
    <div className="stack">
      <section className="card">
        <h2 className="row page-title" style={{ marginTop: 0 }}>
          <Gift size={20} /> Test Token Faucet
        </h2>
        <p className="muted">
          Claim {fmtUnits(amountA.data as bigint | undefined, 18)} kUSDC and{' '}
          {fmtUnits(amountB.data as bigint | undefined, 18)} kUSDT every 6 hours per wallet. One claim-all
          transaction gets both available tokens. These tokens have no real value. Need native QMS for gas? Use the{' '}
          <a href="https://faucet.testnet.qms.finance" target="_blank" rel="noreferrer">QMS faucet</a>.
        </p>
        {!faucet && <div className="alert alert-error">Faucet is not configured in deployments yet.</div>}
        {readsFailed && <div className="alert alert-error">Could not load faucet data. Refresh the page to retry.</div>}
        {!isConnected && <div className="alert">Connect your wallet to claim. Tokens go to the connected wallet.</div>}
        {needsGas && (
          <div className="alert alert-warn">
            This wallet needs native QMS to pay the network fee. Send a small amount of QMS (about 0.05 QMS is
            enough) to <b className="numbers">{address}</b> from the{' '}
            <a href="https://faucet.testnet.qms.finance" target="_blank" rel="noreferrer">QMS faucet</a>, then try
            again. The smart account pays the fee. A little QMS is also needed at the wallet owner address shown on
            the Wallet page so it can submit the signed operation; that amount is repaid in the same transaction.
          </div>
        )}
        <button className="btn btn-primary" disabled={!claimAllReady} onClick={handleClaimAll}>
          <Gift size={16} /> Claim all tokens
        </button>
        {isConnected && emptyNow.length > 0 && (
          <div className="alert alert-warn">
            Claim all is unavailable because the faucet is out of{' '}
            {emptyNow.map((t) => t.symbol).join(' and ')}. Claim the other token individually, or ask the
            deployer to refill the faucet.
          </div>
        )}
        <TxStatus state={txAll.state} />
        {address && <p className="muted small">Connected wallet: {address}</p>}
      </section>

      <div className="page-grid">
        {TOKENS.map((cfg) => (
          <TokenClaimCard
            key={cfg.symbol}
            cfg={cfg}
            refreshKey={refreshKey}
            now={now}
            onClaimed={() => setRefreshKey((k) => k + 1)}
          />
        ))}
      </div>
    </div>
  )
}
