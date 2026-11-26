import { request } from './api'

// Pruebas guardadas que el usuario vigila: qué acciones cumplen hoy cada una (el servidor lo comprueba con los últimos precios)
export interface WatchMatch {
  symbol: string
  name: string | null
  since: string
  price: number | null
  currency: string | null
  change_1d: number | null
  from_52w_high: number | null
  spark_3m: number[] | null
}

export interface WatchTest {
  id: number
  status: 'running' | 'done' | 'error'
  progress: { done: number; total: number }
  error: string
  data_until: string | null
  live: boolean
  downloaded_at: string | null
  matches: WatchMatch[]
  symbols_stale?: string[]
}

export const fetchWatch = () => request<{ tests: WatchTest[] }>('/api/backtests/watch/')
export const startWatch = () => request<{ tests: WatchTest[] }>('/api/backtests/watch/', { method: 'POST' })
