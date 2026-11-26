import { request } from './api'
import type { Holds, Verdict } from './verdictText'

// Todos los porcentajes viajan como fracción (0.05 = 5 %), en la definición y en el resultado.
export type Condition = { type: string } & Record<string, string | number>

export interface Definition {
  symbols: string[]
  universes: string[]
  start: string | null
  end: string | null
  horizons: number[]
  cost: number
  cooldown: number
  groups: Condition[][]
  sectors?: string[] // claves de sector; con alguna de sectors o industries, solo las acciones de esos grupos
  industries?: string[]
  holdout_years?: number // años finales que se reservan; sin él, 3
}

export interface Stats {
  n: number
  mean: number | null
  median: number | null
  pct_positive: number | null
  p10: number | null
  p25: number | null
  p75: number | null
  p90: number | null
  min: number | null
  max: number | null
}

export interface HorizonResult extends Stats {
  days: number
  blocks?: number | null // los resultados antiguos no lo traen
  edge: number | null
  edge_low: number | null
  edge_high: number | null
  distinct: boolean
  random: Stats
  verdict: Verdict // lo da el servidor
  holds: Holds // ídem: con la fila reservada del mismo plazo
}

export interface CaseRow {
  symbol: string
  date: string
  price: number
  returns: Record<string, number | null>
  reserved?: boolean // del tramo reservado
}

export interface GroupHorizon {
  days: number
  n: number
  mean: number | null
  random_mean: number | null
  blocks?: number | null
  edge: number | null
  edge_low: number | null
  edge_high: number | null
  distinct: boolean
  verdict: Verdict
}

// Un sector o una industria del resultado; «Sin clasificar» lleva key null
export interface GroupResult {
  key: string | null
  name: string
  symbols: number
  horizons: GroupHorizon[]
}

export interface Holdout {
  years: number
  start: string
  end: string
  horizons: GroupHorizon[]
}

export interface RunResult {
  symbols_ok: number
  symbols_missing: string[]
  symbols_stale?: string[] // los resultados antiguos no lo traen
  used_universes: string[]
  data_until: string | null
  start: string
  end: string
  horizons: HorizonResult[]
  by_symbol: { symbol: string; n: number; ns?: Record<string, number>; means: Record<string, number | null>; random_means: Record<string, number | null> }[]
  cases_total: number
  cases: CaseRow[]
  by_sector?: GroupResult[] // los resultados antiguos no los traen
  by_industry?: GroupResult[]
  holdout?: Holdout | null // los resultados antiguos no lo traen
  holdout_skipped?: boolean
  holdout_years?: number // los años pedidos; los resultados antiguos no lo traen
  min_cases?: number // los umbrales del servidor; un servidor viejo no los manda
  min_blocks?: number
}

// Años que se reservan al final si la definición no dice otra cosa
export const HOLDOUT_YEARS = 3

export interface Run {
  id: number
  status: 'running' | 'done' | 'error'
  progress: { done: number; total: number; stage: 'descargando' | 'calculando' }
  error: string
  definition: Definition
  result: RunResult | null
}

export interface SavedSummary {
  days: number
  n: number
  blocks?: number | null
  edge: number | null
  edge_low: number | null
  edge_high: number | null
  distinct: boolean
  cases_total: number
  start: string
  end: string
  used_universes: string[]
  holdout?: GroupHorizon | null // la fila del tramo reservado del mismo plazo
  verdict: Verdict
  holds: Holds
}

export interface Saved {
  id: number
  name: string
  note: string
  definition: Definition
  tested_at: string | null
  updated_at: string
  watched: boolean
  summary: SavedSummary | null
}

export interface SavedFull extends Saved {
  result: RunResult | null
}

const send = <T>(method: string, url: string, body?: unknown) =>
  request<T>(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

export const startRun = (definition: Definition) => send<Run>('POST', '/api/backtests/runs/', definition)
export const fetchRun = (id: number) => request<Run>(`/api/backtests/runs/${id}/`)
export const listSaved = () => request<Saved[]>('/api/backtests/saved/')
export const getSaved = (id: number) => request<SavedFull>(`/api/backtests/saved/${id}/`)
export const createSaved = (body: { name: string; run_id: number; note?: string }) =>
  send<SavedFull>('POST', '/api/backtests/saved/', body)
export const updateSaved = (id: number, body: { name?: string; note?: string; run_id?: number; watched?: boolean }) =>
  send<SavedFull>('PATCH', `/api/backtests/saved/${id}/`, body)
export const deleteSaved = (id: number) => send<void>('DELETE', `/api/backtests/saved/${id}/`)

export interface GroupOption { key: string; name: string; name_en?: string; count: number; symbols: string[] }
export interface SectorOption extends GroupOption { industries: GroupOption[] }
export interface Groups { sectors: SectorOption[]; unclassified: string[]; pending: boolean }
export const fetchGroups = (universes: string[]) =>
  request<Groups>(`/api/classification/groups/?universes=${universes.map(encodeURIComponent).join(',')}`)
