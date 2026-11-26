import { sparkPoints } from './sparkPoints'

// Minicurva de cierres, verde si el último cierre es mayor que el primero y roja si es menor;
// con `dir` el color lo manda quien la pinta (p. ej. el signo de otra columna de la fila)
export default function Sparkline({ closes, width = 90, height = 24, dir: forced }: { closes: number[] | null | undefined; width?: number; height?: number; dir?: 'up' | 'down' | '' }) {
  if (!closes || closes.length < 2) return <span className="spark-empty">—</span>
  const pad = 1
  const pts = sparkPoints(closes, width, height - pad, height - 2 * pad, 1)
  const first = closes[0]
  const last = closes[closes.length - 1]
  const dir = forced ?? (last > first ? 'up' : last < first ? 'down' : '')
  return (
    <svg className={`spark ${dir}`.trim()} viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      <polyline points={pts.join(' ')} />
    </svg>
  )
}
