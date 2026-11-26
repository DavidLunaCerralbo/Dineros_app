import { useEffect, useMemo, useState } from 'react'
import { refreshUniverse, type ScanStatus } from './api'
import DayFigures, { type Figure } from './DayFigures'
import { extremeRow } from './extremeRow'
import { countWord, DASH, fmtPct, fmtPrice, tone } from './format'
import Headline from './Headline'
import { stagger } from './motion'
import { bigMoves, fetchMovers, hasMoverData, loadMoversUniverse, matchesDir, MOVERS_STORE_KEY, type Dir, type Mover, type MoverUniverse } from './moversApi'
import SegPill from './SegPill'
import { SortHeader } from './sort'
import { sortRows } from './sort.helpers'
import Sparkline from './Sparkline'
import './styles/movers.css'

const PAGE = 25
const HOT = 3 // desde cuántas veces lo normal la barra va en acento

const UNIVERSES: { id: MoverUniverse; label: string; scope: string }[] = [
  { id: 'sp500', label: 'S&P 500', scope: 'del S&P 500' },
  { id: 'ibex35', label: 'IBEX 35', scope: 'del IBEX 35' },
]

const DIRS: { id: Dir; label: string; verb: [string, string]; none: string }[] = [
  { id: 'all', label: 'Todas', verb: ['se mueve', 'se mueven'], none: 'se mueve' },
  { id: 'down', label: 'Caídas', verb: ['cae', 'caen'], none: 'cae' },
  { id: 'up', label: 'Subidas', verb: ['sube', 'suben'], none: 'sube' },
]

type SortKey = 'symbol' | 'price' | 'change_5d' | 'times_normal' | 'change_1d' | 'from_52w_high'
const COLUMNS: { key: SortKey; label: string; hint?: string }[] = [
  { key: 'symbol', label: 'Valor' },
  { key: 'price', label: 'Precio' },
  { key: 'change_5d', label: '5 sesiones', hint: 'Variación desde el cierre de hace 5 sesiones' },
  { key: 'times_normal', label: 'Veces lo normal', hint: 'Ese movimiento comparado con lo que la acción suele moverse en 5 sesiones' },
  { key: 'change_1d', label: 'Último día' },
  { key: 'from_52w_high', label: 'Desde máx. 52 s', hint: 'Distancia al máximo de 52 semanas' },
]

const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const timeFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const timesFmt = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

interface Props {
  watchlist: string[]
  selected: string | null
  onPick: (symbol: string, opener?: HTMLElement | null) => void
  onResults?: (u: MoverUniverse, results: Mover[]) => void
}

export default function Movers({ watchlist, selected, onPick, onResults }: Props) {
  const [universe, setUniverse] = useState<MoverUniverse>(loadMoversUniverse)
  const [dir, setDir] = useState<Dir>('all')
  const [data, setData] = useState<{ universe: MoverUniverse; results: Mover[]; scan: ScanStatus } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0) // fuerza una nueva petición (sondeo o actualizar)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'times_normal', desc: true })
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    try {
      localStorage.setItem(MOVERS_STORE_KEY, JSON.stringify({ universe }))
    } catch {
      // no pasa nada si no se puede guardar
    }
  }, [universe])

  useEffect(() => {
    let live = true
    fetchMovers(universe)
      .then((d) => {
        if (!live) return
        setData({ universe, results: d.results, scan: d.scan })
        setError(null)
        onResults?.(universe, d.results)
      })
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [universe, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = data?.universe === universe ? data : null
  const scan = current?.scan
  const running = scan?.running ?? false

  // Mientras Yahoo descarga el índice, pregunta cada pocos segundos
  useEffect(() => {
    if (!running) return
    const t = setTimeout(() => setTick((n) => n + 1), 4000)
    return () => clearTimeout(t)
  }, [running, tick])

  const results = current?.results
  const inList = useMemo(() => new Set(watchlist), [watchlist])
  const scope = UNIVERSES.find((u) => u.id === universe)!.scope
  const dirInfo = DIRS.find((d) => d.id === dir)!

  const filtered = useMemo(() => {
    const rows = results ?? []
    return dir === 'all' ? rows : rows.filter((r) => matchesDir(r, dir))
  }, [results, dir])
  const sorted = useMemo(() => sortRows(filtered, sort.key, sort.desc), [filtered, sort])
  const visible = showAll ? sorted : sorted.slice(0, PAGE)

  const asOf = useMemo(() => (results ?? []).reduce<string | null>((m, r) => (r.as_of && (!m || r.as_of > m) ? r.as_of : m), null), [results])

  let line1: string | null = null
  let line2: string | null = null
  if (results && !hasMoverData(results)) {
    // Sin datos válidos (el escaneo aún no los ha calculado): sin titular mientras corre, neutro si no
    if (!running) line1 = 'Todavía no hay datos de novedades.'
  } else if (results) {
    const n = bigMoves(results, dir)
    const noun = n === 1 || n === 0 ? 'acción' : 'acciones'
    const lead = n === 0 ? 'Ninguna' : countWord(n, 'f', true)
    line1 = `${lead} ${noun} ${n === 0 ? dirInfo.none : dirInfo.verb[n === 1 ? 0 : 1]} más de 3 veces lo normal`
    line2 = 'en las últimas 5 sesiones.'
  } else if (error) {
    line1 = 'No se han podido cargar las novedades.'
  }

  const figures = useMemo<Figure[]>(() => {
    if (!results || !hasMoverData(results)) return []
    const strongest = extremeRow(results, 'times_normal', 'max')
    const rise = extremeRow(results, 'change_5d', 'max')
    const fall = extremeRow(results, 'change_5d', 'min')
    const up = rise != null && rise.change_5d! > 0
    const down = fall != null && fall.change_5d! < 0
    return [
      { label: 'Más fuerte', value: strongest ? `${strongest.symbol} ${timesFmt.format(strongest.times_normal!)}×` : DASH },
      { label: 'Mayor subida en 5 sesiones', value: up ? `${rise.symbol} ${fmtPct(rise.change_5d)}` : DASH, tone: up ? 'up' : undefined },
      { label: 'Mayor caída en 5 sesiones', value: down ? `${fall.symbol} ${fmtPct(fall.change_5d)}` : DASH, tone: down ? 'down' : undefined },
    ]
  }, [results])

  function chooseUniverse(u: MoverUniverse) {
    setUniverse(u)
    setShowAll(false)
  }

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'symbol' }))
  }

  async function refresh() {
    await refreshUniverse(universe).catch(() => null)
    setTick((n) => n + 1)
  }

  const colSpan = COLUMNS.length + 1
  const emptyText =
    dir === 'all'
      ? `Todavía no hay datos de valores ${scope}.`
      : `Ninguna acción ${scope} ${dir === 'down' ? 'ha caído' : 'ha subido'} en las últimas 5 sesiones.`

  return (
    <section className="movers" aria-labelledby="movers-title">
      <Headline title="Novedades" line1={line1} line2={line2} />
      {figures.length > 0 && <DayFigures figures={figures} />}
      <span id="movers-title" className="visually-hidden">Novedades {scope}</span>

      <div className="mv-controls">
        <div className="seg" role="group" aria-label="Índice">
          {UNIVERSES.map((u) => (
            <button key={u.id} aria-pressed={universe === u.id} onClick={() => chooseUniverse(u.id)}>
              {u.label}
            </button>
          ))}
          <SegPill />
        </div>
        <div className="seg" role="group" aria-label="Sentido">
          {DIRS.map((d) => (
            <button key={d.id} aria-pressed={dir === d.id} onClick={() => { setDir(d.id); setShowAll(false) }}>
              {d.label}
            </button>
          ))}
          <SegPill />
        </div>
        {scan && (
          <p className="sub mv-sub">
            {asOf && <>Cierre del {dayFmt.format(new Date(asOf))}</>}
            {asOf && scan.updated_at && ' · '}
            {scan.updated_at && <>actualizado el {timeFmt.format(new Date(scan.updated_at))}</>}{' '}
            {!running && <button className="link" onClick={refresh}>Actualizar</button>}
          </p>
        )}
      </div>

      {scan && (running || scan.error) && (
        <p className="scan-status" aria-live="polite">
          {running ? (
            <>Descargando de Yahoo los datos de todos los valores {scope}. Tarda menos de un minuto.</>
          ) : (
            <span className="down">El último intento de actualizar falló: {scan.error}</span>
          )}
        </p>
      )}

      {error && (
        <p className="banner" role="alert">
          {error} <button className="link" onClick={() => setTick((n) => n + 1)}>Volver a intentarlo</button>
        </p>
      )}

      <div className="table-wrap">
        <table className="rows-clickable dense mv-table">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <SortHeader key={c.key} col={c} sort={sort} onSort={toggleSort} />
              ))}
              <th scope="col">Últimos 3 meses</th>
            </tr>
          </thead>
          <tbody>
            {!current && !error &&
              Array.from({ length: 6 }, (_, i) => (
                <tr key={i} className="skeleton">
                  <td colSpan={colSpan}><span /></td>
                </tr>
              ))}
            {current && visible.length === 0 && (
              <tr>
                <td colSpan={colSpan} className="empty">{emptyText}</td>
              </tr>
            )}
            {visible.map((r, i) => (
              <tr key={r.symbol} className={`enter-item${r.symbol === selected ? ' selected' : ''}`} style={stagger(i, '650ms')} onClick={(e) => onPick(r.symbol, e.currentTarget.querySelector<HTMLElement>('button.sym'))}>
                <th scope="row" className="name">
                  <button className="sym" aria-pressed={r.symbol === selected} title="Ver la ficha">{r.symbol}</button>
                  {inList.has(r.symbol) && <span className="tag-box mv-tag">en tu lista</span>}
                  <span className="nm">{r.name}</span>
                </th>
                <td className="num">{fmtPrice(r.price ?? undefined, r.currency)}</td>
                <td className={`num ${tone(r.change_5d)}`.trim()}>{fmtPct(r.change_5d)}</td>
                <td className="num">
                  {r.times_normal == null ? (
                    DASH
                  ) : (
                    <span className="mv-times">
                      <span>{timesFmt.format(r.times_normal)}×</span>
                      <span className="mv-bar" aria-hidden="true">
                        <i className={r.times_normal >= HOT ? 'hot' : undefined} style={{ width: `${Math.min(r.times_normal / 5, 1) * 100}%` }} />
                      </span>
                    </span>
                  )}
                </td>
                <td className={`num ${tone(r.change_1d)}`.trim()}>{fmtPct(r.change_1d)}</td>
                <td className="num">{fmtPct(r.from_52w_high)}</td>
                <td><Sparkline closes={r.spark_3m} dir={tone(r.change_5d)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sorted.length > PAGE && (
        <button className="link more" onClick={() => setShowAll((v) => !v)}>
          {showAll ? `Mostrar solo las ${PAGE} primeras` : `Ver todas (${sorted.length})`}
        </button>
      )}

      <div className="mv-legend">
        <p><strong>5 sesiones:</strong> cuánto ha subido o bajado la acción desde el cierre de hace 5 sesiones.</p>
        <p>
          <strong>Veces lo normal:</strong> ese movimiento comparado con lo que esa acción suele moverse en 5 sesiones (su volatilidad del último año).
          Una acción muy movida puede caer mucho y que sea casi normal para ella; otra tranquila, con la mitad de caída, puede estar fuera de lo habitual.
        </p>
      </div>
    </section>
  )
}
