import type { TabId } from './tabs'

export type Route = { tab: TabId; testId: number | null; ficha: { symbol: string; date: string | null } | null }

// Segmento de la dirección de cada pestaña: `#/<segmento>`
export const TAB_PATH: Record<TabId, string> = {
  tracking: 'seguimiento',
  movers: 'novedades',
  opportunities: 'oportunidades',
  portfolio: 'cartera',
  history: 'historico',
  funds: 'fondos',
  tests: 'pruebas',
  compare: 'comparar',
}

const TAB_OF_PATH = Object.fromEntries(Object.entries(TAB_PATH).map(([id, p]) => [p, id as TabId])) as Record<string, TabId>
const DATE = /^\d{4}-\d{2}-\d{2}$/

// `null` si la dirección no es de la app: pestaña desconocida, id que no es un entero positivo o sobras
export function parseHash(hash: string): Route | null {
  if (!hash.startsWith('#/')) return null
  const [path, query = ''] = hash.slice(2).split('?', 2)
  const parts = path.split('/')
  const tab = TAB_OF_PATH[parts[0]]
  if (!tab) return null
  let rest = parts.slice(1)
  let testId: number | null = null
  if (tab === 'tests' && rest.length > 0 && rest[0] !== 'ficha') {
    if (!/^[1-9]\d*$/.test(rest[0])) return null
    testId = Number(rest[0])
    rest = rest.slice(1)
  }
  if (rest.length === 0) return { tab, testId, ficha: null }
  if (rest.length !== 2 || rest[0] !== 'ficha' || !rest[1]) return null
  let symbol: string
  try {
    symbol = decodeURIComponent(rest[1])
  } catch {
    return null
  }
  const fecha = new URLSearchParams(query).get('fecha')
  return { tab, testId, ficha: { symbol, date: fecha && DATE.test(fecha) ? fecha : null } }
}

// Inversa de parseHash. La fecha solo viaja con una prueba guardada: una sin guardar no tiene dirección
export function formatRoute(r: Route): string {
  let out = `#/${TAB_PATH[r.tab]}`
  if (r.tab === 'tests' && r.testId != null) out += `/${r.testId}`
  if (r.ficha) {
    out += `/ficha/${encodeURIComponent(r.ficha.symbol)}`
    if (r.ficha.date && r.tab === 'tests' && r.testId != null) out += `?fecha=${r.ficha.date}`
  }
  return out
}
