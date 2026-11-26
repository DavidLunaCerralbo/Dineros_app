import { request } from './api'

export type CompareRange = '1a' | '3a' | '5a' | '10a' | 'max'
export type CompareUniverse = 'ibex35' | 'sp500' | 'both'
export type CompareKind = 'EQUITY' | 'ETF' | 'FUND' | 'INDEX' | 'OTHER' | 'SECTOR' | 'INDUSTRY'

export interface GroupRef { key: string; name: string }

export interface CompareItem {
  id: string
  kind: CompareKind
  name: string
  currency: string | null
  values: (number | null)[]
  band: { p25: (number | null)[]; p75: (number | null)[] } | null
  members_in: number | null
  members_total: number | null
  figures: { total_return: number | null; annualized: number | null; volatility: number | null; max_drawdown: number | null }
  p25_total: number | null
  p75_total: number | null
  rank: { better_than: number; of: number; industry: string } | null
  ter: number | null
  sector?: GroupRef | null
  industry?: GroupRef | null
}

export interface Comparison {
  range: CompareRange
  universe: CompareUniverse
  start: string | null // null si no hay datos de nada
  end: string | null
  clipped_by: string | null
  dates: string[]
  items: CompareItem[]
  missing: string[] // lo que no existe: se quita de la selección
  unavailable: string[] // sin datos en este universo o ahora: se queda en la selección, sin línea
  symbols_stale?: string[] // símbolos usados cuya serie guardada no se pudo actualizar
}

export interface GroupMember { symbol: string; name: string; total_return: number | null; in_group: boolean }
export interface GroupMembers { name: string; start: string; members: GroupMember[]; symbols_stale?: string[] }

export interface Loading { loading: { done: number; total: number; phase?: 'classification' | 'prices' } }
export const loadingText = (l: Loading['loading']) =>
  l.phase === 'classification' ? 'Leyendo sectores e industrias…' : `Cargando precios ${l.done}/${l.total}…`
export const isLoading = <T extends object>(r: T | Loading): r is Loading => 'loading' in r

export const MAX_ITEMS = 6
export const POLL_MS = 2000 // cada cuánto se vuelve a pedir mientras el servidor descarga precios
export const isGroupId = (id: string) => id.startsWith('sector:') || id.startsWith('industry:')

// Los grupos salen de los componentes de uno o de los dos índices
export const universesOf = (u: CompareUniverse) => (u === 'both' ? ['ibex35', 'sp500'] : [u])

// Universo de una acción: .MC → IBEX 35, el resto → S&P 500 (el id puede llevar el prefijo `s:`)
export const universeOfSymbol = (sym: string): CompareUniverse => (sym.endsWith('.MC') ? 'ibex35' : 'sp500')

export const fetchComparison = (items: string[], universe: CompareUniverse, range: CompareRange, signal?: AbortSignal) =>
  request<Comparison | Loading>(
    `/api/compare/?items=${encodeURIComponent(items.join(','))}&universe=${universe}&range=${range}`,
    { signal },
  )

export const fetchGroupMembers = (item: string, universe: CompareUniverse, range: CompareRange, signal?: AbortSignal) =>
  request<GroupMembers | Loading>(
    `/api/compare/group/?item=${encodeURIComponent(item)}&universe=${universe}&range=${range}`,
    { signal },
  )
