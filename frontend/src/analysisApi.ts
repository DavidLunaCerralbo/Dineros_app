import { request } from './api'

export interface AnalysisSummary {
  price: number | null
  momentum_12_1: number | null
  last_month: number | null
  ma200: number | null
  dist_ma200: number | null
  high_52w: number | null
  dist_high_52w: number | null
  volatility: number | null
  volatility_pct: number | null
  volatility_level: 'baja' | 'normal' | 'alta' | null
  atr_pct: number | null
  drawdown: number | null
  max_drawdown: number | null
  max_drawdown_date: string | null
  days_below_high: number | null
  beta: number | null
  rel_strength_12m: number | null
  rel_volume: number | null
  ath: number | null
  ath_date: string | null
  history_from: string | null
}

export interface AnalysisZone {
  id: string
  role: 'support' | 'resistance'
  low: number
  high: number
  touches: number
  strength: number
  last_touch: string | null
  flipped: boolean
  broken_at: string | null
  extreme: 'max' | 'min' | 'ath' | null
  distance_atr: number | null
}

export interface AnalysisPriceZone {
  id: 'zp'
  low: number
  high: number
  touches: number
  extreme: 'max' | 'min' | 'ath' | null
}

export interface AnalysisPattern {
  id: string
  type: string
  label: string
  start: string
  end: string
  low: number
  high: number
  status: 'sin confirmar' | 'confirmado' | 'anulado'
  status_date: string | null
  broke: 'up' | 'down' | null
  confirm: number | null
  invalidate: number | null
}

export interface AnalysisGap {
  id: string
  date: string
  direction: 'up' | 'down'
  low: number
  high: number
  sessions_ago?: number
}

export interface Analysis {
  symbol: string
  currency: string
  as_of: string
  benchmark: { symbol: string; name: string }
  summary: AnalysisSummary
  zones: AnalysisZone[]
  price_zone: AnalysisPriceZone | null
  patterns: AnalysisPattern[]
  gaps: AnalysisGap[]
}

export const fetchAnalysis = (symbol: string) => request<Analysis>(`/api/analysis/${encodeURIComponent(symbol)}/`)
