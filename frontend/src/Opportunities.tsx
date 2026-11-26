import { useEffect, useMemo, useState } from 'react'
import { addSymbol, fetchOpportunities, refreshUniverse, type Opportunity, type ScanStatus, type Universe } from './api'
import DayFigures, { type Figure } from './DayFigures'
import { extremeRow } from './extremeRow'
import { DASH, EMDASH, fmtNum, fmtPct, fmtPrice, tone } from './format'
import Headline from './Headline'
import SegPill from './SegPill'
import SavedWatch from './SavedWatch'
import { sortRows } from './sort.helpers'
import Sparkline from './Sparkline'
import { ZoneFigure, ZoneTag } from './ZoneMark'
import { loadSaved, parse, STORE_KEY, UNIVERSES, type Mode } from './Opportunities.helpers'
import { countInZone, type ZoneReason } from './ZoneMark.helpers'

const PAGE = 25

const MODES: { id: Mode; label: string }[] = [
  { id: 'criteria', label: 'Caída y PER' },
  { id: 'saved', label: 'Pruebas guardadas' },
]

const timeFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

type SortKey = 'default' | 'from_52w_high' | 'pe' | 'dividend_yield'

// Las tres cifras bajo el titular, siempre las tres (sin dato, «—»); las dos primeras salen de los resultados, «Valores mirados» de lo revisado para hallarlos
function oppFigures(results: Opportunity[], watched: number | null): Figure[] {
  const drop = extremeRow(results, 'from_52w_high', 'min')
  // Solo cuenta un PER positivo
  const pe = extremeRow(
    results.filter((r) => r.pe != null && r.pe > 0),
    'pe',
    'min',
  )
  return [
    drop ? { label: 'Mayor caída desde el máximo', value: `${drop.symbol} ${fmtPct(drop.from_52w_high)}`, tone: tone(drop.from_52w_high) } : { label: 'Mayor caída desde el máximo', value: EMDASH },
    pe ? { label: 'PER más bajo', value: `${pe.symbol} ${fmtNum(pe.pe)}` } : { label: 'PER más bajo', value: EMDASH },
    { label: 'Valores mirados', value: watched == null ? EMDASH : String(watched) },
  ]
}

interface Props {
  onThresholds?: (t: { minDrop: number | null; maxPe: number | null; universe: Universe }) => void // para el titular de Seguimiento
  onWatchZone?: (zone: { n: number } | 'error', request: { minDrop: number | null; maxPe: number | null; list: string }) => void // resultado de la búsqueda en Mi lista, para el titular
  watchedCount?: number | null // valores de Mi lista con datos de precio (los cuenta App); null mientras no hay lista
  watchlist: string[] // símbolos de la lista: para recalcular y para saber cuáles ya están
  selected: string | null
  onPick: (symbol: string, opener?: HTMLElement | null) => void
  onAdded: () => void
  onGoToTests?: () => void // «Ir a Pruebas» desde el modo de pruebas guardadas
  beforeAdd?: (symbol: string) => Promise<boolean> // true si el símbolo ya no hace falta añadirlo (anuló un borrado pendiente)
  active?: boolean // false mientras la pestaña está oculta (sigue montada): SavedWatch se actualiza al volver
  reloadKey?: number // sube cuando la lista cambió en el servidor sin que cambie la que se ve: repite la búsqueda en Mi lista
}

export default function Opportunities({ watchedCount = null, onThresholds, onWatchZone, watchlist, selected, onPick, onAdded, onGoToTests, beforeAdd, reloadKey = 0, active = true }: Props) {
  const [saved] = useState(loadSaved)
  const [drop, setDrop] = useState(saved.drop)
  const [pe, setPe] = useState(saved.pe)
  const [mode, setMode] = useState<Mode>(saved.mode)
  const [universe, setUniverse] = useState<Universe>(saved.universe)
  const [data, setData] = useState<{ universe: Universe; results: Opportunity[]; scan?: ScanStatus } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0) // fuerza una nueva petición (sondeo o actualizar)
  const [sort, setSort] = useState<SortKey>('default')
  const [showAll, setShowAll] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)

  const minDrop = parse(drop)
  const maxPe = parse(pe)
  const watchKey = universe === 'watchlist' ? watchlist.join(',') : ''
  const listSync = universe === 'watchlist' ? reloadKey : 0

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ drop, pe, universe, mode }))
    } catch {
      // no pasa nada si no se puede guardar
    }
  }, [drop, pe, universe, mode])

  useEffect(() => {
    onThresholds?.({ minDrop, maxPe, universe })
  }, [minDrop, maxPe, universe]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ctl = new AbortController()
    // Espera a que se deje de teclear antes de pedir los resultados
    const t = setTimeout(() => {
      fetchOpportunities(universe, minDrop == null ? null : minDrop / 100, maxPe)
        .then((d) => {
          if (ctl.signal.aborted) return
          setData({ universe, ...d })
          setError(null)
          if (universe === 'watchlist') onWatchZone?.({ n: countInZone(d.results) }, { minDrop, maxPe, list: watchKey })
        })
        .catch((e) => {
          if (ctl.signal.aborted) return
          setError((e as Error).message)
          if (universe === 'watchlist') onWatchZone?.('error', { minDrop, maxPe, list: watchKey })
        })
    }, 350)
    return () => {
      ctl.abort()
      clearTimeout(t)
    }
  }, [universe, minDrop, maxPe, watchKey, tick, listSync]) // eslint-disable-line react-hooks/exhaustive-deps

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
  // Con la orden por defecto la tabla sigue el orden del servidor
  const sorted = useMemo(
    () => (sort === 'default' ? (results ?? []) : sortRows(results ?? [], sort, sort === 'dividend_yield')),
    [results, sort],
  )

  const total = results?.length ?? 0
  const meeting = countInZone(results ?? []) // los que cumplen todos los umbrales definidos
  const visible = showAll ? sorted : sorted.slice(0, PAGE)
  const inList = useMemo(() => new Set(watchlist), [watchlist])
  const isIndex = universe !== 'watchlist'
  const universeInfo = UNIVERSES.find((u) => u.id === universe)!
  const scope = universeInfo.scope
  const off = minDrop == null && maxPe == null

  const watched = isIndex ? (scan && scan.count > 0 ? scan.count : null) : watchedCount
  const figures = useMemo(() => (results && total > 0 ? oppFigures(results, watched) : []), [results, total, watched])

  const settled = !off && !!current && !(running && !scan?.updated_at)
  const [line1, line2]: [string | null, string | null] = off
    ? ['Sin umbrales', 'escribe uno para buscar.']
    : !current && error
      ? ['Oportunidades', null]
      : !settled
        ? [null, null]
        : meeting === 0
          ? [`Ningún valor ${universeInfo.of}`, 'cumple hoy tus umbrales.']
          : meeting === 1
            ? [`1 valor ${universeInfo.of}`, 'cumple hoy tus umbrales.']
            : [`${meeting} valores ${universeInfo.of}`, 'cumplen hoy tus umbrales.']

  function chooseUniverse(u: Universe) {
    setUniverse(u)
    setShowAll(false)
  }

  async function refresh() {
    await refreshUniverse(universe).catch(() => null)
    setTick((n) => n + 1)
  }

  async function add(sym: string) {
    setAdding(sym)
    try {
      if (!(await beforeAdd?.(sym))) await addSymbol(sym)
      onAdded()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setAdding(null)
    }
  }

  function sortHeader(k: SortKey, label: string, hint: string) {
    const active = sort === k
    return (
      <th key={k} scope="col" aria-sort={active ? (k === 'dividend_yield' ? 'descending' : 'ascending') : 'none'}>
        <button className="sort" onClick={() => setSort(active ? 'default' : k)} title={hint}>
          {label}
          <span className="caret" aria-hidden>{active ? (k === 'dividend_yield' ? '▾' : '▴') : ''}</span>
        </button>
      </th>
    )
  }

  return (
    <section className="opps" aria-label="Oportunidades">
      <div className="opps-head">
        <div className="seg" role="group" aria-label="Qué mirar">
          {MODES.map((m) => (
            <button key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
          <SegPill />
        </div>
      </div>

      {mode === 'saved' ? (
        <SavedWatch selected={selected} onPick={onPick} onGoToTests={onGoToTests ?? (() => {})} active={active} />
      ) : (
        <>
          <Headline title="Oportunidades" line1={line1} line2={line2} />
          {settled && meeting < total && <p className="scan-status">La lista incluye también los que cumplen solo uno de los dos umbrales, sin marca.</p>}
          {figures.length > 0 && <DayFigures figures={figures} />}

          <div className="opps-head">
            <div className="seg" role="group" aria-label="Dónde buscar">
              {UNIVERSES.map((u) => (
                <button key={u.id} aria-pressed={universe === u.id} onClick={() => chooseUniverse(u.id)}>
                  {u.label}
                </button>
              ))}
              <SegPill />
            </div>
          </div>

          <p className="opps-rule">
            Valores {scope} a{' '}
            <label>
              <span className="visually-hidden">Caída mínima desde el máximo de 52 semanas, en %</span>
              <input inputMode="decimal" value={drop} onChange={(e) => setDrop(e.target.value)} />
            </label>{' '}
            % o más de su máximo de 52 semanas, o con un PER de{' '}
            <label>
              <span className="visually-hidden">PER máximo</span>
              <input inputMode="decimal" value={pe} onChange={(e) => setPe(e.target.value)} />
            </label>{' '}
            o menos. Deja una casilla vacía para no usar ese criterio.
          </p>

          {isIndex && scan && (
            <p className="scan-status" aria-live="polite">
              {running ? (
                <>Descargando de Yahoo los datos de todos los valores {scope}. Tarda menos de un minuto.</>
              ) : scan.error ? (
                <span className="down">El último intento de actualizar falló: {scan.error}</span>
              ) : scan.updated_at ? (
                <>Datos de {scan.count} valores, actualizados el {timeFmt.format(new Date(scan.updated_at))}.</>
              ) : null}{' '}
              {!running && (
                <button className="link" onClick={refresh}>Actualizar ahora</button>
              )}
            </p>
          )}

          {error && <p className="banner" role="alert">{error}</p>}

          {off ? (
            <p className="opps-empty">Escribe al menos un umbral para buscar oportunidades.</p>
          ) : !current ? (
            <div className="chart-skeleton short" aria-label="Buscando oportunidades" />
          ) : running && !scan?.updated_at ? (
            <div className="chart-skeleton short" aria-label="Descargando datos" />
          ) : total === 0 ? (
            <p className="opps-empty">Ningún valor {scope} cumple estos criterios ahora mismo.</p>
          ) : (
            <>
              <div className="table-wrap">
                <table className="rows-clickable dense track-table opps-table">
                  <thead>
                    <tr>
                      <th scope="col" className="name">Valor</th>
                      {isIndex && <th scope="col" className="col-sector">Sector</th>}
                      <th scope="col">Precio</th>
                      <th scope="col" title="Variación desde el cierre anterior">Día</th>
                      {sortHeader('from_52w_high', 'Desde máx.', 'Distancia al máximo de 52 semanas; ordena de más a menos caída')}
                      {sortHeader('pe', 'PER', 'Ordena del PER más bajo al más alto')}
                      <th scope="col" title="PER sobre beneficios estimados">PER adel.</th>
                      {sortHeader('dividend_yield', 'Div.', 'Ordena de más a menos rentabilidad por dividendo')}
                      <th scope="col">3 meses</th>
                      <th scope="col"><span className="visually-hidden">Lista</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => {
                      // Lo que dijo el servidor para esta fila, no los umbrales del campo (que pueden ir por delante durante la espera)
                      const zone: ZoneReason[] = r.ok ? r.reasons.map((x) => x.kind) : []
                      return (
                        <tr key={r.symbol} className={r.symbol === selected ? 'selected' : undefined} onClick={(e) => onPick(r.symbol, e.currentTarget.querySelector<HTMLElement>('button.sym'))}>
                          <th scope="row" className="name">
                            <button className="sym">{r.symbol}</button>
                            {r.in_zone && <ZoneTag />}
                            <span className="nm" title={r.name}>{r.name}</span>
                          </th>
                          {isIndex && <td className="col-sector">{r.sector ?? DASH}</td>}
                          <td className="num">{fmtPrice(r.price, r.currency)}</td>
                          <td className={`num ${tone(r.change_1d)}`.trim()}>{fmtPct(r.change_1d)}</td>
                          <td className={`num ${tone(r.from_52w_high)}`.trim()}><ZoneFigure kind="drop" row={r} zone={zone} /></td>
                          <td className="num"><ZoneFigure kind="pe" row={r} zone={zone} /></td>
                          <td className="num">{fmtNum(r.forward_pe)}</td>
                          <td className="num">{fmtPct(r.dividend_yield, false)}</td>
                          <td><Sparkline closes={r.spark_3m} /></td>
                          <td>
                            {inList.has(r.symbol) ? (
                              <span className="in-list">En tu lista</span>
                            ) : (
                              <button
                                className="add-row"
                                disabled={adding === r.symbol}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  add(r.symbol)
                                }}
                              >
                                {adding === r.symbol ? 'Añadiendo…' : 'Añadir'}
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {sorted.length > PAGE && (
                <button className="link more" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? `Mostrar solo los ${PAGE} primeros` : `Mostrar los ${sorted.length}`}
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}
