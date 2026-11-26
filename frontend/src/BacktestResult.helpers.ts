import type { HorizonResult, RunResult } from './backtestApi'
import { EMDASH, fmtPctD, fmtPts, signed } from './format'

export const sessions = (n: number) => `${n} ${n === 1 ? 'sesión' : 'sesiones'}`

// ---- Cifras en puntos de ventaja ----

export const fmtMargin = (lo: number | null, hi: number | null) => (lo == null || hi == null ? EMDASH : `${signed(lo * 100)} a ${signed(hi * 100)} p.`)

export type Kind = 'muted' | 'pos' | 'neg'
// Color por diferencia con el azar, nunca por signo: solo si se distingue
export const kindOf = (h: Pick<HorizonResult, 'distinct' | 'edge'>): Kind => (!h.distinct || h.edge == null || h.edge === 0 ? 'muted' : h.edge > 0 ? 'pos' : 'neg')

// El plazo del titular: el de 20 sesiones o, si no está, el más cercano
export function headlineHorizon(hs: HorizonResult[]): HorizonResult | null {
  return hs.length ? hs.reduce((best, h) => (Math.abs(h.days - 20) < Math.abs(best.days - 20) ? h : best)) : null
}

export const hasNoCases = (r: RunResult) => r.cases_total === 0 && r.horizons.every((h) => h.n === 0)

export function resultHeadline(r: RunResult): [string, string | null] {
  const h = headlineHorizon(r.horizons)
  if (!h || hasNoCases(r)) return ['Sin casos en el periodo', null]
  const edge = h.edge == null ? '' : `ventaja de ${fmtPts(h.edge)} frente al azar, `
  return [
    `A ${sessions(h.days)}: ${edge}condición ${fmtPctD(h.mean)}, azar ${fmtPctD(h.random.mean)}.`,
    h.verdict === 'few_periods' ? `Pocos periodos independientes (${h.blocks}): no se puede distinguir del azar.` : h.distinct ? 'La diferencia supera el ruido típico.' : 'No se distingue del azar.',
  ]
}
