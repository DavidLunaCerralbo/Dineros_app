import type { ReactNode } from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { dayUtc, pointDate, timeFmt } from './format'
import { stackLabels } from './labelStack'
import { bandPathFor, hasCompleteCandle, marginsFor, markerIndex, markerOutside, pathFor } from './LineChart.helpers'
import { useReducedMotion } from './motion'
import { useWidth } from './useWidth'

export interface Series {
  id: string
  label: string
  color: string // variable CSS, p. ej. 'var(--series-1)'
  values: (number | null)[]
  width?: number
  dash?: string
  // Texto de su insignia en el margen derecho (por defecto, su etiqueta); '' = sin insignia
  badge?: string
  // Prioridad al no caber todas las insignias (0 = la más importante; por defecto 3)
  priority?: number
  // Franja rellena del color de la serie (p. ej. percentil 25 a 75 de un grupo); no lleva insignia propia
  band?: { low: (number | null)[]; high: (number | null)[] }
  // Sin punto ni fila en el tooltip (p. ej. las series que solo llevan una franja)
  quiet?: boolean
  // Franja con su propia opacidad (por defecto SERIES_BAND_OPACITY)
  bandOpacity?: number
}

export interface Marker {
  date: string
  label: string
  kind: 'entry' | 'exit' | 'event'
  // Solo se pinta si su fecha cae dentro de las fechas de la gráfica; si no, se descarta (no se lleva al extremo)
  strict?: boolean
}

export interface Candle { open: number | null; high: number | null; low: number | null; close: number | null }
export type Overlay =
  // edgePrice: el precio que muestra la insignia (borde más cercano al precio); badge null en la zona del precio
  | { kind: 'zone'; id: string; low: number; high: number; role: 'support' | 'resistance' | 'price'; strength: number; badge: string | null; title: string; priority: number; edgePrice: number }
  | { kind: 'box'; id: string; start: string; end: string; low: number; high: number; number: number; title: string }
  | { kind: 'level'; id: string; value: number; start: string; badge: string; title: string; priority: number; style: 'confirm' | 'invalidate' }
  | { kind: 'gap'; id: string; date: string; low: number; high: number }

interface Props {
  dates: string[]
  series: Series[]
  format: (v: number) => string
  baseline?: number
  height?: number
  label: string
  onSeriesClick?: (id: string) => void
  markers?: Marker[]
  selectedSeries?: string
  candles?: Candle[] // alineadas con dates; si vienen, se dibujan velas en vez de la línea de cierres
  overlays?: Overlay[]
  highlight?: string | null // id resaltado
  onOverlayHover?: (id: string | null) => void
  // Margen izquierdo y derecho efectivos (el derecho crece con la insignia más ancha); debe ser estable entre renders
  onMargins?: (m: { left: number; right: number }) => void
  // Contenido extra del tooltip para un punto (p. ej. las cifras del abanico); null = nada
  tipExtra?: (index: number) => ReactNode
}

// Insignias de la columna derecha: 20 px de alto y letra de 11 px también en estrecho
const BADGE_H = 20
const GUIDE_MIN = 4 // desplazamiento a partir del cual se pinta la guía
const SERIES_BAND_OPACITY = 0.14 // franja de una serie: suave para que la línea y las demás se lean encima
const BAND_OPACITY = { min: 0.03, max: 0.07 } // relleno de una banda según su fuerza: casi solo el borde, para no tapar las velas
const NARROW_MAX_PRIORITY = 2 // en estrecho, solo Precio, patrones vivos y la zona más fuerte de cada lado (y el elemento resaltado)
const CHAR_W = 6.2 // ancho estimado por carácter (11 px) cuando no hay getBBox
const BADGE_PAD = 6 // relleno a cada lado del texto de una insignia
const SERIES_DASH_W = 26 // la insignia de una serie lleva antes una raya de leyenda
const badgeHighlighted = (hl: string | null | undefined, id: string) => hl != null && (hl === id || id.startsWith(`${hl}:`))
const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' })
const yearFmt = new Intl.DateTimeFormat('es-ES', { month: 'short', year: '2-digit', timeZone: 'UTC' })
const dayMonthFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const weekdayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric' })

// Lunes de la semana de una fecha ISO (UTC)
function mondayOf(date: string) {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.getTime()
}

function niceTicks(min: number, max: number, count = 5) {
  const raw = (max - min) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const ticks = []
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-9; t += step) ticks.push(t)
  return ticks
}

export default function LineChart({ dates, series, format, baseline, height = 320, label, onSeriesClick, markers, selectedSeries, candles, overlays, highlight, onOverlayHover, onMargins, tipExtra }: Props) {
  const [wrap, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const reduced = useReducedMotion()
  const ovHover = useRef<string | null>(null)
  // Velas solo si alguna se puede dibujar; si no, queda la línea de cierres
  const showCandles = hasCompleteCandle(candles)

  const narrow = width < 520
  // El margen derecho parte del básico y crece si la insignia visible más ancha no cabe (más abajo)
  const baseM = marginsFor(width)
  const ih = height - baseM.top - baseM.bottom
  const n = dates.length
  // Anchos de texto medidos con getBBox (cuando el navegador lo tiene), por tamaño de letra y texto
  const [measured, setMeasured] = useState<Record<string, number>>({})

  const { y, ticks } = useMemo(() => {
    const all = series.flatMap((s) => [...s.values, ...(s.band?.low ?? []), ...(s.band?.high ?? [])].filter((v): v is number => v != null))
    if (baseline != null) all.push(baseline)
    if (showCandles) for (const c of candles!) for (const v of [c.high, c.low]) if (v != null) all.push(v)
    // Un bucle, no Math.min(...all): con cientos de miles de puntos el spread revienta la pila
    let lo = Infinity
    let hi = -Infinity
    for (const v of all) {
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    const pad = (hi - lo || hi || 1) * 0.06
    lo -= pad
    hi += pad
    return { y: Object.assign((v: number) => baseM.top + ih - ((v - lo) / (hi - lo)) * ih, { lo, hi }), ticks: niceTicks(lo, hi) }
  }, [series, baseline, candles, showCandles, ih, baseM.top])

  // Columna derecha: las insignias de series y de capas pasan por un único apilador.
  // En estrecho, el elemento resaltado enseña su insignia aunque su prioridad no llegue.
  const hlBadge = narrow ? highlight : null
  const badges = useMemo(() => {
    if (n === 0) return []
    const top = baseM.top
    const bottom = baseM.top + ih
    const clampY = (v: number) => Math.min(Math.max(y(v), top), bottom)
    const hidden = (o: { priority: number; id: string }) => narrow && o.priority > NARROW_MAX_PRIORITY && !badgeHighlighted(hlBadge, o.id)
    interface Spec { id: string; text: string; y: number; priority: number; anchor?: boolean; title: string; fill: string | null; color: string; dash?: boolean }
    const specs: Spec[] = []
    series.forEach((s, k) => {
      if (s.badge === '') return
      const last = [...s.values].reverse().find((v) => v != null)
      if (last == null) return
      const priority = s.priority ?? 3
      if (narrow && priority !== 0) return
      const value = format(last)
      const text = narrow ? value : priority === 0 && s.badge ? `${s.badge} ${value}` : (s.badge ?? s.label)
      specs.push({ id: s.id, text, y: y(last), priority, anchor: k === 0, title: s.label, fill: null, color: s.color, dash: !narrow })
    })
    type ZoneOverlay = Extract<Overlay, { kind: 'zone' }>
    // Zonas fuera de la escala: una insignia en cada borde con flecha, solo la más fuerte de cada lado
    const edge: { up?: ZoneOverlay; down?: ZoneOverlay } = {}
    for (const o of overlays ?? []) {
      if (o.kind !== 'zone' || o.badge == null) continue
      if (o.low > y.hi) {
        if (!edge.up || o.strength > edge.up.strength) edge.up = o
      } else if (o.high < y.lo) {
        if (!edge.down || o.strength > edge.down.strength) edge.down = o
      }
    }
    const zoneFill = (o: ZoneOverlay) => (o.role === 'support' ? 'var(--up)' : 'var(--down)')
    for (const [o, arrow] of [[edge.up, '↑'], [edge.down, '↓']] as const) {
      if (!o || hidden(o)) continue
      const value = format(o.edgePrice)
      specs.push({ id: o.id, text: narrow ? `${value} ${arrow}` : `${o.badge} ${value} ${arrow}`, y: arrow === '↑' ? top : bottom, priority: o.priority, title: o.title, fill: zoneFill(o), color: zoneFill(o) })
    }
    // Las capas dentro de la escala (las mismas que pinta la gráfica)
    for (const o of overlays ?? []) {
      if (o.kind === 'zone') {
        if (o.high < y.lo || o.low > y.hi || o.badge == null || hidden(o)) continue
        const value = format(o.edgePrice)
        specs.push({ id: o.id, text: narrow ? value : `${o.badge} ${value}`, y: clampY(o.edgePrice), priority: o.priority, title: o.title, fill: zoneFill(o), color: zoneFill(o) })
      } else if (o.kind === 'level') {
        if (o.start > dates[n - 1] || o.value < y.lo || o.value > y.hi || hidden(o)) continue
        const value = format(o.value)
        specs.push({ id: o.id, text: narrow ? value : `${o.badge} ${value}`, y: y(o.value), priority: o.priority, title: o.title, fill: 'var(--accent)', color: 'var(--accent)' })
      }
    }
    const placed = stackLabels(specs.map((sp) => ({ id: sp.id, y: sp.y, h: BADGE_H, priority: sp.priority, anchor: sp.anchor })), top, bottom)
    return specs.flatMap((sp) => {
      const py = placed.get(sp.id)
      if (py == null) return []
      const key = sp.text
      const textW = measured[key] ?? CHAR_W * sp.text.length
      const pad = BADGE_PAD
      // Hasta dónde llega, contado desde el borde derecho del área: el fondo de la insignia o el texto de una serie
      const reach = sp.fill != null ? pad + textW + pad + pad : (sp.dash ? SERIES_DASH_W : pad) + textW
      return [{ ...sp, py, w: textW + 2 * pad, key, reach }]
    })
  }, [n, series, overlays, dates, y, ih, baseM.top, narrow, format, hlBadge, measured])

  // Con getBBox (no en jsdom) se mide el texto pintado de cada insignia: la estimación solo es el respaldo
  useLayoutEffect(() => {
    const root = wrap.current
    if (!root) return
    const found: Record<string, number> = {}
    for (const t of root.querySelectorAll<SVGTextElement>('[data-badge] text')) {
      const key = t.getAttribute('data-key')
      if (!key || typeof t.getBBox !== 'function') continue
      const w = t.getBBox().width
      if (w > 0 && Math.abs(w - (measured[key] ?? -1)) > 0.5) found[key] = w
    }
    if (Object.keys(found).length) setMeasured((prev) => ({ ...prev, ...found }))
  }, [badges, measured, wrap])

  // El margen crece hasta la insignia visible más ancha: el texto no se sale de su fondo ni del SVG
  const reachMax = badges.reduce((mx, b) => Math.max(mx, b.reach), 0)
  const m = reachMax > baseM.right ? { ...baseM, right: Math.ceil(reachMax) } : baseM
  // Avisa del margen efectivo (solo cuando cambia) para que las franjas de indicadores casen con las fechas
  useEffect(() => {
    onMargins?.({ left: m.left, right: m.right })
  }, [m.left, m.right, onMargins])
  const iw = Math.max(width - m.left - m.right, 10)
  const right = m.left + iw
  const isHl = (id: string) => badgeHighlighted(highlight, id)

  const x = (i: number) => m.left + (n > 1 ? (i / (n - 1)) * iw : iw / 2)

  // Eje X: en intradía, cada hora (un día) o cada día (varios); en un mes, cada semana;
  // en rangos de varios años, enero con el año y julio; si no, el primer día de cada mes
  const xTicks = useMemo(() => {
    const out: { i: number; text: string }[] = []
    // Varios años por el lapso de fechas, no por el número de puntos (las velas semanales tienen muchos menos)
    const spanDays = n > 1 ? (new Date(dates[n - 1]).getTime() - new Date(dates[0]).getTime()) / 86400000 : 0
    if (n > 0 && dates[0].includes('T')) {
      // Horas y días en la hora de quien mira; el primer punto es el cierre de la sesión anterior
      const local = dates.map((d) => new Date(d))
      const oneDay = new Set(local.slice(1).map((d) => d.toDateString())).size <= 1
      local.forEach((d, i) => {
        if (i === 0) return
        const prev = local[i - 1]
        // En un día, solo las horas en punto (un hueco en los datos no deja una etiqueta a y 50)
        if (oneDay ? d.getMinutes() === 0 && (d.getHours() !== prev.getHours() || d.toDateString() !== prev.toDateString()) : d.toDateString() !== prev.toDateString()) {
          out.push({ i, text: oneDay ? timeFmt.format(d) : weekdayFmt.format(d) })
        }
      })
    } else if (spanDays < 100) {
      dates.forEach((d, i) => {
        if (i > 0 && mondayOf(d) !== mondayOf(dates[i - 1])) out.push({ i, text: dayMonthFmt.format(new Date(d)) })
      })
    } else {
      const multiYear = spanDays > 550
      dates.forEach((d, i) => {
        if (i === 0 || d.slice(0, 7) === dates[i - 1].slice(0, 7)) return
        const month = Number(d.slice(5, 7))
        const dt = new Date(d)
        if (!multiYear) out.push({ i, text: month === 1 ? yearFmt.format(dt) : monthFmt.format(dt) })
        else if (month === 1) out.push({ i, text: d.slice(0, 4) })
        else if (month === 7 && iw > 600) out.push({ i, text: monthFmt.format(dt) })
      })
    }
    const every = Math.ceil(out.length / Math.max(Math.floor(iw / 64), 1))
    // Además, ninguna etiqueta pegada a la anterior (los puntos no siempre están repartidos por igual)
    let lastX = -Infinity
    return out
      .filter((_, k) => k % every === 0)
      .filter((t) => {
        const px = n > 1 ? (t.i / (n - 1)) * iw : 0
        if (px - lastX < 48) return false
        lastX = px
        return true
      })
  }, [dates, n, iw])

  // Marcas verticales: en su fecha o en la primera posterior; fuera del rango se dibujan en el extremo más cercano.
  // Si dos quedan a menos de 48 px, la segunda baja un nivel para no pisar la etiqueta.
  const markerPos = useMemo(() => {
    if (!markers || n === 0) return []
    const placed = markers
      .filter((mk) => !markerOutside(mk, dates))
      .map((mk) => {
        return { ...mk, i: markerIndex(dates, mk.date) }
      })
      .sort((a, b) => a.i - b.i)
    let prevX = -Infinity
    let prevLevel = 1
    return placed.map((mk) => {
      const px = n > 1 ? (mk.i / (n - 1)) * iw : iw / 2
      const level = px - prevX < 48 ? (prevLevel + 1) % 2 : 0
      prevX = px
      prevLevel = level
      return { ...mk, level }
    })
  }, [markers, dates, n, iw])

  const alt =
    markerPos.length > 0 ? `${label}. Marcas: ${markerPos.map((mk) => `${mk.label} el ${dayUtc(mk.date)}`).join('; ')}` : label

  function indexAt(clientX: number) {
    const rect = wrap.current!.getBoundingClientRect()
    const i = Math.round(((clientX - rect.left - m.left) / iw) * (n - 1))
    return Math.min(Math.max(i, 0), n - 1)
  }

  function onKey(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 20 : 1
    if (e.key === 'ArrowLeft') setHover((h) => Math.max((h ?? n - 1) - step, 0))
    else if (e.key === 'ArrowRight') setHover((h) => Math.min((h ?? 0) + step, n - 1))
    else return
    e.preventDefault()
  }

  // Clic sobre el gráfico: si cae cerca de una línea, avisa con el id de esa serie
  function onClick(e: React.MouseEvent) {
    if (!onSeriesClick) return
    const i = indexAt(e.clientX)
    const py = e.clientY - wrap.current!.getBoundingClientRect().top
    let best: { id: string; d: number } | null = null
    for (const s of series) {
      const v = s.values[i]
      if (v == null) continue
      const d = Math.abs(y(v) - py)
      if (d <= 14 && (best == null || d < best.d)) best = { id: s.id, d }
    }
    if (best) onSeriesClick(best.id)
  }

  // Velas calculadas solo cuando cambian datos o tamaño: al mover el ratón se redibuja la cruz, no cientos de velas
  const candleEls = useMemo(() => (!showCandles ? null : (
    candles!.map((c, i) => {
      if (c.close == null) return null
      const cw = Math.min(Math.max((iw / Math.max(n, 1)) * 0.6, 1), 12)
      if (c.open == null || c.high == null || c.low == null) {
        // Vela sin OHLC completo: la mecha si tiene máximo y mínimo, y una raya en el cierre
        return (
          <g key={dates[i]} data-candle={dates[i]} className="is-flat">
            {c.high != null && c.low != null && <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke="var(--muted)" strokeWidth={1} />}
            <line x1={x(i) - cw / 2} x2={x(i) + cw / 2} y1={y(c.close)} y2={y(c.close)} stroke="var(--muted)" strokeWidth={2} />
          </g>
        )
      }
      const up = c.close >= c.open
      const yo = y(c.open)
      const yc = y(c.close)
      const color = up ? 'var(--up)' : 'var(--down)'
      return (
        <g key={dates[i]} data-candle={dates[i]} className={up ? 'is-up' : 'is-down'}>
          <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={Math.min(yo, yc)} stroke={color} strokeWidth={1} />
          <line x1={x(i)} x2={x(i)} y1={Math.max(yo, yc)} y2={y(c.low)} stroke={color} strokeWidth={1} />
          <rect
            x={x(i) - cw / 2}
            y={Math.min(yo, yc)}
            width={cw}
            height={Math.max(Math.abs(yo - yc), 1)}
            fill={up ? 'none' : color}
            stroke={up ? color : undefined}
            strokeWidth={up ? 1 : undefined}
          />
        </g>
      )
    })
    // x depende de n, iw y m.left, que ya están en la lista
    // eslint-disable-next-line react-hooks/exhaustive-deps
  )), [showCandles, candles, dates, n, y, iw, m.left])

  // Trazado de cada serie, calculado una vez y usado por la línea y por el área
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const paths = useMemo(() => series.map((s) => pathFor(s.values, x, y)), [series, n, y, iw, ih, m.left, m.top])

  const bandPaths = useMemo(
    () => series.map((s) => (s.band ? bandPathFor(s.band.low, s.band.high, x, y) : '')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, n, y, iw, ih, m.left, m.top],
  )

  // Capas de marcas: se descartan las que quedan fuera de la ventana de fechas; las zonas se recortan al área
  const ovShapes = useMemo(() => {
    if (!overlays || n === 0) return []
    const top = m.top
    const bottom = m.top + ih
    const clampY = (v: number) => Math.min(Math.max(y(v), top), bottom)
    const right = m.left + iw
    const out: { o: Overlay; x0: number; x1: number; y0: number; y1: number }[] = []
    for (const o of overlays) {
      if (o.kind === 'zone') {
        if (o.high < y.lo || o.low > y.hi) continue
        out.push({ o, x0: m.left, x1: right, y0: clampY(o.high), y1: clampY(o.low) })
      } else if (o.kind === 'box') {
        if (o.end < dates[0] || o.start > dates[n - 1]) continue
        out.push({ o, x0: x(markerIndex(dates, o.start)), x1: x(markerIndex(dates, o.end)), y0: clampY(o.high), y1: clampY(o.low) })
      } else if (o.kind === 'level') {
        if (o.start > dates[n - 1] || o.value < y.lo || o.value > y.hi) continue
        out.push({ o, x0: x(markerIndex(dates, o.start)), x1: right, y0: y(o.value), y1: y(o.value) })
      } else {
        if (o.date < dates[0] || o.date > dates[n - 1]) continue
        out.push({ o, x0: x(markerIndex(dates, o.date)), x1: right, y0: clampY(o.high), y1: clampY(o.low) })
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlays, dates, n, y, iw, ih, m.left, m.top])

  function setOverlay(id: string | null) {
    if (ovHover.current === id) return
    ovHover.current = id
    onOverlayHover?.(id)
  }

  // El rectángulo de captura tapa las marcas: busca bajo el puntero la marca que le toca
  function overlayAt(clientX: number, clientY: number) {
    const rect = wrap.current!.getBoundingClientRect()
    const px = clientX - rect.left
    const py = clientY - rect.top
    // De la última a la primera: gana la forma pintada encima (cajas, niveles y huecos antes que las zonas)
    for (let k = ovShapes.length - 1; k >= 0; k--) {
      const s = ovShapes[k]
      if (px >= s.x0 && px <= s.x1 && py >= s.y0 - 4 && py <= s.y1 + 4) return s.o.id
    }
    return null
  }

  const tipLeft = hover != null && x(hover) > width - 200
  // Con velas, el tooltip enseña apertura, máximo, mínimo y cierre de la vela; solo el cierre ausente se escribe «—»
  const hc = showCandles && hover != null ? candles![hover] : null
  const ohlc = hc
    ? ([['Apertura', hc.open], ['Máximo', hc.high], ['Mínimo', hc.low], ['Cierre', hc.close]] as const)
        .filter(([k, v]) => v != null || k === 'Cierre')
        .map(([k, v]) => `${k} ${v == null ? '—' : format(v)}`)
        .join(' · ')
    : ''

  return (
    <div className="chart" ref={wrap}>
      <svg width={width} height={height} role="img" aria-label={alt}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={m.left} x2={m.left + iw} y1={y(t)} y2={y(t)} />
            <text className="axis" x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {format(t)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t.i} className="axis" x={x(t.i)} y={height - 8} textAnchor="middle">
            {t.text}
          </text>
        ))}
        {baseline != null && <line className="baseline" x1={m.left} x2={m.left + iw} y1={y(baseline)} y2={y(baseline)} />}
        {markerPos.map((mk, k) => {
          // La marca de evento queda cerca del borde derecho: su rótulo va a la izquierda de la línea si no cabe
          const flip = mk.kind === 'event' && x(mk.i) + 4 + CHAR_W * mk.label.length > right + m.right - 4
          return (
            <g key={`${mk.label}-${k}`} data-marker={mk.label} data-kind={mk.kind}>
              <line className={`marker-line marker-${mk.kind}`} x1={x(mk.i)} x2={x(mk.i)} y1={m.top} y2={m.top + ih} />
              <text className={`marker-label marker-${mk.kind}`} x={x(mk.i) + (flip ? -4 : 4)} textAnchor={flip ? 'end' : undefined} y={m.top + 10 + mk.level * 14}>
                {mk.label}
              </text>
            </g>
          )
        })}
        {ovShapes.map(({ o, x0, x1, y0, y1 }) => {
          const hl = isHl(o.id)
          const dim = highlight != null && !hl
          const op = (base: number) => (hl ? (o.kind === 'zone' || o.kind === 'box' ? 0.2 : 1) : dim ? base / 2 : base)
          const cls = `overlay overlay-${o.kind}${hl ? ' is-highlight' : ''}`
          if (o.kind === 'zone') {
            if (o.role === 'price') {
              return (
                <g key={o.id} data-overlay={o.id} className={cls}>
                  <title>{o.title}</title>
                  <rect x={x0} y={y0} width={x1 - x0} height={Math.max(y1 - y0, 1)} fill="var(--muted)" fillOpacity={op(0.1)} />
                </g>
              )
            }
            const color = o.role === 'support' ? 'var(--up)' : 'var(--down)'
            const fill = BAND_OPACITY.min + (BAND_OPACITY.max - BAND_OPACITY.min) * Math.min(Math.max(o.strength, 0), 1)
            return (
              <g key={o.id} data-overlay={o.id} className={cls}>
                <title>{o.title}</title>
                <rect x={x0} y={y0} width={x1 - x0} height={Math.max(y1 - y0, 1)} fill={color} fillOpacity={op(fill)} />
                <line
                  x1={x0}
                  x2={x1}
                  y1={o.role === 'support' ? y0 : y1}
                  y2={o.role === 'support' ? y0 : y1}
                  stroke={color}
                  strokeWidth={1}
                  strokeDasharray={o.role === 'support' ? undefined : '4 3'}
                  strokeOpacity={hl ? 1 : dim ? 0.4 : 0.8}
                />
                <rect className="overlay-bracket" x={x1 - 2} y={y0} width={2} height={Math.max(y1 - y0, 1)} fill={color} fillOpacity={hl ? 1 : dim ? 0.4 : 0.8} />
              </g>
            )
          }
          if (o.kind === 'box') {
            return (
              <g key={o.id} data-overlay={o.id} className={cls}>
                <title>{o.title}</title>
                <rect x={x0} y={y0} width={Math.max(x1 - x0, 1)} height={Math.max(y1 - y0, 1)} fill="var(--accent)" fillOpacity={op(0.15)} />
                <text
                  className="overlay-number"
                  x={x0 + 4}
                  y={y0 + 12}
                  fill="var(--accent)"
                  stroke="var(--paper)"
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                  pointerEvents="none"
                >
                  {o.number}
                </text>
              </g>
            )
          }
          if (o.kind === 'level') {
            return (
              <g key={o.id} data-overlay={o.id} className={cls} opacity={op(1)}>
                <title>{o.title}</title>
                <line x1={x0} x2={x1} y1={y0} y2={y0} stroke="var(--accent)" strokeWidth={1} strokeDasharray={o.style === 'confirm' ? '4 4' : '2 3'} />
              </g>
            )
          }
          return (
            <g key={o.id} data-overlay={o.id} className={cls}>
              <rect x={x0 - 2} y={y0} width={Math.max(x1 - x0 + 2, 1)} height={Math.max(y1 - y0, 1)} fill="var(--muted)" fillOpacity={op(0.3)} />
            </g>
          )
        })}
        {candleEls}
        {series.map((s, k) =>
          bandPaths[k] ? <path key={`band-${s.id}`} data-band={s.id} d={bandPaths[k]} fill={s.color} fillOpacity={s.bandOpacity ?? SERIES_BAND_OPACITY} stroke="none" /> : null,
        )}
        {series.map((s, k) => {
          if (showCandles && k === 0) return null
          const main = k === 0 && !reduced
          return (
            <path
              key={s.id}
              className={main ? 'is-drawing' : undefined}
              pathLength={main ? 1 : undefined}
              d={paths[k]}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width ?? 2}
              strokeDasharray={s.dash}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )
        })}
        {badges.map((b) => {
          if (Math.abs(b.py - b.y) <= GUIDE_MIN) return null
          const gx = (b.dash ? right + 8 : right + (narrow ? 4 : 6)) - 2
          return <path key={`g-${b.id}`} data-guide={b.id} className="badge-guide" d={`M${right},${b.y}H${gx}V${b.py}H${gx + 2}`} fill="none" stroke={b.color} strokeOpacity={0.6} strokeWidth={1} />
        })}
        {badges.map((b) => {
          const bx = right + (narrow ? 4 : 6)
          const hl = isHl(b.id)
          const dim = highlight != null && !hl
          const hoverable = !!onOverlayHover && b.fill != null
          return (
            <g
              key={`b-${b.id}`}
              data-badge={b.id}
              data-y={b.py}
              className={`badge${hl ? ' is-highlight' : ''}`}
              opacity={dim ? 0.5 : 1}
              onPointerEnter={hoverable ? () => setOverlay(b.id) : undefined}
              onPointerLeave={hoverable ? () => setOverlay(null) : undefined}
            >
              {b.fill != null && <title>{b.title}</title>}
              {b.fill != null ? (
                <>
                  <rect x={bx} y={b.py - BADGE_H / 2} width={b.w} height={BADGE_H} rx={3} fill={b.fill} />
                  <text className="badge-text" data-key={b.key} x={bx + (narrow ? 4 : 6)} y={b.py} dy="0.32em" fill="var(--on-ink)" fontSize={11}>
                    {b.text}
                  </text>
                </>
              ) : (
                <>
                  {b.dash && <line x1={right + 8} x2={right + 20} y1={b.py} y2={b.py} stroke={b.color} strokeWidth={2} strokeLinecap="round" />}
                  <text className="badge-text badge-series" data-key={b.key} x={b.dash ? right + 26 : bx} y={b.py} dy="0.32em" fontSize={11}>
                    {b.text}
                  </text>
                </>
              )}
            </g>
          )
        })}
        {hover != null && (
          <g>
            <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={m.top} y2={m.top + ih} />
            {series.map((s) => {
              const v = s.values[hover]
              return v == null || s.quiet ? null : <circle key={s.id} cx={x(hover)} cy={y(v)} r={4} fill={s.color} className="dot" />
            })}
          </g>
        )}
        <rect
          className="hit"
          x={m.left}
          y={m.top}
          width={iw}
          height={ih}
          tabIndex={0}
          aria-label="Recorre el gráfico con las flechas"
          onPointerMove={(e) => {
            setHover(indexAt(e.clientX))
            if (onOverlayHover) setOverlay(overlayAt(e.clientX, e.clientY))
          }}
          onPointerLeave={() => {
            setHover(null)
            if (onOverlayHover) setOverlay(null)
          }}
          onFocus={() => setHover((h) => h ?? n - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={onKey}
          onClick={onClick}
          style={onSeriesClick ? { cursor: 'pointer' } : undefined}
        />
      </svg>
      {onSeriesClick && (
        <ul className="series-picker" aria-label="Elegir una serie">
          {series.map((s) => (
            <li key={s.id}>
              <button type="button" aria-label={s.label} data-label={s.label} aria-pressed={selectedSeries === s.id} onClick={() => onSeriesClick(s.id)} />
            </li>
          ))}
        </ul>
      )}
      {hover != null && (
        <div
          className="tooltip"
          style={{ left: tipLeft ? undefined : x(hover) + 12, right: tipLeft ? width - x(hover) + 12 : undefined, top: m.top }}
          aria-live="polite"
        >
          <div className="tip-date">{pointDate(dates[hover])}</div>
          {ohlc && <div className="tip-ohlc">{ohlc}</div>}
          {series.map((s, k) => (s.quiet || (showCandles && k === 0) ? null : (
            <div key={s.id} className="tip-row">
              <span className="key" style={{ background: s.color }} />
              <strong>{s.values[hover] == null ? '–' : format(s.values[hover]!)}</strong>
              <span>{s.label}</span>
            </div>
          )))}
          {tipExtra?.(hover)}
        </div>
      )}
    </div>
  )
}
