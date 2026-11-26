import { request } from './api'

export type SymbolType = 'EQUITY' | 'ETF' | 'MUTUALFUND'
export interface SymbolHit {
  symbol: string
  name: string
  exchange: string
  type: SymbolType
  in_watchlist: boolean
  in_portfolio: boolean
}

const TTL_MS = 5 * 60 * 1000
const cache = new Map<string, { at: number; hits: SymbolHit[] }>()

/** Vacía la caché en memoria (para los tests). */
export function clearSymbolsCache() {
  cache.clear()
}

/** Busca símbolos por nombre o ticker. Caché por texto 5 min; las respuestas vacías no se guardan. */
export async function searchSymbols(q: string, signal?: AbortSignal): Promise<SymbolHit[]> {
  const key = q.trim().toLowerCase()
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.hits
  const body = await request<{ query: string; results: SymbolHit[] }>(
    `/api/symbols/search/?q=${encodeURIComponent(q.trim())}`,
    { signal },
  )
  if (body.results.length > 0) cache.set(key, { at: Date.now(), hits: body.results })
  return body.results
}
