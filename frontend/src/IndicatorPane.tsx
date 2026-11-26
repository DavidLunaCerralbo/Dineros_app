import type { HistoryPoint } from './api'
import { fmtCap } from './format'
import { marginsFor, pathFor } from './LineChart.helpers'
import { useWidth } from './useWidth'

export interface IndicatorPaneProps {
  dates: string[]
  kind: 'volume' | 'rsi' | 'macd'
  points: HistoryPoint[]
  label: string
  // Márgenes efectivos de la gráfica de precio; sin ellos, los básicos según el ancho
  margins?: { left: number; right: number }
  // Lo que promedia el RSI: sesiones en las gráficas diarias, velas en las intradía
  barUnit?: 'sesiones' | 'velas'
}

const HEIGHTS = { volume: 70, rsi: 80, macd: 90 }
const PAD = 8
const TITLE_BAND = 14
const ariaFor = (kind: IndicatorPaneProps['kind'], barUnit: 'sesiones' | 'velas') =>
  ({
    volume: 'Volumen negociado por sesión',
    rsi: `RSI de 14 ${barUnit}, de 0 a 100, con guías en 30 y 70`,
    macd: 'MACD (12, 26, 9): línea, señal e histograma',
  })[kind]
const dec = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })

const nums = (vals: (number | null)[]) => vals.filter((v): v is number => v != null)

export default function IndicatorPane({ dates, kind, points, label, margins, barUnit = 'sesiones' }: IndicatorPaneProps) {
  const [wrap, width] = useWidth<HTMLDivElement>()
  const narrow = width < 520
  const m = margins ? { ...marginsFor(width), ...margins } : marginsFor(width)
  // En estrecho el título va dentro del área: la franja crece y el dibujo empieza más abajo
  const extra = narrow ? TITLE_BAND : 0
  const height = HEIGHTS[kind] + extra
  const iw = Math.max(width - m.left - m.right, 10)
  const n = dates.length
  const x = (i: number) => m.left + (n > 1 ? (i / (n - 1)) * iw : iw / 2)
  const barW = Math.max(Math.min((iw / Math.max(n, 1)) * 0.7, 8), 1)
  const top = PAD + extra
  const bottom = height - PAD

  let lo = 0
  let hi = 1
  let fmt: (v: number) => string = (v) => dec.format(v)
  let ticks: number[] = []
  if (kind === 'volume') {
    hi = Math.max(...nums(points.map((p) => p.volume)), 1)
    fmt = fmtCap
    ticks = [hi]
  } else if (kind === 'rsi') {
    lo = 0
    hi = 100
    ticks = [0, 30, 70, 100]
  } else {
    const all = nums(points.flatMap((p) => [p.macd, p.macd_signal, p.macd_hist]))
    all.push(0)
    lo = Math.min(...all)
    hi = Math.max(...all)
    if (hi === lo) hi = lo + 1
    ticks = [...new Set([lo, 0, hi])]
  }
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top)

  return (
    <div className="chart indicator-pane" ref={wrap}>
      <svg width={width} height={height} role="img" aria-label={ariaFor(kind, barUnit)}>
        {ticks.map((t) => {
          // Las guías 30 y 70 del RSI son su propia línea de rejilla, con el trazo de guía
          const guide = kind === 'rsi' && (t === 30 || t === 70)
          return (
            <g key={t}>
              <line className={guide ? 'baseline' : 'grid'} data-guide={guide ? t : undefined} x1={m.left} x2={m.left + iw} y1={y(t)} y2={y(t)} />
              <text className="axis" x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {fmt(t)}
              </text>
            </g>
          )
        })}
        {/* A la derecha del área; en estrecho no hay margen, así que va dentro, arriba a la izquierda */}
        <text className="pane-title" x={narrow ? m.left + 6 : m.left + iw + 8} y={PAD + 8}>
          {label}
        </text>

        {kind === 'volume' &&
          points.map((p, i) =>
            p.volume == null ? null : (
              <rect key={p.date} data-bar="" x={x(i) - barW / 2} y={y(p.volume)} width={barW} height={Math.max(bottom - y(p.volume), 0)} fill="var(--muted)" opacity={0.55} />
            ),
          )}

        {kind === 'rsi' && (
          <path data-line="rsi" d={pathFor(points.map((p) => p.rsi), x, y)} fill="none" stroke="var(--series-1)" strokeWidth={1.5} strokeLinejoin="round" />
        )}

        {kind === 'macd' && (
          <>
            {points.map((p, i) =>
              p.macd_hist == null ? null : (
                <rect
                  key={p.date}
                  data-bar=""
                  x={x(i) - barW / 2}
                  y={Math.min(y(p.macd_hist), y(0))}
                  width={barW}
                  height={Math.abs(y(p.macd_hist) - y(0))}
                  fill={p.macd_hist >= 0 ? 'var(--up)' : 'var(--down)'}
                  opacity={0.6}
                />
              ),
            )}
            <path data-line="macd" d={pathFor(points.map((p) => p.macd), x, y)} fill="none" stroke="var(--series-1)" strokeWidth={1.5} strokeLinejoin="round" />
            <path data-line="signal" d={pathFor(points.map((p) => p.macd_signal), x, y)} fill="none" stroke="var(--series-2)" strokeWidth={1.5} strokeLinejoin="round" />
          </>
        )}
      </svg>
    </div>
  )
}
