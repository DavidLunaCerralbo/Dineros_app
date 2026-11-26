// Serie de cierres a los puntos «x,y» de un SVG: x reparte la serie en `width`, y va de `base` (mínimo) hacia arriba `height`.
// Con `digits` los números salen redondeados a esas cifras; sin él, tal cual.
export function sparkPoints(closes: number[], width: number, base: number, height: number, digits?: number): string[] {
  const lo = Math.min(...closes)
  const span = Math.max(...closes) - lo || 1
  const fmt = (n: number) => (digits === undefined ? `${n}` : n.toFixed(digits))
  return closes.map((c, i) => `${fmt((i / (closes.length - 1)) * width)},${fmt(base - ((c - lo) / span) * height)}`)
}
