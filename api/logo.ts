const MAX_BYTES = 5 * 1024 * 1024

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal') return true
  if (host === '0.0.0.0' || host === '::' || host === '::1') return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true
  if (/^169\.254\./.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
  if (/^(fc|fd)[0-9a-f]?:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return true
  if (/^::ffff:/.test(host)) return true
  return false
}

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).end()
    return
  }

  const raw = String(req.query?.u ?? '')
  let target: URL
  try {
    target = new URL(raw)
  } catch {
    res.status(400).end()
    return
  }

  // Only remote http(s) images, never private/metadata endpoints.
  if (!['http:', 'https:'].includes(target.protocol)) {
    res.status(400).end()
    return
  }
  if (target.username || target.password || isBlockedHost(target.hostname)) {
    res.status(400).end()
    return
  }

  try {
    const upstream = await fetch(target.toString(), {
      signal: AbortSignal.timeout(8000),
      redirect: 'follow',
    })
    if (!upstream.ok || isBlockedHost(new URL(upstream.url).hostname)) {
      res.status(502).end()
      return
    }
    const contentType = upstream.headers.get('content-type') ?? ''
    if (!contentType.startsWith('image/')) {
      res.status(415).end()
      return
    }
    const body = Buffer.from(await upstream.arrayBuffer())
    if (body.length > MAX_BYTES) {
      res.status(413).end()
      return
    }
    res.setHeader('content-type', contentType)
    res.setHeader('cache-control', 'public, max-age=86400')
    res.status(200).send(body)
  } catch {
    res.status(502).end()
  }
}
