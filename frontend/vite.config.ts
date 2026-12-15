import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(here, '..')

function validateIndexerUrl(raw: string) {
  const value = raw.trim()
  // Empty is a supported mode: the frontend reads Market data directly from
  // QMS RPC and QMSScan. A configured indexer must still be safe to reach.
  if (!value) return

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('VITE_INDEXER_URL must be a valid absolute URL, for example https://indexer.example.com.')
  }

  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)
  if (process.env.VERCEL && local) {
    throw new Error(
      'VITE_INDEXER_URL points to localhost. Vercel cannot reach your computer; use the public HTTPS URL of a deployed indexer.',
    )
  }
  if (!local && url.protocol !== 'https:') {
    throw new Error(
      'VITE_INDEXER_URL must use HTTPS for a public production build; browsers block HTTP requests from the HTTPS app.',
    )
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, here, '')
  if (command === 'build') validateIndexerUrl(env.VITE_INDEXER_URL ?? '')

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      fs: {
        allow: [projectRoot],
      },
    },
  }
})
