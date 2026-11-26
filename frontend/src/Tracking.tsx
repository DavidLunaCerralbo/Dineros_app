import { useEffect, useMemo, useRef, useState } from 'react'
import { addSymbol, type Row } from './api'
import CountPct from './CountPct'
import DayFigures, { type Figure } from './DayFigures'
import { extremeRow } from './extremeRow'
import { countWord, EMDASH, fmtCap, fmtNum, fmtPct, fmtPrice, tone } from './format'
import Headline from './Headline'
import SegPill from './SegPill'
import { stagger } from './motion'
import { SortHeader } from './sort'
import { sortRows } from './sort.helpers'
import Sparkline from './Sparkline'
import { SymbolSearch, type SymbolSearchHandle } from './SymbolSearch'
import type { Thresholds, Zone } from './useWatchlist'
import { ZoneFigure, ZoneTag } from './ZoneMark'
import { inZone, zoneReasons, zoneThresholds, type ZoneReason } from './ZoneMark.helpers'

// Prefijo del error 404 de POST /api/watchlist/ (backend/stocks/views.py); api.ts solo trae el mensaje
const YAHOO_NOT_FOUND = 'Yahoo Finance no encuentra'

type Filter = 'ALL' | 'US' | 'EU' | 'ETF'
type SortKey = keyof Row
type Col = {
  key: SortKey
  label: string
  hint?: string
  render: (r: Row, zone: ZoneReason[]) => React.ReactNode
  className?: (r: Row) => string
}

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'ALL', label: 'Todos' },
  { id: 'US', label: 'EE. UU.' },
  { id: 'EU', label: 'Europa' },
  { id: 'ETF', label: 'ETFs' },
]

const pctCol = (key: SortKey, label: string, hint?: string): Col => ({
  key,
  label,
  hint,
  render: (r) => <CountPct value={r[key] as number | null} />,
  className: (r) => tone(r[key] as number | null),
})

const COLS: Col[] = [
  { key: 'price', label: 'Precio', render: (r) => <FlashPrice row={r} /> },
  pctCol('change_1d', 'Día', 'Variación desde el cierre anterior'),
  pctCol('return_1m', '1M'),
  pctCol('return_3m', '3M'),
  pctCol('return_ytd', 'Año', 'Rentabilidad desde el 1 de enero'),
  pctCol('return_1y', '12M'),
  {
    key: 'volatility_1y',
    label: 'Volat.',
    hint: 'Volatilidad anualizada de los últimos 12 meses',
    render: (r) => fmtPct(r.volatility_1y, false),
  },
  {
    key: 'max_drawdown_1y',
    label: 'Máx. caída',
    hint: 'Mayor caída desde un máximo en los últimos 12 meses',
    render: (r) => fmtPct(r.max_drawdown_1y),
  },
  {
    key: 'from_52w_high',
    label: 'Desde máx.',
    hint: 'Distancia al máximo de las últimas 52 semanas',
    render: (r, zone) => <ZoneFigure kind="drop" row={r} zone={zone} />,
  },
  {
    key: 'pe',
    label: 'PER',
    render: (r, zone) => <ZoneFigure kind="pe" row={r} zone={zone} />,
  },
  { key: 'forward_pe', label: 'PER adel.', hint: 'PER sobre beneficios estimados', render: (r) => fmtNum(r.forward_pe) },
  { key: 'market_cap', label: 'Capitaliz.', hint: 'En la moneda del valor; en ETFs, patrimonio del fondo', render: (r) => fmtCap(r.market_cap) },
  { key: 'dividend_yield', label: 'Div.', hint: 'Rentabilidad por dividendo', render: (r) => fmtPct(r.dividend_yield, false) },
]

// Precio que destella cuando cambia de verdad tras una recarga (no en la primera carga)
function FlashPrice({ row }: { row: Row }) {
  const prev = useRef(row.price)
  const [flashes, setFlashes] = useState(0)
  useEffect(() => {
    if (prev.current !== row.price) {
      prev.current = row.price
      setFlashes((n) => n + 1)
    }
  }, [row.price])
  return (
    <span key={flashes} className={flashes ? 'flash' : undefined}>
      {fmtPrice(row.price, row.currency)}
    </span>
  )
}

// Titular de Seguimiento: siempre habla de Mi lista, mire lo que mire el panel de Oportunidades
function trackingLines(total: number | null, thr: Thresholds | null, zone: Zone): [string | null, string | null] {
  if (total === null) return [null, null]
  if (total === 0) return ['Tu lista está vacía.', 'Añade un símbolo para empezar.']
  const all = total === 1 ? 'Tu único valor' : `Tus ${countWord(total)} valores`
  if (thr && thr.minDrop == null && thr.maxPe == null) return [all, 'sin umbrales definidos.']
  if (zone === 'error') return [all, 'no se pudo calcular quién cumple tus umbrales.']
  if (zone === null) return [null, null]
  const { n } = zone
  if (total === 1) return ['Tu único valor', n === 1 ? 'cumple hoy tus umbrales.' : 'no cumple hoy tus umbrales.']
  const of = `de tus ${countWord(total)} valores`
  if (n === 0) return [`Ninguno ${of}`, 'cumple hoy tus umbrales.']
  if (n === 1) return [`Uno ${of}`, 'cumple hoy tus umbrales.']
  return [`${countWord(n, 'm', true)} ${of}`, 'cumplen hoy tus umbrales.']
}

const signed = (sym: string, v: number) => `${sym} ${fmtPct(v)}`

// Las tres cifras del día sobre Mi lista, siempre las tres: la que no tiene dato sale con «—». Las filas sin datos de precio (ok: false) no entran
function dayFigures(rows: Row[]): Figure[] {
  const ok = rows.filter((r) => r.ok)
  const best = extremeRow(ok, 'change_1d', 'max')
  const worst = ok.filter((r) => r.change_1d != null).length >= 2 ? extremeRow(ok, 'change_1d', 'min') : null
  const farthest = extremeRow(ok, 'from_52w_high', 'min')
  const figure = (label: string, row: Row | null, v: number | null | undefined): Figure =>
    row && v != null ? { label, value: signed(row.symbol, v), tone: tone(v) } : { label, value: EMDASH }
  const two = worst != null
  return [
    figure('Mejor hoy', two ? best : null, best?.change_1d),
    figure('Peor hoy', worst, worst?.change_1d),
    figure('Más lejos de su máximo', farthest, farthest?.from_52w_high),
  ]
}

export type TrackingProps = {
  rows: Row[] | null
  loadError: string | null
  onReload: () => void | Promise<unknown>
  zone: Zone
  thr: Thresholds | null
  selected: string | null
  onOpen: (symbol: string, opener?: HTMLElement | null) => void
  onRemove: (symbol: string, byKeyboard: boolean) => void
  restoreRemoved: (symbol: string) => Promise<boolean>
}

// Pestaña Seguimiento: solo pinta Mi lista (la lista y el borrado viven en useWatchlist); el estado de aquí es el del formulario y la vista
export default function Tracking({ rows, loadError, onReload, zone, thr, selected, onOpen, onRemove, restoreRemoved }: TrackingProps) {
  const [filter, setFilter] = useState<Filter>('ALL')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'symbol', desc: false })
  const [symbol, setSymbol] = useState('')
  const [adding, setAdding] = useState(false)
  const addingRef = useRef(false)
  const [addError, setAddError] = useState<string | null>(null)
  const search = useRef<SymbolSearchHandle>(null)

  const visible = useMemo(() => {
    if (!rows) return []
    const filtered = rows.filter((r) =>
      filter === 'ALL' ? true : filter === 'ETF' ? r.kind === 'ETF' : r.region === filter,
    )
    return sortRows(filtered, sort.key, sort.desc)
  }, [rows, filter, sort])

  const zoneThr = useMemo(() => zoneThresholds(thr), [thr])
  const figures = useMemo(() => (rows && rows.length > 0 ? dayFigures(rows) : []), [rows])
  const asOf = rows?.find((r) => r.as_of)?.as_of
  // Si la carga falla y no hay datos, el titular es el nombre de la sección en vez del hueco de carga
  const [headLine1, headLine2] = !rows && loadError ? ['Mi lista', null] : trackingLines(rows ? rows.length : null, thr, zone)

  async function onAdd(raw: string) {
    const s = raw.trim()
    if (!s || addingRef.current) return
    addingRef.current = true
    setAdding(true)
    setAddError(null)
    try {
      if (!(await restoreRemoved(s.toUpperCase()))) await addSymbol(s)
      setSymbol('')
      await onReload()
    } catch (err) {
      const message = (err as Error).message
      if (message.startsWith(YAHOO_NOT_FOUND)) search.current?.suggest(s)
      else setAddError(message)
    } finally {
      addingRef.current = false
      setAdding(false)
    }
  }

  function onView(raw: string) {
    const s = raw.trim().toUpperCase()
    if (!s) return
    onOpen(s, document.getElementById('sym'))
    setSymbol('')
  }

  // Elegir una sugerencia solo rellena el campo; Enter con el símbolo completo abre su ficha
  function onPickSymbol(s: string, how: 'option' | 'enter') {
    if (how === 'option') setSymbol(s)
    else onView(s)
  }

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'symbol' }))
  }

  return (
    <>
      <Headline title="Mi lista" line1={headLine1} line2={headLine2} />
      {figures.length > 0 && <DayFigures figures={figures} />}
      <header className="top">
        <form className="add" onSubmit={(e) => { e.preventDefault(); search.current?.submit() }}>
          <SymbolSearch
            ref={search}
            id="sym"
            label="Símbolo"
            labelHidden
            placeholder="Símbolo, p. ej. BBVA.MC"
            value={symbol}
            onChange={setSymbol}
            onPick={onPickSymbol}
          />
          <button type="submit" className="secondary" disabled={!symbol.trim()}>Ver ficha</button>
          <button type="button" disabled={adding || !symbol.trim()} onClick={() => void onAdd(symbol)}>
            {adding ? 'Añadiendo…' : 'Añadir a mi lista'}
          </button>
          {addError && <p className="form-error" role="alert">{addError}</p>}
        </form>
      </header>

      <div className="track-filters-row">
        <div className="seg track-filters" role="group" aria-label="Filtrar por mercado">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
          <SegPill />
        </div>
        <p className="sub track-sub">
          {rows ? `${rows.length} ${rows.length === 1 ? 'valor' : 'valores'}` : 'Cargando precios de Yahoo Finance…'}
          {rows && asOf && ` · cierre ${new Date(asOf).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('.', '')}`}
        </p>
      </div>

      {loadError && (
        <p className="banner" role="alert">
          No se han podido cargar los datos: {loadError} Comprueba que el backend está en marcha y{' '}
          <button className="link" onClick={onReload}>vuelve a intentarlo</button>.
        </p>
      )}

      <div className="table-wrap">
        <table className="rows-clickable dense track-table">
          <thead>
            <tr>
              <SortHeader col={{ key: 'symbol', label: 'Valor' }} sort={sort} onSort={toggleSort} />
              {COLS.map((c) => (
                <SortHeader key={c.key} col={c} sort={sort} onSort={toggleSort} />
              ))}
              <th scope="col">3 meses</th>
              <th><span className="visually-hidden">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            {!rows && !loadError &&
              Array.from({ length: 6 }, (_, i) => (
                <tr key={i} className="skeleton">
                  <td colSpan={COLS.length + 3}><span /></td>
                </tr>
              ))}
            {rows && visible.length === 0 && (
              <tr>
                <td colSpan={COLS.length + 3} className="empty">
                  {rows.length === 0 ? 'Tu lista está vacía. Añade un símbolo arriba para empezar.' : 'Ningún valor de tu lista entra en este filtro.'}
                </td>
              </tr>
            )}
            {visible.map((r, i) => {
              const zone = r.ok ? zoneReasons(r, zoneThr) : []
              return (
                <tr key={r.symbol} className={`enter-item${r.symbol === selected ? ' selected' : ''}`} style={stagger(i, '650ms')} onClick={(e) => onOpen(r.symbol, e.currentTarget.querySelector<HTMLElement>('button.sym'))}>
                  <th scope="row" className="name">
                    <div className="name-cell">
                      <button className="sym" aria-pressed={r.symbol === selected} title="Ver la ficha">
                        {r.symbol}
                      </button>
                      {inZone(zone, zoneThr) && <ZoneTag />}
                      <span className="nm" title={r.name}>{r.name}</span>
                      {!r.ok && <span className="nm warn">Sin datos de precio</span>}
                    </div>
                  </th>
                  {COLS.map((c) => (
                    <td key={c.key} className={`num ${c.className?.(r) ?? ''}`.trim()}>{c.render(r, zone)}</td>
                  ))}
                  <td><Sparkline closes={r.spark_3m} /></td>
                  <td>
                    <button className="remove" onClick={(e) => {
                        e.stopPropagation()
                        onRemove(r.symbol, e.detail === 0 && document.activeElement === e.currentTarget)
                      }} aria-label={`Quitar ${r.symbol} de la lista`} title="Quitar de la lista">
                      ×
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
