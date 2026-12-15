import { useQuery } from '@tanstack/react-query'
import { INDEXER_URL } from './addresses'
import { directIndexerFetch } from './directApi'

async function fetchIndexer<T>(path: string): Promise<T> {
  if (!INDEXER_URL) {
    return (await directIndexerFetch<T>(path)) as T
  }
  const res = await fetch(`${INDEXER_URL}${path}`)
  if (!res.ok) throw new Error(`indexer ${res.status}`)
  return (await res.json()) as T
}

export function useIndexer<T = any>(path: string | null, enabled = true) {
  return useQuery<T>({
    queryKey: ['indexer', path],
    enabled: enabled && !!path,
    queryFn: async () => {
      if (!path) throw new Error('missing indexer path')
      return fetchIndexer<T>(path)
    },
    refetchInterval: INDEXER_URL ? 10000 : 20000,
    retry: 1,
  })
}
