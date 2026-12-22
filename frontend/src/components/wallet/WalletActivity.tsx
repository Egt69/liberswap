import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { createPublicClient, formatUnits, http, type Address, type Hex } from 'viem'
import { ADDR } from '../../lib/addresses'
import { qmsTestnet, RPC_URL } from '../../lib/chain'
import { counterfactualAddress } from '../../lib/wallet/userOperation'
import * as core from '../../lib/wallet/core'
import { explorerTx } from '../../lib/chain'
import { readActivity } from '../../lib/activity'

const client = createPublicClient({ chain: qmsTestnet, transport: http(RPC_URL) })
const API = 'https://testnet.qmsscan.io/api'

type Activity = {
  hash: string
  label: string
  incoming: boolean
  time: number
}

type Row = Record<string, any>

function fetchRows(action: string, address: string): Promise<Row[]> {
  const url = `${API}?module=account&action=${action}&address=${address}&sort=desc`
  return fetch(url)
    .then((response) => response.json())
    .then((body: any) => (Array.isArray(body?.result) ? body.result : []))
    .catch(() => { throw new Error('Explorer request failed.') })
}

function shortAmount(value: string, decimals: number): string {
  try {
    const text = formatUnits(BigInt(value || '0'), decimals)
    const [whole, frac = ''] = text.split('.')
    const trimmed = frac.slice(0, 6).replace(/0+$/, '')
    return trimmed ? `${whole}.${trimmed}` : whole
  } catch {
    return String(value ?? '0')
  }
}

export default function WalletActivity({ ecdsaAddress, mlPublicKeyHex }: { ecdsaAddress: Address; mlPublicKeyHex: Hex }) {
  const [account, setAccount] = useState<Address | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let alive = true
    const stored = core.getActiveSmartAccountAddress() as Address | undefined
    void Promise.resolve(stored ?? counterfactualAddress(client, ADDR.hybridFactory!, ecdsaAddress, mlPublicKeyHex))
      .then((address) => { if (alive) setAccount(address) })
      .catch(() => {})
    return () => { alive = false }
  }, [ecdsaAddress, mlPublicKeyHex])

  useEffect(() => {
    if (!account) return
    let alive = true
    setStatus('loading')
    const entryPoint = String(ADDR.entryPointV07 ?? '').toLowerCase()
    Promise.all([
      fetchRows('tokentx', account),
      fetchRows('txlist', account),
      fetchRows('txlist', ecdsaAddress),
    ]).then(([tokenRows, nativeRows, ownerRows]) => {
      if (!alive) return
      const byHash = new Map<string, Activity>()
      const time = (row: Row) => Number(row.timeStamp ?? row.blockNumber ?? 0)

      // ERC-20 transfers involving the smart account (swaps, claims, sends).
      for (const row of tokenRows) {
        const hash = String(row.hash ?? '')
        if (!hash) continue
        byHash.set(hash, {
          hash,
          label: `${shortAmount(String(row.value ?? '0'), Number(row.tokenDecimal ?? 18))} ${row.tokenSymbol ?? 'token'}`,
          incoming: String(row.to ?? '').toLowerCase() === account.toLowerCase(),
          time: time(row),
        })
      }

      // Native transfers to/from the smart account.
      for (const row of nativeRows) {
        const hash = String(row.hash ?? '')
        if (!hash || byHash.has(hash)) continue
        byHash.set(hash, {
          hash,
          label: `${formatUnits(BigInt(row.value ?? '0'), 18)} QMS`,
          incoming: String(row.to ?? '').toLowerCase() === account.toLowerCase(),
          time: time(row),
        })
      }

      // handleOps transactions are sent by the owner EOA, not the smart account.
      for (const row of ownerRows) {
        const hash = String(row.hash ?? '')
        if (!hash || byHash.has(hash)) continue
        const isBundle = String(row.to ?? '').toLowerCase() === entryPoint
        byHash.set(hash, {
          hash,
          label: isBundle ? 'Smart-account transaction' : `${formatUnits(BigInt(row.value ?? '0'), 18)} QMS`,
          incoming: false,
          time: time(row),
        })
      }

      // Locally recorded sends appear immediately, before explorer indexing.
      for (const row of readActivity(account)) {
        if (!row.hash || byHash.has(row.hash)) continue
        byHash.set(row.hash, row)
      }

      const rows = [...byHash.values()].sort((a, b) => b.time - a.time).slice(0, 10)
      setActivity(rows)
      setStatus(rows.length ? 'ready' : 'empty')
    }).catch(() => {
      if (!alive) return
      setActivity([])
      setStatus('error')
    })
    return () => { alive = false }
  }, [account, ecdsaAddress, reloadTick])

  return (
    <section className="card">
      <h2>Activity</h2>
      {status === 'loading' && (
        <div aria-label="Loading activity">
          <div className="skeleton" style={{ height: 16, marginBottom: 8 }} />
          <div className="skeleton" style={{ height: 16, width: '72%' }} />
        </div>
      )}
      {status === 'empty' && (
        <div className="empty-state">
          <b>No transactions yet</b>
          <span>Claim testnet QMS, then make your first swap — it will appear here.</span>
          <span className="row" style={{ margin: 0 }}>
            <Link className="btn btn-secondary" to="/faucet">Get testnet QMS</Link>
            <Link className="btn btn-ghost" to="/dex">Open swap</Link>
          </span>
        </div>
      )}
      {status === 'error' && (
        <div className="state-note" role="alert">
          <span>Activity could not be loaded from the explorer right now.</span>
          <button className="btn btn-secondary" onClick={() => setReloadTick((v) => v + 1)}>Retry</button>
        </div>
      )}
      {activity.map((item) => (
        <div className="list-row" key={item.hash}>
          <span className="numbers">{item.incoming ? 'Incoming' : 'Outgoing'} · {item.label}</span>
          <a className="small" href={explorerTx(item.hash)} target="_blank" rel="noreferrer">
            {item.hash.slice(0, 10)}…{item.hash.slice(-6)}
          </a>
        </div>
      ))}
    </section>
  )
}
