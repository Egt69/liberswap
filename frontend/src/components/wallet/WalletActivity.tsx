import { useEffect, useState } from 'react'
import { createPublicClient, formatUnits, http, type Address, type Hex } from 'viem'
import { ADDR } from '../../lib/addresses'
import { qmsTestnet, RPC_URL } from '../../lib/chain'
import { counterfactualAddress } from '../../lib/wallet/userOperation'
import { explorerTx } from '../../lib/chain'

const client = createPublicClient({ chain: qmsTestnet, transport: http(RPC_URL) })

type Activity = { hash: string; from: string; to: string; value: string; incoming: boolean }

export default function WalletActivity({ ecdsaAddress, mlPublicKeyHex }: { ecdsaAddress: Address; mlPublicKeyHex: Hex }) {
  const [account, setAccount] = useState<Address | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void counterfactualAddress(client, ADDR.hybridFactory!, ecdsaAddress, mlPublicKeyHex)
      .then((address) => { if (alive) setAccount(address) })
      .catch(() => {})
    return () => { alive = false }
  }, [ecdsaAddress, mlPublicKeyHex])

  useEffect(() => {
    if (!account) return
    let alive = true
    const url = `https://testnet.qmsscan.io/api?module=account&action=txlist&address=${account}&sort=desc`
    fetch(url)
      .then((response) => response.json())
      .then((body: any) => {
        if (!alive) return
        const rows = Array.isArray(body?.result) ? body.result : []
        setActivity(rows.slice(0, 8).map((row: any) => ({
          hash: String(row.hash ?? ''),
          from: String(row.from ?? ''),
          to: String(row.to ?? ''),
          value: formatUnits(BigInt(row.value ?? '0'), 18),
          incoming: String(row.to ?? '').toLowerCase() === account.toLowerCase(),
        })))
      })
      .catch(() => { if (alive) setError('Activity is unavailable right now.') })
    return () => { alive = false }
  }, [account])

  return (
    <section className="card">
      <h2>Activity</h2>
      {error && <p className="muted small">{error}</p>}
      {activity.length === 0 && !error && <p className="muted small">No recent transactions.</p>}
      {activity.map((item) => (
        <div className="list-row" key={item.hash}>
          <span className="numbers">{item.incoming ? 'Incoming' : 'Outgoing'} · {item.value} QMS</span>
          <a className="small" href={explorerTx(item.hash)} target="_blank" rel="noreferrer">
            {item.hash.slice(0, 10)}…{item.hash.slice(-6)}
          </a>
        </div>
      ))}
    </section>
  )
}
