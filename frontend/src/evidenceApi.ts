import { useEffect, useState } from 'react'
import { request } from './api'

export type EvidenceKind = 'yes' | 'unconfirmed' | 'few' | 'no'

export interface EvidenceFit {
  days: number
  n: number
  blocks: number
  edge: number | null
  edge_low: number | null
  edge_high: number | null
  distinct: boolean
  verdict: string
}

export interface EvidenceCondition {
  type: string
  pattern?: string
  label: string
  real_per_1000: number
  shuffled_per_1000: number
  fit: EvidenceFit
  reserved: Omit<EvidenceFit, 'verdict'> & { holds: 'yes' | 'no' | 'unknown' }
  shuffled: { verdict: string }
  evidence: EvidenceKind
}

export interface EvidenceUniverse {
  symbols: number
  data_until: string
  start: string
  holdout_years: number
  conditions: Record<string, EvidenceCondition>
  detection: Record<string, { real: number; shuffled: number }>
}

export type UniverseKey = 'ibex35' | 'sp500'

export interface Evidence {
  version: number
  generated_at: string | null
  seed: number | null
  universes: Partial<Record<UniverseKey, EvidenceUniverse>>
}

export const UNIVERSE_NAME: Record<UniverseKey, string> = { ibex35: 'IBEX 35', sp500: 'S&P 500' }

// Artículo por familia de patrón; las que no están, masculino («el doble suelo»)
export const ARTICLE: Record<string, 'el' | 'la'> = { high_tight_flag: 'la' }

const EMPTY: Evidence = { version: 1, generated_at: null, seed: null, universes: {} }

let pending: Promise<Evidence> | null = null

// Una sola petición por carga de página; si falla, se olvida para volver a pedirla
export function fetchEvidence(): Promise<Evidence> {
  if (!pending) {
    pending = request<Evidence>('/api/evidence/').catch(() => {
      pending = null
      return EMPTY
    })
  }
  return pending
}

export function useEvidence(): Evidence | null {
  const [evidence, setEvidence] = useState<Evidence | null>(null)
  useEffect(() => {
    let alive = true
    fetchEvidence().then((e) => {
      if (alive) setEvidence(e)
    })
    return () => {
      alive = false
    }
  }, [])
  return evidence
}

export const labeled = (c: EvidenceCondition | undefined): boolean => c?.evidence === 'no' || c?.evidence === 'unconfirmed'

export const familyOf = (type: string): string => (type.startsWith('triangle') ? 'triangle' : type)

export const universeFor = (benchmark: string): UniverseKey => (benchmark === '^IBEX' ? 'ibex35' : 'sp500')
