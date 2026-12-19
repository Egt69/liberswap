const BASE = process.env.BLOB_BASE_URL || 'https://7amtbq4hdciil6bq.public.blob.vercel-storage.com'

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).end()
    return
  }
  const raw = String(req.query?.u ?? '')
  let target: URL
  let base: URL
  try {
    target = new URL(raw)
    base = new URL(BASE)
  } catch {
    res.status(400).end()
    return
  }

  // Only proxy our own token-logo objects. This prevents the endpoint from
  // being used as an arbitrary URL fetcher.
  if (target.origin !== base.origin || !target.pathname.startsWith('/token-logos/')) {
    res.status(400).end()
    return
  }

  try {
    const upstream = await fetch(target.toString())
    if (!upstream.ok) {
      res.status(502).end()
      return
    }
    res.setHeader('content-type', upstream.headers.get('content-type') || 'image/jpeg')
    res.setHeader('cache-control', 'public, max-age=31536000, immutable')
    res.status(200).send(Buffer.from(await upstream.arrayBuffer()))
  } catch {
    res.status(502).end()
  }
}
