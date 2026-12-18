import { put } from '@vercel/blob'
import { randomUUID } from 'node:crypto'

const MAX_BYTES = 2 * 1024 * 1024
const ALLOWED = new Set(['image/png', 'image/jpeg'])

type UploadBody = { contentType?: string; data?: string }

export default async function handler(req: any, res: any): Promise<void> {
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-methods', 'POST, OPTIONS')
  res.setHeader('access-control-allow-headers', 'content-type')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  try {
    const token = process.env.BLOB_READ_WRITE_TOKEN
    if (!token) {
      res.status(503).json({ error: 'Logo upload is not configured. Set BLOB_READ_WRITE_TOKEN.' })
      return
    }

    const { contentType, data } = (req.body ?? {}) as UploadBody
    const type = String(contentType ?? '').toLowerCase()
    if (!ALLOWED.has(type)) {
      res.status(400).json({ error: 'Only JPG and PNG images are allowed.' })
      return
    }
    if (typeof data !== 'string' || !data) {
      res.status(400).json({ error: 'No image data received.' })
      return
    }

    const buffer = Buffer.from(data, 'base64')
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      res.status(400).json({ error: 'Image must be 2 MB or smaller.' })
      return
    }

    const isPng = buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
    if (type === 'image/png' ? !isPng : !isJpg) {
      res.status(400).json({ error: 'File content does not match JPG or PNG.' })
      return
    }

    const ext = type === 'image/png' ? 'png' : 'jpg'
    const { url } = await put(
      `token-logos/${randomUUID()}.${ext}`,
      buffer,
      { access: 'public', contentType: type, token },
    )
    res.status(200).json({ url })
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Upload failed.' })
  }
}
