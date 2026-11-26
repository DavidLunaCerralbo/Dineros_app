import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchTrades, type Pattern, type TradesResponse, type Trip } from './api'
import ChartPanel from './ChartPanel'
import Headline from './Headline'
import { stagger } from './motion'
import SegPill from './SegPill'
import { rangeFor } from './History.helpers'
import { countWord, dayFmt, EMDASH, fmtEur, fmtEurSigned, fmtNum, fmtPctD, fmtPrice, fmtUnits, tone } from './format'

type Status = 'all' | 'closed' | 'open'
type SortKey = 'name' | 'entry' | 'exit' | 'days' | 'gain' | 'annualized' | 'dist_ma200' | 'from_high' | 'pe'

const STATUSES: { id: Status; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'closed', label: 'Cerradas' },
  { id: 'open', label: 'Abiertas' },
]

const LABELS: Record<Pattern['dimension'], Record<Pattern['better'], string>> = {
  dist_ma200: { below: 'Entrar por debajo de la MM200', above: 'Entrar por encima de la MM200' },
  from_high: { below: 'Entrar con una caída desde máximos del 10 % o más', above: 'Entrar cerca de máximos' },
  pe: { below: 'Entrar con PER por debajo de 15', above: 'Entrar con PER de 15 o más' },
  days: { below: 'Vender antes de 90 días', above: 'Mantener 90 días o más' },
}

function sentence(p: Pattern) {
  const weak = p.weak ? ' (pocas ventas: tómalo como pista)' : ''
  return `${LABELS[p.dimension][p.better]} te fue mejor: ${fmtPctD(p.better_avg)} de media (${p.better_n} ventas) frente a ${fmtPctD(p.worse_avg)} (${p.worse_n} ventas)${weak}.`
}

function value(t: Trip, key: SortKey): number | string | null {
  switch (key) {
    case 'name': return t.name
    case 'entry': return t.entry.date
    case 'exit': return t.exit.date
    case 'days': return t.days
    case 'gain': return t.gain_pct
    case 'annualized': return t.annualized
    default: return t.entry[key]
  }
}

// Los valores vacíos («—») van siempre al final, en los dos sentidos
function compare(a: Trip, b: Trip, key: SortKey, desc: boolean) {
  const va = value(a, key)
  const vb = value(b, key)
  if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1
  const order = typeof va === 'string' && typeof vb === 'string' ? va.localeCompare(vb) : (va as number) - (vb as number)
  return desc ? -order : order
}

function headlineLines(summary: TradesResponse['summary']): [string, string] {
  const { closed, open, realized_eur: realized } = summary
  if (closed > 0) {
    return [
      `${countWord(closed, 'f', true)} ${closed === 1 ? 'operación cerrada' : 'operaciones cerradas'},`,
      `con ${fmtEurSigned(realized)} de resultado.`,
    ]
  }
  const none = 'Aún no has cerrado ninguna operación.'
  if (open === 0) return [none, 'Nada abierto todavía.']
  return [none, `${countWord(open, 'f', true)} ${open === 1 ? 'sigue abierta' : 'siguen abiertas'}.`]
}

const shortDay = (iso: string) => dayFmt.format(new Date(iso))
const pair = (a: string, b: string) => `${a} → ${b}`

export default function History({ onGoPortfolio, onOpenCompany }: { onGoPortfolio: () => void; onOpenCompany?: (symbol: string, opener?: HTMLElement | null) => void }) {
  const [data, setData] = useState<TradesResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>('all')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null)
  const [openRow, setOpenRow] = useState<number | null>(null)

  const show = useCallback((d: TradesResponse) => {
    setData(d)
    setError(null)
  }, [])

  const load = useCallback(async () => {
    try {
      show(await fetchTrades())
    } catch (e) {
      setError((e as Error).message)
    }
  }, [show])

  // Lo mismo que load(), pero con then: el compilador de React no deja llamar desde un efecto a una función async que cambia estado
  useEffect(() => {
    fetchTrades().then(show, (e) => setError((e as Error).message))
  }, [show])

  const visible = useMemo(() => {
    if (!data) return []
    // El índice de la API identifica la fila aunque se filtre u ordene
    const rows = data.trips.map((trip, id) => ({ trip, id })).filter((r) => status === 'all' || r.trip.status === status)
    if (!sort) return rows
    return [...rows].sort((a, b) => compare(a.trip, b.trip, sort.key, sort.desc))
  }, [data, status, sort])

  function toggleSort(key: SortKey) {
    setOpenRow(null)
    setSort((s) => (s?.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' }))
  }

  if (!data) {
    return (
      <section>
        {/* Sin datos y con error, el titular es el nombre de la sección en vez del hueco de carga */}
        <Headline title="Histórico" line1={error ? 'Histórico' : null} line2={null} />
        {error ? (
          <p className="banner" role="alert">
            No se ha podido cargar el histórico: {error}{' '}
            <button className="link" onClick={load}>vuelve a intentarlo</button>.
          </p>
        ) : (
          <p className="pf-empty">Cargando el histórico…</p>
        )}
      </section>
    )
  }

  const { summary, patterns, excluded, price_errors: priceErrors } = data
  const lines = headlineLines(summary)

  return (
    <section>
      <Headline title="Histórico" line1={lines[0]} line2={lines[1]} />
      {(summary.dividends_eur ?? 0) > 0 && <p className="sub">Dividendos cobrados: {fmtEur(summary.dividends_eur!)}</p>}

      {error && <p className="banner" role="alert">No se ha podido actualizar el histórico: {error}</p>}
      {priceErrors.length > 0 && (
        <p className="banner" role="alert">Sin precio de Yahoo para: {priceErrors.join(', ')}. Faltan sus métricas y sus viajes abiertos.</p>
      )}

      {data.trips.length === 0 ? (
        <div className="hist-empty">
          <p className="pf-empty">El Histórico se llena con las compras y ventas que apuntes en Mi cartera.</p>
          <button className="pf-btn pf-primary" onClick={onGoPortfolio}>Ir a Mi cartera</button>
        </div>
      ) : (
        <>
          <div className="hist-patterns enter-item" style={stagger(0)} role="region" aria-label="Patrones">
            {patterns.length > 0 ? (
              <ul>
                {patterns.map((p) => (
                  <li key={`${p.dimension}-${p.better}`}>{sentence(p)}</li>
                ))}
              </ul>
            ) : !summary.comparable ? (
              <p>Llevas {summary.sells} ventas: necesito al menos 3 en cada grupo para comparar.</p>
            ) : (
              <p>Con tus {summary.sells} ventas aún no veo diferencias claras.</p>
            )}
          </div>

          <div className="seg hist-filter enter-item" style={stagger(1)} role="group" aria-label="Estado">
            {STATUSES.map((s) => (
              <button key={s.id} aria-pressed={status === s.id} onClick={() => { setStatus(s.id); setOpenRow(null) }}>
                {s.label}
              </button>
            ))}
            <SegPill />
          </div>

          <div className="table-wrap enter-item" style={stagger(2)}>
            <table className="hist-table rows-clickable">
              <thead>
                <tr>
                  <Head k="name" label="Activo" sort={sort} onSort={toggleSort} left />
                  <Head k="entry" label="Entrada" sort={sort} onSort={toggleSort} />
                  <Head k="exit" label="Salida" sort={sort} onSort={toggleSort} />
                  <Head k="days" label="Días" sort={sort} onSort={toggleSort} />
                  <Head k="gain" label="Ganancia" sort={sort} onSort={toggleSort} />
                  <Head k="annualized" label="Anual" sort={sort} onSort={toggleSort} hint="Rentabilidad anualizada (solo desde 30 días)" />
                  <Head k="dist_ma200" label="Dist. MM200" sort={sort} onSort={toggleSort} hint="Distancia a la media de 200 sesiones, de la entrada a la salida" />
                  <Head k="from_high" label="Caída máx." sort={sort} onSort={toggleSort} hint="Caída desde el máximo de 52 semanas, de la entrada a la salida" />
                  <Head k="pe" label="PER" sort={sort} onSort={toggleSort} />
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={9} className="empty">Ninguna operación entra en este filtro.</td>
                  </tr>
                )}
                {visible.flatMap(({ trip: t, id }) => {
                  const isOpen = openRow === id
                  const rows = [
                    <tr key={id} className={isOpen ? 'selected' : undefined} onClick={() => setOpenRow(isOpen ? null : id)}>
                      <th scope="row" className="name">
                        <button className="sym" aria-expanded={isOpen} title="Ver la gráfica">{t.name}</button>
                        {t.status === 'open' && <span className="hist-tag">abierta</span>}
                      </th>
                      <td>{shortDay(t.entry.date)} · {fmtPrice(t.entry.price, t.currency)}
                        <span className="pf-sub">{fmtUnits(t.units)} part.</span>
                      </td>
                      <td>{t.status === 'open' ? 'hoy' : shortDay(t.exit.date)} · {fmtPrice(t.exit.price, t.currency)}</td>
                      <td>{t.days}</td>
                      <td className={tone(t.gain_eur)}>
                        {fmtEurSigned(t.gain_eur)}
                        <span className="pf-sub">{fmtPctD(t.gain_pct)}</span>
                      </td>
                      <td className={tone(t.annualized)}>{fmtPctD(t.annualized)}</td>
                      <td>{pair(fmtPctD(t.entry.dist_ma200), fmtPctD(t.exit.dist_ma200))}</td>
                      <td>{pair(fmtPctD(t.entry.from_high), fmtPctD(t.exit.from_high))}</td>
                      <td>{pair(t.entry.pe == null ? EMDASH : fmtNum(t.entry.pe), t.exit.pe == null ? EMDASH : fmtNum(t.exit.pe))}</td>
                    </tr>,
                  ]
                  if (isOpen) {
                    rows.push(
                      <tr key={`${id}-chart`} className="hist-chart">
                        <td colSpan={9}>
                          {onOpenCompany && (
                            <button className="link" onClick={(e) => onOpenCompany(t.symbol, e.currentTarget)}>Ver ficha</button>
                          )}
                          <ChartPanel
                            variant="embedded"
                            symbol={t.symbol}
                            initialRange={rangeFor(t.entry.date)}
                            markers={[
                              { date: t.entry.date, label: 'Entrada', kind: 'entry' },
                              { date: t.exit.date, label: 'Salida', kind: 'exit' },
                            ]}
                          />
                        </td>
                      </tr>,
                    )
                  }
                  return rows
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {excluded.length > 0 && <p className="hist-note">No entran las posiciones a mano: {excluded.join(', ')}.</p>}
    </section>
  )
}

function Head({
  k, label, hint, sort, onSort, left,
}: {
  k: SortKey
  label: string
  hint?: string
  sort: { key: SortKey; desc: boolean } | null
  onSort: (k: SortKey) => void
  left?: boolean
}) {
  const active = sort?.key === k
  return (
    <th scope="col" className={left ? 'hist-left' : undefined} aria-sort={active ? (sort!.desc ? 'descending' : 'ascending') : 'none'}>
      <button className="sort" onClick={() => onSort(k)} title={hint}>
        {label}
        <span className="caret" aria-hidden>{active ? (sort!.desc ? '▾' : '▴') : ''}</span>
      </button>
    </th>
  )
}
