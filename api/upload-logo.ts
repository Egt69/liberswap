import { put } from '@vercel/blob'

export const config = { runtime: 'edge' }

const MAX_BYTES = 2 * 1024 * 1024
const ALLOWED = new Set(['image/png', 'image/jpeg'])
const CORS = { 'access-control-allow-origin': '*' }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS },
  })
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)

  try {
    const token = process.env.BLOB_READ_WRITE_TOKEN
    if (!token) return json({ error: 'Logo upload is not configured. Set BLOB_READ_WRITE_TOKEN.' }, 503)

    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return json({ error: 'No file received.' }, 400)
    if (!ALLOWED.has(file.type)) return json({ error: 'Only JPG and PNG images are allowed.' }, 400)
    if (file.size > MAX_BYTES) return json({ error: 'Image must be 2 MB or smaller.' }, 400)

    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
    const isJpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
    if (file.type === 'image/png' ? !isPng : !isJpg) {
      return json({ error: 'File content does not match JPG or PNG.' }, 400)
    }

    const ext = file.type === 'image/png' ? 'png' : 'jpg'
    const { url } = await put(
      `token-logos/${crypto.randomUUID()}.${ext}`,
      file,
      { access: 'public', contentType: file.type, token },
    )
    return json({ url })
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Upload failed.' }, 500)
  }
}
