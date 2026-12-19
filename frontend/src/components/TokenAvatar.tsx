import { useEffect, useState } from 'react'
import { useReadContract } from 'wagmi'
import { createPublicClient, http, type Address } from 'viem'
import { launchTokenInfoAbi } from '../lib/abis'
import { ADDR, STABLE } from '../lib/addresses'
import { qmsTestnet, RPC_URL } from '../lib/chain'
import { QWAP_TOKENS } from '../lib/qwap'

const rpcClient = createPublicClient({ chain: qmsTestnet, transport: http(RPC_URL) })

// Logos are bound to known contract addresses, never to a user-supplied
// symbol. A launched token called "USDC" must not inherit the USDC logo.
const STATIC_LOGOS: Record<string, string> = {
  [ADDR.kusdc.toLowerCase()]: '/tokens/kusdc.svg',
  [ADDR.kusdt.toLowerCase()]: '/tokens/kusdt.svg',
  [ADDR.weth.toLowerCase()]: '/tokens/qms.svg',
}
const QWAP_LOGOS: Record<string, string> = {
  USDC: '/tokens/usdc.svg',
  USDT: '/tokens/usdt.svg',
  WBTC: '/tokens/wbtc.svg',
  WETH: '/tokens/weth.svg',
  WQMS: '/tokens/wqms.svg',
}
for (const token of QWAP_TOKENS) {
  const logo = QWAP_LOGOS[token.symbol]
  if (logo) STATIC_LOGOS[token.address.toLowerCase()] = logo
}
if (STABLE.lusd) STATIC_LOGOS[STABLE.lusd.toLowerCase()] = '/tokens/lusd.png'

const BLOB_BASE =
  (import.meta.env.VITE_BLOB_BASE_URL as string | undefined) ||
  'https://7amtbq4hdciil6bq.public.blob.vercel-storage.com'

// Some clients block the external Blob host when it is embedded as an image.
// Serving it through our own domain keeps every logo same-origin.
function displayUrl(raw: string): string {
  if (raw.startsWith(BLOB_BASE)) return `/api/logo?u=${encodeURIComponent(raw)}`
  return raw
}

function safeLogoUrl(raw: string | undefined): string | undefined {
  const value = raw?.trim()
  if (!value) return undefined
  if (value.startsWith('/')) return value.startsWith('//') ? undefined : value
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}

// Launched tokens store their logo in the contract. Cache it per token so
// avatars rendered in lists do not refetch it on every mount.
const LOGO_CACHE = new Map<string, string>()

export default function TokenAvatar({
  address,
  symbol,
  size = 38,
  logoUrl,
  resolveFromChain = true,
}: {
  address: string
  symbol?: string
  size?: number
  logoUrl?: string
  resolveFromChain?: boolean
}) {
  const key = (address || '').toLowerCase()
  const staticLogo = STATIC_LOGOS[key]
  const canReadLogo =
    resolveFromChain &&
    !logoUrl &&
    !staticLogo &&
    /^0x[0-9a-f]{40}$/i.test(address)
  const [chainLogo, setChainLogo] = useState<string | undefined>(() => LOGO_CACHE.get(key))
  const [failedSrc, setFailedSrc] = useState<string>()
  const [retry, setRetry] = useState(0)

  const logoRead = useReadContract({
    address: address as Address,
    abi: launchTokenInfoAbi,
    functionName: 'logoUrl',
    query: {
      enabled: canReadLogo,
      staleTime: Infinity,
      retry: false,
      refetchOnWindowFocus: false,
    },
  } as any)

  useEffect(() => {
    const value = safeLogoUrl(typeof logoRead.data === 'string' ? logoRead.data : undefined)
    if (!value) return
    LOGO_CACHE.set(key, value)
    setChainLogo(value)
  }, [logoRead.data, key])

  // Read the on-chain logo URL directly from RPC as well. This path does not
  // depend on wagmi query state, so it works for every visitor.
  useEffect(() => {
    if (!canReadLogo) return
    let alive = true
    rpcClient
      .readContract({ address: address as Address, abi: launchTokenInfoAbi, functionName: 'logoUrl' })
      .then((value) => {
        const url = safeLogoUrl(typeof value === 'string' ? value : undefined)
        if (!url || !alive) return
        LOGO_CACHE.set(key, url)
        setChainLogo(url)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [canReadLogo, address, key])

  const candidate = staticLogo || safeLogoUrl(logoUrl) || safeLogoUrl(chainLogo)

  useEffect(() => {
    setRetry(0)
    setFailedSrc(undefined)
  }, [candidate])

  const src = candidate && candidate !== failedSrc ? candidate : undefined
  const proxied = src ? displayUrl(src) : undefined
  const imageSrc =
    retry > 0 && proxied ? `${proxied}${proxied.includes('?') ? '&' : '?'}retry=${retry}` : proxied

  if (imageSrc) {
    return (
      <img
        key={imageSrc}
        className="token-logo"
        src={imageSrc}
        alt={symbol ? `${symbol} logo` : 'Token logo'}
        title={address}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => {
          if (retry < 2) setRetry((value) => value + 1)
          else setFailedSrc(src)
        }}
      />
    )
  }

  const a = (address || '').toLowerCase().replace('0x', '')
  let h1 = 262
  let h2 = 292
  if (a.length >= 4) {
    h1 = 258 + (parseInt(a.slice(0, 2), 16) % 28)
    h2 = h1 + 24 + (parseInt(a.slice(2, 4), 16) % 20)
  }
  const label = (symbol || '?').replace(/^QMS$/i, 'QMS').slice(0, 3).toUpperCase()
  return (
    <div
      className="avatar-fallback"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(135deg, hsl(${h1} 72% 48%), hsl(${h2} 82% 42%))`,
        fontSize: Math.max(10, Math.round(size * 0.3)),
      }}
      aria-hidden="true"
      title={address}
    >
      {label}
    </div>
  )
}
