import { useEffect, useState } from 'react'
import { createPublicClient, erc20Abi, http, type Address, type Hex } from 'viem'
import { ADDR } from '../../lib/addresses'
import { qmsTestnet, RPC_URL } from '../../lib/chain'
import { counterfactualAddress } from '../../lib/wallet/userOperation'
import * as core from '../../lib/wallet/core'
import { addToken, getErc20Tokens, removeToken, subscribeTokens, type WalletToken } from '../../lib/wallet/tokens'
import { WALLET_REFRESH_EVENT } from '../../lib/wallet/refresh'
import { displayBalance, fullBalance } from '../../lib/wallet/formatBalance'

const client = createPublicClient({ chain: qmsTestnet, transport: http(RPC_URL) })

export default function WalletHome({ ecdsaAddress, mlPublicKeyHex }: { ecdsaAddress: Address; mlPublicKeyHex: Hex }) {
  const [tokens, setTokens] = useState<WalletToken[]>(getErc20Tokens())
  const [balances, setBalances] = useState<Record<string, bigint>>({})
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)

  useEffect(() => subscribeTokens(() => setTokens(getErc20Tokens())), [])

  useEffect(() => {
    if (!ADDR.hybridFactory) return
    let alive = true
    const load = () => {
      setLoading(true)
      const stored = core.getActiveSmartAccountAddress() as Address | undefined
      void Promise.resolve(stored ?? counterfactualAddress(client, ADDR.hybridFactory!, ecdsaAddress, mlPublicKeyHex))
        .then(async (account) => {
          const values = await Promise.all(
            tokens.map((token) =>
              client.readContract({ address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [account] }),
            ),
          )
          if (!alive) return
          const next: Record<string, bigint> = {}
          tokens.forEach((token, index) => {
            next[token.address.toLowerCase()] = values[index]
          })
          setBalances(next)
          setLoadError(false)
        })
        .catch(() => { if (alive) setLoadError(true) })
        .finally(() => { if (alive) setLoading(false) })
    }
    load()
    window.addEventListener(WALLET_REFRESH_EVENT, load)
    return () => {
      alive = false
      window.removeEventListener(WALLET_REFRESH_EVENT, load)
    }
  }, [tokens, ecdsaAddress, mlPublicKeyHex, reloadTick])

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await addToken(address)
      setAddress('')
      setAdding(false)
      setTokens(getErc20Tokens())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add token.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card wallet-balances-card">
      <div className="row wallet-send-head">
        <h2 style={{ margin: 0 }}>Tokens</h2>
        <button className="btn btn-secondary" onClick={() => { setAdding((value) => !value); setError('') }}>
          {adding ? 'Close' : '+ Add token'}
        </button>
      </div>

      {adding && (
        <div className="wallet-add-token">
          <label className="field-label" htmlFor="token-address">Contract address</label>
          <input
            id="token-address"
            className="input numbers"
            placeholder="0x…"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
          <button className="btn btn-primary" disabled={busy || !address.trim()} onClick={() => void submit()}>
            Add token
          </button>
          {error && <p className="error-text">{error}</p>}
        </div>
      )}

      {loadError && (
        <div className="state-note" role="alert" style={{ marginBottom: 10 }}>
          <span>Token balances could not be loaded from the QMS RPC.</span>
          <button className="btn btn-secondary" onClick={() => setReloadTick((v) => v + 1)}>Retry</button>
        </div>
      )}

      {tokens.length === 0 ? (
        <div className="empty-state">
          <b>No tokens tracked yet</b>
          <span>Add a token contract address and its balance will show up here.</span>
          <button className="btn btn-secondary" onClick={() => setAdding(true)}>+ Add token</button>
        </div>
      ) : (
      <div className="wallet-balances">
        {tokens.map((token) => (
          <div className="stat-card wallet-token-card" key={token.address}>
            <span className="stat-label">{token.symbol}</span>
            {loading && balances[token.address.toLowerCase()] === undefined ? (
              <div className="skeleton" style={{ height: 22, width: '60%', marginTop: 6 }} aria-label="Loading balance" />
            ) : (
              <b
                className="stat-value"
                title={balances[token.address.toLowerCase()] !== undefined ? `${fullBalance(balances[token.address.toLowerCase()], token.decimals)} ${token.symbol}` : undefined}
              >
                {balances[token.address.toLowerCase()] !== undefined ? displayBalance(balances[token.address.toLowerCase()], token.decimals) : '—'}
              </b>
            )}
            <div className="wallet-token-meta">
              <span className="numbers">{token.address.slice(0, 8)}…{token.address.slice(-6)}</span>
              {token.source === 'custom' && (
                <button className="btn btn-ghost" onClick={() => removeToken(token.address)}>Remove</button>
              )}
            </div>
          </div>
        ))}
      </div>
      )}
    </section>
  )
}
