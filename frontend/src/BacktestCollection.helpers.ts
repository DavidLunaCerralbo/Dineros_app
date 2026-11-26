import type { Saved } from './backtestApi'
import { UNIVERSES } from './BacktestBuilder.helpers'
import { EMDASH, fmtPts } from './format'

const UNIVERSE_NAME = new Map<string, string>(UNIVERSES)
const marginFmt = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

const sessions = (days: number) => `a ${days} ses.`

// El plazo solo se escribe si no es el de 20 sesiones: la columna Ventaja y la cifra de Mayor ventaja comparten este formato
export const horizonSuffix = (days: number) => (days === 20 ? '' : ` ${sessions(days)}`)

export function edgeText(s: Saved['summary']): string {
  if (!s || s.edge == null) return EMDASH
  const margin = s.edge_low != null && s.edge_high != null ? ` ± ${marginFmt.format(((s.edge_high - s.edge_low) / 2) * 100)}` : ''
  return `${fmtPts(s.edge)}${margin}${horizonSuffix(s.days)}`
}

export function stocks(s: Saved): string {
  const universes = (s.summary?.used_universes ?? s.definition.universes).map((u) => UNIVERSE_NAME.get(u) ?? u)
  if (universes.length > 0) return universes.join(', ')
  const syms = s.definition.symbols
  if (syms.length === 0) return EMDASH
  return syms.length > 3 ? `${syms.slice(0, 3).join(', ')} +${syms.length - 3}` : syms.join(', ')
}
