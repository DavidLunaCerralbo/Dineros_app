export type Region = 'US' | 'EU' | 'OTHER'
export type Kind = 'EQUITY' | 'ETF' | 'OTHER'

export interface Row {
  symbol: string
  name: string
  region: Region
  kind: Kind
  currency: string
  ok: boolean
  price?: number
  as_of?: string
  change_1d?: number | null
  return_1m?: number | null
  return_3m?: number | null
  return_ytd?: number | null
  return_1y?: number | null
  volatility_1y?: number | null
  max_drawdown_1y?: number | null
  high_52w?: number
  low_52w?: number
  from_52w_high?: number
  spark_3m?: number[] | null
  pe: number | null
  forward_pe: number | null
  market_cap: number | null
  dividend_yield: number | null
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.error ?? `El servidor respondió ${res.status}.`)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export const fetchMetrics = () => request<Row[]>('/api/metrics/')
export const addSymbol = (symbol: string) =>
  request('/api/watchlist/', { method: 'POST', body: JSON.stringify({ symbol }) })
// keepalive: el navegador no cancela la petición al descargar la página (cerrar o recargar)
export const removeSymbol = (symbol: string, opts?: { keepalive?: boolean }) =>
  request(`/api/watchlist/${encodeURIComponent(symbol)}/`, { method: 'DELETE', ...(opts?.keepalive ? { keepalive: true } : {}) })

// 1d y 1s son intradía: cada punto lleva fecha y hora en UTC («2026-11-05T14:30Z»)
export type Range = '1d' | '1s' | '1m' | '6m' | '1a' | '2a' | '5a' | '10a'
export const isIntraday = (range: Range) => range === '1d' || range === '1s'

export interface HistoryPoint {
  date: string
  open: number | null
  high: number | null
  low: number | null
  close: number
  ma50: number | null
  ma200: number | null
  rel: number
  bench_rel: number | null
  bench_low?: number | null
  bench_high?: number | null
  volume: number | null
  bb_upper: number | null
  bb_mid: number | null
  bb_lower: number | null
  rsi: number | null
  macd: number | null
  macd_signal: number | null
  macd_hist: number | null
}

export interface History {
  symbol: string
  name: string
  currency: string
  range: Range
  benchmark: { symbol: string; name: string }
  benchmarks: { symbol: string; name: string }[]
  points: HistoryPoint[]
  summary: {
    return: number
    bench_return: number | null
    excess: number | null
    rank?: { better_than: number; of: number }
    peers_count?: number
    few_peers?: boolean
    peers_loading?: boolean // el servidor aún baja las series de los pares: la media del grupo está incompleta
  }
  // Solo con la descarga caída: se sirvió lo guardado, hasta esa fecha (AAAA-MM-DD)
  offline?: boolean
  stored_until?: string
}

export type Peers = 'ibex35' | 'sp500' | 'both'

// Lo ya visto se recuerda unos minutos: volver a un valor o alternar 1A y 5A no vuelve a esperar al servidor.
// Las peticiones que fallan no se guardan.
const HISTORY_TTL_MS = 10 * 60_000
// Las barras de 5 y 30 minutos cambian durante la sesión: se recuerdan menos
const INTRADAY_TTL_MS = 2 * 60_000
const historyCache = new Map<string, { at: number; p: Promise<History> }>()

export function clearHistoryCache() {
  historyCache.clear()
}

export const fetchHistory = (symbol: string, range: Range, benchmark?: string, peers?: Peers) => {
  const q = new URLSearchParams({ range })
  if (benchmark) q.set('benchmark', benchmark)
  if (peers) q.set('peers', peers)
  const url = `/api/history/${encodeURIComponent(symbol)}/?${q}`
  const hit = historyCache.get(url)
  if (hit && Date.now() - hit.at < (isIntraday(range) ? INTRADAY_TTL_MS : HISTORY_TTL_MS)) return hit.p
  const p = request<History>(url)
  historyCache.set(url, { at: Date.now(), p })
  p.catch(() => {
    if (historyCache.get(url)?.p === p) historyCache.delete(url)
  })
  // Con los pares a medias no se recuerda: la siguiente petición debe traer la media completa
  p.then((d) => {
    if (d.summary.peers_loading && historyCache.get(url)?.p === p) historyCache.delete(url)
  }).catch(() => {})
  return p
}

export type Universe = 'watchlist' | 'ibex35' | 'sp500'

export interface Opportunity extends Row {
  sector?: string
  reasons: { kind: 'drop' | 'pe'; value: number }[]
  in_zone?: boolean
}

export interface ScanStatus {
  running: boolean
  updated_at: string | null
  error: string
  count: number
}

export const fetchOpportunities = (universe: Universe, minDrop: number | null, maxPe: number | null) => {
  const q = new URLSearchParams({
    universe,
    min_drop: minDrop == null ? '' : String(minDrop),
    max_pe: maxPe == null ? '' : String(maxPe),
  })
  return request<{ results: Opportunity[]; scan?: ScanStatus }>(`/api/opportunities/?${q}`)
}

export const refreshUniverse = (universe: Universe) =>
  request<ScanStatus>(`/api/universes/${universe}/refresh/`, { method: 'POST' })

export interface PositionRow {
  id: number
  name: string
  kind: 'EQUITY' | 'FUND'
  source: 'YAHOO' | 'MANUAL'
  symbol: string
  currency: string
  value: number | null
  invested: number
  contributed: number
  gain: number | null
  gain_pct: number | null
  annualized_return: number | null
  price_ok: boolean
  closed: boolean
  last_valuation_date: string | null
  first_date: string | null
  dividends_total?: number
}

export interface Portfolio {
  totals: {
    value: number | null
    invested: number
    contributed: number
    gain: number | null
    gain_pct: number | null
    complete: boolean
    dividends?: number
  }
  positions: PositionRow[]
  series: {
    dates: string[]
    value: number[]
    invested: number[]
    positions: Record<string, number[]>
  }
}

export interface Movement {
  id: number
  date: string
  type: 'BUY' | 'SELL'
  units: number | null
  price: number | null
  fx_rate: number | null
  amount_eur: number
  amount_real?: boolean
}

export interface Valuation {
  id: number
  date: string
  value_eur: number
}

export interface PositionDetail extends PositionRow {
  movements: Movement[]
  valuations: Valuation[]
  dividends?: Dividend[]
  series: { dates: string[]; value: number[]; invested: number[] }
  pe: number | null
  from_52w_high: number | null
}

const send = <T>(method: string, url: string, body?: unknown) =>
  request<T>(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

export const fetchPortfolio = () => request<Portfolio>('/api/portfolio/')
export const fetchPosition = (id: number) => request<PositionDetail>(`/api/portfolio/positions/${id}/`)
export const createPosition = (body: Partial<Pick<PositionRow, 'name' | 'kind' | 'source' | 'symbol'>>) =>
  send<PositionRow>('POST', '/api/portfolio/positions/', body)
export const updatePosition = (id: number, body: Partial<Pick<PositionRow, 'name' | 'kind' | 'symbol'>>) =>
  send<PositionRow>('PATCH', `/api/portfolio/positions/${id}/`, body)
export const deletePosition = (id: number) => send<void>('DELETE', `/api/portfolio/positions/${id}/`)

export type MovementBody = Partial<Pick<Movement, 'date' | 'type' | 'units' | 'price'>> & {
  amount_eur?: number | null
}
export const createMovement = (positionId: number, body: MovementBody) =>
  send<Movement>('POST', `/api/portfolio/positions/${positionId}/movements/`, body)
export const updateMovement = (id: number, body: MovementBody) =>
  send<Movement>('PATCH', `/api/portfolio/movements/${id}/`, body)
export const deleteMovement = (id: number) => send<void>('DELETE', `/api/portfolio/movements/${id}/`)

export type ValuationBody = Partial<Pick<Valuation, 'date' | 'value_eur'>>
export const createValuation = (positionId: number, body: ValuationBody) =>
  send<Valuation>('POST', `/api/portfolio/positions/${positionId}/valuations/`, body)
export const updateValuation = (id: number, body: ValuationBody) =>
  send<Valuation>('PATCH', `/api/portfolio/valuations/${id}/`, body)
export const deleteValuation = (id: number) => send<void>('DELETE', `/api/portfolio/valuations/${id}/`)

export interface Dividend {
  id: number
  date: string
  amount_eur: number
}

export type DividendBody = Partial<Pick<Dividend, 'date' | 'amount_eur'>>
export const createDividend = (positionId: number, body: DividendBody) =>
  send<Dividend>('POST', `/api/portfolio/positions/${positionId}/dividends/`, body)
export const updateDividend = (id: number, body: DividendBody) =>
  send<Dividend>('PATCH', `/api/portfolio/dividends/${id}/`, body)
export const deleteDividend = (id: number) => send<void>('DELETE', `/api/portfolio/dividends/${id}/`)

export interface TripPoint {
  date: string
  price: number
  dist_ma200: number | null
  from_high: number | null
  pe: number | null
}

export interface Trip {
  position_id: number
  name: string
  symbol: string
  currency: string
  status: 'closed' | 'open'
  sell_id: number | null
  units: number
  entry: TripPoint
  exit: TripPoint
  days: number
  cost_eur: number
  proceeds_eur: number
  gain_eur: number
  gain_pct: number
  annualized: number | null
}

export interface Pattern {
  dimension: 'dist_ma200' | 'from_high' | 'pe' | 'days'
  better: 'below' | 'above'
  better_avg: number
  better_n: number
  worse_avg: number
  worse_n: number
  weak: boolean
}

export interface TradesResponse {
  trips: Trip[]
  summary: {
    closed: number
    open: number
    sells: number
    comparable: boolean
    win_rate: number | null
    realized_eur: number
    unrealized_eur: number
    dividends_eur?: number
  }
  patterns: Pattern[]
  excluded: string[]
  price_errors: string[]
}

export const fetchTrades = () => request<TradesResponse>('/api/trades/')
