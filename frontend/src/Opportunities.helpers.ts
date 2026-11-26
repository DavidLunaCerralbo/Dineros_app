import type { Universe } from './api'

export const STORE_KEY = 'oportunidades'

export const UNIVERSES: { id: Universe; label: string; scope: string; of: string }[] = [
  { id: 'watchlist', label: 'Mi lista', scope: 'de tu lista', of: 'de Mi lista' },
  { id: 'ibex35', label: 'IBEX 35', scope: 'del IBEX 35', of: 'del IBEX 35' },
  { id: 'sp500', label: 'S&P 500', scope: 'del S&P 500', of: 'del S&P 500' },
]

export type Mode = 'criteria' | 'saved'

export type Saved = { drop: string; pe: string; universe: Universe; mode: Mode }

export function loadSaved(): Saved {
  const fallback: Saved = { drop: '15', pe: '15', universe: 'watchlist', mode: 'criteria' }
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null')
    if (saved && typeof saved.drop === 'string' && typeof saved.pe === 'string') {
      return { ...fallback, ...saved, universe: UNIVERSES.some((u) => u.id === saved.universe) ? saved.universe : 'watchlist', mode: saved.mode === 'saved' ? 'saved' : 'criteria' }
    }
  } catch {
    // sin almacenamiento disponible: valores por defecto
  }
  return fallback
}

export function parse(v: string) {
  const n = Number(v.replace(',', '.'))
  return v.trim() === '' || !Number.isFinite(n) || n <= 0 ? null : n
}

// Umbrales y universo guardados por el panel: App los lee al arrancar para el titular de Seguimiento
export function loadThresholds(): { minDrop: number | null; maxPe: number | null; universe: Universe } {
  const s = loadSaved()
  return { minDrop: parse(s.drop), maxPe: parse(s.pe), universe: s.universe }
}
