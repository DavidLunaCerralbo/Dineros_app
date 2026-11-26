import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { fetchPortfolio, type Portfolio as PortfolioData, type PositionRow } from './api'
import { dayFmt, eurAxis, fmtEur, fmtEurSigned, fmtPctD, fmtPctPlainD, tone } from './format'
import Headline from './Headline'
import { stagger, useCountUp } from './motion'
import PortfolioBreakdown from './PortfolioBreakdown'
import PositionDetail from './PositionDetail'
import LineChart, { type Series } from './LineChart'
import { DividendForm, MovementForm, PositionForm, ValuationForm } from './PortfolioForms'

const POSITION_COLORS = ['var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)']

type FormKind = 'position' | 'movement' | 'valuation' | 'dividend' | null

// Posición a mano con valor pero sin aportado: no tiene ganancia que calcular
const noContribution = (p: PositionRow) => p.source === 'MANUAL' && p.value != null && p.gain == null

const sourceText = (p: PositionRow) =>
  p.source === 'YAHOO' ? 'Yahoo' : `a mano${p.last_valuation_date ? ` · ${dayFmt.format(new Date(p.last_valuation_date))}` : ''}`

// Las dos líneas del titular; `value` es el total (que cuenta al entrar)
function headlineLines(data: PortfolioData, value: number | null): [string, string] {
  const { totals, positions } = data
  if (positions.length === 0) return ['Aún no tienes posiciones.', 'Añade la primera para empezar.']
  if (totals.value == null) return ['Tu cartera aún no tiene valor.', 'Falta el precio de alguna posición.']
  const pct = totals.gain_pct
  // Con un decimal, por debajo de 0,05 % saldría «0,0 %»
  const body =
    pct == null
      ? 'sin ganancia calculada todavía'
      : Math.abs(pct) < 0.0005
        ? 'y ni gana ni pierde desde que empezaste'
        : `y ${pct < 0 ? 'pierde' : 'gana'} un ${fmtPctPlainD(Math.abs(pct))} desde que empezaste`
  const noPrice = !totals.complete
  // Sin ganancia en ninguna posición (pct nulo) ya se dice arriba: no hace falta explicar las a mano sin aportado
  const noContrib = pct != null && positions.some(noContribution)
  const missing = [
    noPrice && 'las posiciones sin precio',
    noContrib && (noPrice ? 'las a mano sin aportado' : 'las posiciones a mano sin aportado'),
  ].filter(Boolean)
  const left = missing.length ? ` (sin ${missing.join(' ni ')})` : ''
  return [`Tu cartera vale ${fmtEur(value)}`, `${body}${left}.`]
}

async function requestPortfolio(): Promise<PortfolioData> {
  const d = await fetchPortfolio()
  if (!d || !d.totals || !Array.isArray(d.positions) || !d.series) throw new Error('Respuesta inesperada del servidor.')
  return d
}

export default function Portfolio({ onOpenCompany }: { onOpenCompany?: (symbol: string, opener?: HTMLElement | null) => void }) {
  const [data, setData] = useState<PortfolioData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shown, setShown] = useState<Set<number>>(new Set())
  const [selected, setSelected] = useState<number | null>(null)
  const [closedOpen, setClosedOpen] = useState(false)
  const [form, setForm] = useState<FormKind>(null)
  const [reloads, setReloads] = useState(0)
  // Cuenta las cargas correctas de la cartera: el reparto se vuelve a pedir con cada una
  const [loaded, setLoaded] = useState(0)
  const counted = useCountUp(data?.totals.value ?? null)

  const show = useCallback((d: PortfolioData) => {
    setData(d)
    setLoaded((n) => n + 1)
    setError(null)
  }, [])

  const load = useCallback(async () => {
    try {
      show(await requestPortfolio())
    } catch (e) {
      setError((e as Error).message)
    }
  }, [show])

  // Lo mismo que load(), pero con then: el compilador de React no deja llamar desde un efecto a una función async que cambia estado
  useEffect(() => {
    requestPortfolio().then(show).catch((e) => setError((e as Error).message))
  }, [show])

  const series = useMemo<Series[]>(() => {
    if (!data) return []
    const out: Series[] = [
      { id: 'total', label: 'Valor total', color: 'var(--series-1)', values: data.series.value },
      { id: 'invested', label: 'Aportado', color: 'var(--series-2)', values: data.series.invested },
    ]
    data.positions.forEach((p, i) => {
      const values = data.series.positions[String(p.id)]
      if (shown.has(p.id) && values) {
        out.push({ id: `pos-${p.id}`, label: p.name, color: POSITION_COLORS[i % POSITION_COLORS.length], values, width: 1.5 })
      }
    })
    return out
  }, [data, shown])

  function toggle(id: number) {
    setShown((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  // Elegir una cerrada despliega su bloque, que si no la dejaría a la vista sin su fila
  function select(id: number) {
    setSelected(id)
    if (data?.positions.some((p) => p.id === id && p.closed)) setClosedOpen(true)
  }

  function onSeriesClick(id: string) {
    if (id.startsWith('pos-')) select(Number(id.slice(4)))
  }

  async function onSaved() {
    setForm(null)
    setReloads((n) => n + 1)
    await load()
  }

  const toggleForm = (k: Exclude<FormKind, null>) => setForm((f) => (f === k ? null : k))

  if (!data) {
    return (
      <section>
        {/* Sin datos y con error, el titular es el nombre de la sección en vez del hueco de carga */}
        <Headline title="Mi cartera" line1={error ? 'Mi cartera' : null} line2={null} />
        {error ? (
          <p className="banner" role="alert">
            No se ha podido cargar la cartera: {error}{' '}
            <button className="link" onClick={load}>vuelve a intentarlo</button>.
          </p>
        ) : (
          <p className="pf-empty">Cargando la cartera…</p>
        )}
      </section>
    )
  }

  const { totals, positions } = data
  const live = positions.filter((p) => !p.closed)
  const closed = positions.filter((p) => p.closed)
  const hasManual = positions.some((p) => p.source === 'MANUAL')
  const [line1, line2] = headlineLines(data, counted)

  // El importe del titular reserva el ancho de su valor final (en ch, con cifras tabulares)
  const reserve = totals.value != null && positions.length > 0 ? fmtEur(totals.value).length : undefined

  return (
    <section>
      <div className="pf-headline" style={reserve ? ({ '--count-ch': reserve } as CSSProperties) : undefined}>
        <Headline title="Mi cartera" line1={line1} line2={line2} />
      </div>
      <div className="pf-head">
        <div className="pf-actions">
          <button className="pf-btn pf-primary" onClick={() => toggleForm('position')}>Añadir posición</button>
          {positions.length > 0 && (
            <>
              <button className="pf-btn" onClick={() => toggleForm('movement')}>Apuntar movimiento</button>
              <button className="pf-btn" onClick={() => toggleForm('dividend')}>Apuntar dividendo</button>
            </>
          )}
          {hasManual && <button className="pf-btn" onClick={() => toggleForm('valuation')}>Apuntar valor</button>}
        </div>
      </div>

      {form === 'position' && <PositionForm onDone={onSaved} onCancel={() => setForm(null)} />}
      {form === 'movement' && <MovementForm positions={positions} onDone={onSaved} onCancel={() => setForm(null)} />}
      {form === 'dividend' && <DividendForm positions={positions} onDone={onSaved} onCancel={() => setForm(null)} />}
      {form === 'valuation' && <ValuationForm positions={positions} onDone={onSaved} onCancel={() => setForm(null)} />}

      {error && <p className="banner" role="alert">No se ha podido actualizar la cartera: {error}</p>}

      {positions.length > 0 && (
        <>
          {!totals.complete && (
            <p className="banner" role="alert">Falta el precio de alguna posición; el total no la incluye.</p>
          )}

          <dl className="pf-figures">
            <div className="card enter-item" style={stagger(0)}>
              <dt>Aportado</dt>
              <dd>{fmtEur(totals.invested)}</dd>
            </div>
            <div className="card enter-item" style={stagger(1)}>
              <dt>Ganancia</dt>
              <dd className={tone(totals.gain)}>
                {fmtEurSigned(totals.gain)}
                <span className="pf-sub">{fmtPctD(totals.gain_pct)}</span>
                {(totals.dividends ?? 0) > 0 && <span className="pf-sub">De ellos, {fmtEur(totals.dividends!)} en dividendos</span>}
              </dd>
            </div>
          </dl>

          <div className="panel enter-item" style={stagger(2)}>
            <ul className="legend pf-legend" aria-label="Líneas del gráfico">
              <li><span className="key" style={{ background: 'var(--series-1)' }} />Valor total</li>
              <li><span className="key" style={{ background: 'var(--series-2)' }} />Aportado</li>
              {positions.map((p, i) => {
                const available = String(p.id) in data.series.positions
                const why = p.source === 'YAHOO' ? 'Esta posición no tiene precio de Yahoo.' : 'Esta posición no tiene valor apuntado.'
                return (
                  <li key={p.id}>
                    <label title={available ? undefined : why}>
                      <input
                        type="checkbox"
                        checked={shown.has(p.id) && available}
                        disabled={!available}
                        aria-describedby={available ? undefined : `pf-nodata-${p.id}`}
                        onChange={() => toggle(p.id)}
                      />
                      <span>{p.name}</span>
                      {shown.has(p.id) && available && (
                        <span className="key" style={{ background: POSITION_COLORS[i % POSITION_COLORS.length] }} />
                      )}
                    </label>
                    {!available && <span id={`pf-nodata-${p.id}`} className="visually-hidden">{why}</span>}
                  </li>
                )
              })}
            </ul>
            <LineChart
              dates={data.series.dates}
              series={series}
              format={(v) => eurAxis.format(v)}
              label="Evolución de la cartera en euros"
              onSeriesClick={onSeriesClick}
              selectedSeries={selected != null ? `pos-${selected}` : undefined}
            />
          </div>

          {live.length > 0 && <PortfolioBreakdown reloadKey={loaded} onOpenPosition={select} />}

          {live.length === 0 ? (
            <p className="muted">No tienes posiciones abiertas.</p>
          ) : (
            <div className="table-wrap">
              <table className="rows-clickable" aria-label="Posiciones">
                <thead>
                  <tr>
                    <th scope="col">Posición</th>
                    <th scope="col">Valor</th>
                    <th scope="col">Ganancia</th>
                    <th scope="col">Fuente</th>
                  </tr>
                </thead>
                <tbody>
                  {live.map((p, n) => (
                    <tr
                      key={p.id}
                      className={`enter-item${p.id === selected ? ' selected' : ''}`}
                      style={stagger(3 + n)}
                      onClick={() => select(p.id)}
                    >
                      <th scope="row" className="name">
                        <button className="sym" aria-pressed={p.id === selected} title="Ver la posición">
                          {p.name}
                        </button>
                        {!p.price_ok && <span className="long warn">Sin datos de precio</span>}
                      </th>
                      <td>{fmtEur(p.value)}</td>
                      <td className={tone(p.gain_pct)} title={noContribution(p) ? 'Apunta lo que aportaste para calcular la ganancia' : undefined}>
                        {fmtPctD(p.gain_pct)}
                      </td>
                      <td>{sourceText(p)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {closed.length > 0 && (
            <details className="pf-closed" open={closedOpen} onToggle={(e) => setClosedOpen(e.currentTarget.open)}>
              <summary>Cerradas ({closed.length})</summary>
              <div className="table-wrap">
                <table className="rows-clickable" aria-label="Posiciones cerradas">
                  <thead>
                    <tr>
                      <th scope="col">Posición</th>
                      <th scope="col">Ganancia</th>
                      <th scope="col">Fuente</th>
                    </tr>
                  </thead>
                  <tbody>
                    {closed.map((p) => (
                      <tr key={p.id} className={p.id === selected ? 'selected' : undefined} onClick={() => select(p.id)}>
                        <th scope="row" className="name">
                          <button className="sym" aria-pressed={p.id === selected} title="Ver la posición">
                            {p.name}
                          </button>
                          {!p.price_ok && <span className="long warn">Sin datos de precio</span>}
                        </th>
                        <td className={tone(p.gain)}>
                          {fmtEurSigned(p.gain)}
                          <span className="pf-sub">{fmtPctD(p.gain_pct)}</span>
                        </td>
                        <td>{sourceText(p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}

          {selected != null && positions.some((p) => p.id === selected) && (
            <PositionDetail key={selected} id={selected} reloadKey={reloads} onChanged={load} onOpenCompany={onOpenCompany} />
          )}
        </>
      )}
    </section>
  )
}
