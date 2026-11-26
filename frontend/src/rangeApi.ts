import { request } from './api'

export type RangeStatus = 'ok' | 'sin_modelo' | 'entrenando' | 'datos_atrasados' | 'calidad_insuficiente' | 'sin_datos' | 'no_aplica'

export interface RangeFanPoint {
  date: string
  step: number
  q10: number
  q25: number
  q50: number
  q75: number
  q90: number
}

export interface RangeHorizon {
  h: number
  q10: number
  q25: number
  q50: number
  q75: number
  q90: number
}

export interface RangeResponse {
  symbol: string
  status: RangeStatus
  as_of?: string
  last_close?: number
  extrapolated?: boolean
  dividend?: { date: string; amount: number } | null
  earnings?: { date: string; session: number } | null
  horizons?: RangeHorizon[]
  fan?: RangeFanPoint[]
  behind?: number
  model?: { trained: string; coverage80: number; coverage50: number; stale?: boolean; stale_inputs?: number }
}

// Como el histórico, lo ya visto se recuerda 10 minutos; las peticiones que fallan no se guardan.
const RANGE_TTL_MS = 10 * 60_000
const rangeCache = new Map<string, { at: number; p: Promise<RangeResponse> }>()

export function clearRangeCache() {
  rangeCache.clear()
}

// Cada cuánto vuelve a pedir la ficha el rango mientras el modelo se entrena o aún no existe
export const RANGE_RETRY_MS = 30_000

export const fetchRange = (symbol: string): Promise<RangeResponse> => {
  const url = `/api/range/${encodeURIComponent(symbol)}/`
  const hit = rangeCache.get(url)
  if (hit && Date.now() - hit.at < RANGE_TTL_MS) return hit.p
  const p = request<RangeResponse>(url)
  rangeCache.set(url, { at: Date.now(), p })
  p.catch(() => {
    if (rangeCache.get(url)?.p === p) rangeCache.delete(url)
  })
  // Con el modelo aún sin listo («entrenando») no se recuerda: la siguiente petición debe ver el resultado
  p.then((r) => {
    if ((r.status === 'entrenando' || r.status === 'sin_modelo') && rangeCache.get(url)?.p === p) rangeCache.delete(url)
  }).catch(() => {})
  return p
}
