import { request, type ScanStatus } from './api'

export type MoverUniverse = 'sp500' | 'ibex35'

export interface Mover {
  symbol: string
  name: string
  currency: string
  price: number | null
  as_of?: string
  change_1d: number | null
  change_5d: number | null
  times_normal: number | null
  from_52w_high: number | null
  spark_3m: number[] | null
}

export const fetchMovers = (u: MoverUniverse) =>
  request<{ universe: MoverUniverse; scan: ScanStatus; results: Mover[] }>(`/api/movers/?universe=${u}`)

export const MOVERS_STORE_KEY = 'novedades'

// Último universo elegido; el S&P 500 si no hay nada guardado o no vale
export function loadMoversUniverse(): MoverUniverse {
  try {
    const saved = JSON.parse(localStorage.getItem(MOVERS_STORE_KEY) ?? 'null')
    if (saved && (saved.universe === 'sp500' || saved.universe === 'ibex35')) return saved.universe
  } catch {
    // sin almacenamiento disponible: valor por defecto
  }
  return 'sp500'
}

export type Dir = 'all' | 'down' | 'up'

// Si la fila entra en el sentido elegido (según el signo del cambio a 5 sesiones)
export const matchesDir = (r: Mover, dir: Dir) =>
  dir === 'all' || (r.change_5d != null && (dir === 'down' ? r.change_5d < 0 : r.change_5d > 0))

// Hay datos válidos si alguna fila trae `times_normal` numérico (el escaneo aún no los ha calculado si no)
export const hasMoverData = (results: Mover[]) => results.some((r) => typeof r.times_normal === 'number')

// Acciones que se mueven más de 3 veces lo normal, opcionalmente solo caídas o subidas
export function bigMoves(results: Mover[], dir: Dir = 'all'): number {
  return results.filter((r) => r.times_normal != null && r.times_normal > 3 && matchesDir(r, dir)).length
}
