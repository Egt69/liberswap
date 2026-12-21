const MAX_BYTES = 5 * 1024 * 1024
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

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

function validMagic(mime: string, bytes: Uint8Array): boolean {
  const at = (...values: number[]) => values.every((value, i) => bytes[i] === value)
  if (mime === 'image/png') return at(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
  if (mime === 'image/jpeg') return at(0xff, 0xd8, 0xff)
  if (mime === 'image/gif') return at(0x47, 0x49, 0x46, 0x38)
  if (mime === 'image/webp') {
    return at(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  }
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

    // SVG is intentionally excluded: it can execute script when opened
    // directly, and this proxy serves images from our own origin.
    const mime = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!ALLOWED_MIME.has(mime)) {
      res.status(415).end()
      return
    }
    const declared = Number(upstream.headers.get('content-length') ?? 0)
    if (Number.isFinite(declared) && declared > MAX_BYTES) {
      res.status(413).end()
      return
    }

    const bytes = new Uint8Array(await upstream.arrayBuffer())
    if (bytes.length > MAX_BYTES || !validMagic(mime, bytes)) {
      res.status(415).end()
      return
    }

    res.setHeader('content-type', mime)
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('content-security-policy', "default-src 'none'; sandbox")
    res.setHeader('cache-control', 'public, max-age=86400')
    res.status(200).send(Buffer.from(bytes))
  } catch {
    res.status(502).end()
  }
}
