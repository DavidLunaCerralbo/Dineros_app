import type { AnalysisZone } from './analysisApi'

// Distancia del precio al borde más cercano de la zona (0 si el precio está dentro)
const gap = (z: AnalysisZone, price: number) => (price < z.low ? z.low - price : price > z.high ? price - z.high : 0)

// Una zona es «cercana» si su centro está a menos de esta fracción del precio
export const NEAR_LEVEL = 0.2

// Los niveles que se pintan por defecto: los cercanos al precio y, en cada lado sin ninguno, el más fuerte
export function nearLevels(zones: AnalysisZone[], price: number | null): { shown: AnalysisZone[]; hidden: number } {
  if (price == null) return { shown: zones, hidden: 0 }
  const near = new Set(zones.filter((z) => Math.abs((z.low + z.high) / 2 - price) < NEAR_LEVEL * price).map((z) => z.id))
  for (const role of ['support', 'resistance'] as const) {
    const side = zones.filter((z) => z.role === role)
    if (!side.length || side.some((z) => near.has(z.id))) continue
    near.add(side.reduce((best, z) => (z.strength > best.strength ? z : best)).id)
  }
  const shown = zones.filter((z) => near.has(z.id))
  return { shown, hidden: zones.length - shown.length }
}

export type NumberedLevels = {
  labels: Map<string, string> // id de zona → «S1», «R2»…
  ordered: Record<AnalysisZone['role'], AnalysisZone[]> // zonas de cada papel, de más cerca a más lejos (el orden del número)
}

// Numera los niveles por cercanía al precio: soportes S1, S2… y resistencias R1, R2…
export function numberLevels(zones: AnalysisZone[], price: number): NumberedLevels {
  const labels = new Map<string, string>()
  const ordered: NumberedLevels['ordered'] = { support: [], resistance: [] }
  for (const [role, prefix] of [['support', 'S'], ['resistance', 'R']] as const) {
    ordered[role] = zones
      .filter((z) => z.role === role)
      .map((z, i) => ({ z, i, d: gap(z, price) }))
      .sort((a, b) => a.d - b.d || a.i - b.i)
      .map(({ z }, n) => {
        labels.set(z.id, `${prefix}${n + 1}`)
        return z
      })
  }
  return { labels, ordered }
}
