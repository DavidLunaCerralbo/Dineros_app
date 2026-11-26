import type { Candle, Marker } from './LineChart'

// El margen derecho es solo un mínimo: crece hasta la etiqueta visible más ancha (serie o nivel)
export const M = { top: 12, right: 16, bottom: 28, left: 56 }
// Márgenes según el ancho: las franjas de indicadores usan los mismos para que las fechas casen
export const marginsFor = (width: number) => (width < 520 ? { ...M, left: 48 } : M)

// Polígono cerrado entre dos líneas; un hueco en cualquiera de las dos parte la franja
export function bandPathFor(low: (number | null)[], high: (number | null)[], x: (i: number) => number, y: (v: number) => number) {
  let d = ''
  let start = -1
  const close = (end: number) => {
    if (start < 0) return
    const idx = Array.from({ length: end - start + 1 }, (_, k) => start + k)
    const top = idx.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(high[i]!).toFixed(1)}`).join('')
    const bottom = [...idx].reverse().map((i) => `L${x(i).toFixed(1)},${y(low[i]!).toFixed(1)}`).join('')
    d += `${top}${bottom}Z`
    start = -1
  }
  const len = Math.min(low.length, high.length)
  for (let i = 0; i < len; i++) {
    if (low[i] == null || high[i] == null) close(i - 1)
    else if (start < 0) start = i
  }
  close(len - 1)
  return d
}

export function pathFor(values: (number | null)[], x: (i: number) => number, y: (v: number) => number) {
  let d = ''
  let pen = false
  values.forEach((v, i) => {
    if (v == null) {
      pen = false
      return
    }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
    pen = true
  })
  return d
}

// Posición de una marca: la primera fecha en o después de la suya, recortada al rango dibujado
export function markerOutside(mk: Marker, dates: string[]) {
  return !!mk.strict && dates.length > 0 && (mk.date < dates[0] || mk.date > dates[dates.length - 1])
}

export function markerIndex(dates: string[], date: string) {
  const n = dates.length
  return date <= dates[0] ? 0 : date > dates[n - 1] ? n - 1 : dates.findIndex((d) => d >= date)
}

// Alguna vela con sus cuatro valores: sin ninguna (un fondo) queda la línea de cierres
export function hasCompleteCandle(candles?: Candle[] | null): boolean {
  return !!candles?.some((c) => c.open != null && c.high != null && c.low != null && c.close != null)
}
