import { useMemo, useState, type CSSProperties } from 'react'
import { HOLDOUT_YEARS, type CaseRow, type GroupHorizon, type HorizonResult, type Holdout, type RunResult, type Stats } from './backtestApi'
import BacktestGroups from './BacktestGroups'
import { EMDASH, dayUtc, fmtAmount, fmtInt, fmtPct, fmtPctD, fmtPctPlainD, fmtPts, signed, tone } from './format'
import { stagger } from './motion'
import { SortHeader } from './sort'
import { sortRows } from './sort.helpers'
import { fmtMargin, hasNoCases, headlineHorizon, kindOf, sessions } from './BacktestResult.helpers'
import { staleNote } from './staleNote'
import { useWidth } from './useWidth'

// Filas con las que abre la tabla de casos y las que suma cada «Ver 100 más»
const INITIAL_CASES = 20
const PAGE = 100

function niceTicks(min: number, max: number, count = 5) {
  const raw = (max - min) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const ticks: number[] = []
  for (let t = Math.ceil(min / step - 1e-9) * step; t <= max + step * 1e-9; t += step) ticks.push(Math.abs(t) < step * 1e-9 ? 0 : t)
  return ticks
}

// Escala lineal de un dominio (siempre con el 0) a la zona de dibujo
function scaleOf(values: (number | null)[], left: number, width: number) {
  const vs = [0, ...values.filter((v): v is number => v != null)]
  let lo = Math.min(...vs)
  let hi = Math.max(...vs)
  const pad = (hi - lo || 0.01) * 0.08
  lo -= pad
  hi += pad
  return { x: (v: number) => left + ((v - lo) / (hi - lo)) * width, lo, hi }
}

// ---- Ventaja frente al azar: una fila por plazo, punto = ventaja, barra = margen de duda ----

function EdgeChart({ horizons }: { horizons: HorizonResult[] }) {
  const [wrap, width] = useWidth<HTMLDivElement>()
  const narrow = width < 520
  const rowH = 40
  const m = { top: 24, right: narrow ? 92 : 124, bottom: 40, left: narrow ? 52 : 64 }
  const iw = Math.max(width - m.left - m.right, 10)
  const height = m.top + rowH * horizons.length + m.bottom
  const pts = horizons.flatMap((h) => [h.edge, h.edge_low, h.edge_high]).map((v) => (v == null ? null : v * 100))
  const { x, lo, hi } = scaleOf(pts, m.left, iw)
  const ticks = niceTicks(lo, hi)
  const label =
    'Ventaja frente al azar por plazo, en puntos y con su margen de duda. ' +
    horizons
      .map((h) => `A ${sessions(h.days)}: ${h.edge == null ? 'sin casos' : `${fmtPts(h.edge)}, ${h.distinct ? 'se distingue del azar' : 'no se distingue del azar'}`}`)
      .join('. ')

  return (
    <div className="bte-wrap" ref={wrap}>
      <svg data-chart="edge" className="bte" width={width} height={height} role="img" aria-label={label}>
        <text className="bte-axis-title" x={m.left - 8} y={12} textAnchor="end">sesiones</text>
        {ticks.map((t) => (
          <g key={t}>
            <line className="bte-grid" x1={x(t)} x2={x(t)} y1={m.top - 4} y2={height - m.bottom + 4} />
            <text className="bte-axis" x={x(t)} y={height - m.bottom + 18} textAnchor="middle">{t === 0 ? '0' : signed(t)}</text>
          </g>
        ))}
        <line className="bte-zero" x1={x(0)} x2={x(0)} y1={m.top - 4} y2={height - m.bottom + 4} />
        <text className="bte-axis-title" x={m.left + iw / 2} y={height - 6} textAnchor="middle">puntos de ventaja</text>
        {horizons.map((h, i) => {
          const cy = m.top + rowH * i + rowH / 2
          const kind = kindOf(h)
          const note = h.n === 0 ? 'Sin casos' : h.verdict === 'few' ? 'Pocos casos' : h.verdict === 'few_periods' ? 'Pocos periodos' : null
          return (
            <g key={h.days} data-edge-row={h.days} data-kind={kind}>
              <text className="bte-axis bte-row-label" x={m.left - 8} y={cy} dy="0.32em" textAnchor="end">{h.days} ses.</text>
              {h.edge_low != null && h.edge_high != null && (
                <line data-bar className={`bte-bar ${kind}`} x1={x(h.edge_low * 100)} x2={x(h.edge_high * 100)} y1={cy} y2={cy} />
              )}
              {h.edge != null && <circle className={`bte-dot ${kind}`} cx={x(h.edge * 100)} cy={cy} r={4.5} />}
              <text className={`bte-fig ${kind}`} x={m.left + iw + 14} y={cy - (note ? 6 : 0)} dy="0.32em">{fmtPts(h.edge)}</text>
              {note && <text className="bte-note" x={m.left + iw + 14} y={cy + 9} dy="0.32em">{note}</text>}
            </g>
          )
        })}
      </svg>
      <p className="bte-legend">
        <span><i className="bte-key bte-key-dot" />Ventaja: condición menos azar</span>
        <span><i className="bte-key bte-key-bar" />Margen de duda (95 %)</span>
        <span>Gris: no se distingue del azar. Verde o rojo: sí se distingue.</span>
      </p>
    </div>
  )
}

// ---- Dispersión de un plazo: cajas p25–p75, bigotes p10–p90, mediana, peor y mejor caso ----

const SPREAD_ROWS = [
  { id: 'cond', label: 'Condición' },
  { id: 'random', label: 'Días al azar' },
] as const

function SpreadChart({ h }: { h: HorizonResult }) {
  const [wrap, width] = useWidth<HTMLDivElement>()
  const narrow = width < 520
  const m = { top: 8, right: 16, bottom: 36, left: narrow ? 84 : 100 }
  const rowH = 52
  const iw = Math.max(width - m.left - m.right, 10)
  const height = m.top + rowH * 2 + m.bottom
  const series: Record<'cond' | 'random', Stats | null> = { cond: h.n > 0 ? h : null, random: h.random.n > 0 ? h.random : null }
  const all = [series.cond, series.random].flatMap((s) => (s ? [s.min, s.max] : []))
  const { x, lo, hi } = scaleOf(all, m.left, iw)
  const ticks = niceTicks(lo * 100, hi * 100).map((t) => t / 100)
  const label =
    `Dispersión de los resultados a ${sessions(h.days)}. ` +
    SPREAD_ROWS.map((r) => {
      const s = series[r.id]
      return s ? `${r.label}: mediana ${fmtPctD(s.median)}, mitad central de ${fmtPctD(s.p25)} a ${fmtPctD(s.p75)}, peor ${fmtPctD(s.min)}, mejor ${fmtPctD(s.max)}` : `${r.label}: sin casos`
    }).join('. ')

  return (
    <div className="bte-wrap" ref={wrap}>
      <svg data-chart="spread" className="bte" width={width} height={height} role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="bte-grid" x1={x(t)} x2={x(t)} y1={m.top} y2={height - m.bottom + 4} />
            <text className="bte-axis" x={x(t)} y={height - m.bottom + 18} textAnchor="middle">{t === 0 ? '0 %' : fmtPct(t, false)}</text>
          </g>
        ))}
        <line className="bte-zero" x1={x(0)} x2={x(0)} y1={m.top} y2={height - m.bottom + 4} />
        {SPREAD_ROWS.map((r, i) => {
          const s = series[r.id]
          const cy = m.top + rowH * i + rowH / 2
          const ok = s && s.min != null && s.max != null && s.p10 != null && s.p90 != null && s.p25 != null && s.p75 != null && s.median != null
          return (
            <g key={r.id} data-spread-row={r.id}>
              <text className="bte-axis bte-row-label" x={m.left - 10} y={cy} dy="0.32em" textAnchor="end">{r.label}</text>
              {ok ? (
                <>
                  <line className="bte-range" x1={x(s.min!)} x2={x(s.max!)} y1={cy} y2={cy} />
                  <line className="bte-end" x1={x(s.min!)} x2={x(s.min!)} y1={cy - 7} y2={cy + 7} />
                  <line className="bte-end" x1={x(s.max!)} x2={x(s.max!)} y1={cy - 7} y2={cy + 7} />
                  <line className={`bte-whisker ${r.id}`} x1={x(s.p10!)} x2={x(s.p90!)} y1={cy} y2={cy} />
                  <rect className={`bte-box ${r.id}`} x={x(s.p25!)} y={cy - 10} width={Math.max(x(s.p75!) - x(s.p25!), 1)} height={20} rx={2} />
                  <line className="bte-median" x1={x(s.median!)} x2={x(s.median!)} y1={cy - 10} y2={cy + 10} />
                </>
              ) : (
                <text className="bte-note" x={m.left} y={cy} dy="0.32em">Sin casos</text>
              )}
            </g>
          )
        })}
      </svg>
      <p className="bte-legend">
        <span><i className="bte-key bte-key-box" />Mitad central de los casos (p25–p75)</span>
        <span><i className="bte-key bte-key-bar" />Bigotes p10–p90</span>
        <span><i className="bte-key bte-key-median" />Mediana</span>
        <span><i className="bte-key bte-key-end" />Peor y mejor caso</span>
      </p>
      <dl className="bte-extremes">
        {SPREAD_ROWS.map((r) => {
          const s = series[r.id]
          return (
            <div key={r.id} data-extremes={r.id}>
              <dt>{r.label}</dt>
              <dd><span>Peor caso</span> <strong>{s ? fmtPctD(s.min) : EMDASH}</strong></dd>
              <dd><span>Mejor caso</span> <strong>{s ? fmtPctD(s.max) : EMDASH}</strong></dd>
            </div>
          )
        })}
      </dl>
    </div>
  )
}

function Spread({ r, days, onPick }: { r: RunResult; days: number | undefined; onPick: (days: number) => void }) {
  const h = r.horizons.find((x) => x.days === days)
  if (!h) return null
  return (
    <section className="panel bt-panel enter-item" style={stagger(3)} aria-label="Dispersión" data-section="spread">
      <div className="panel-head">
        <h3>Dispersión de los resultados</h3>
        <div className="bte-pills" role="group" aria-label="Plazo en sesiones">
          {r.horizons.map((x) => (
            <button key={x.days} type="button" className="bte-pill" aria-pressed={x.days === h.days} onClick={() => onPick(x.days)}>{x.days}</button>
          ))}
          <span className="bte-pills-unit">sesiones</span>
        </div>
      </div>
      <p className="sub bt-sub">Cuánto se reparten los resultados a {sessions(h.days)}, frente a cualquier día al azar.</p>
      <SpreadChart h={h} />
    </section>
  )
}

// ---- Tramo reservado: una línea con la cifra que no se usó para montar la condición y una tabla plegada ----

const HOLDS_TEXT = {
  yes: 'Se mantiene el signo de la ventaja.',
  no: 'No se mantiene: la ventaja cambia de signo.',
}
const FEW_CASES_TEXT = 'Pocos casos para comprobarlo.'
const NO_EDGE_TEXT = 'Sin ventaja en el montaje: nada que comprobar.'

// Sin veredicto de «se mantiene»: o faltan casos en el tramo reservado, o el montaje no dio ventaja que comprobar
function holdsText(head: HorizonResult, row: GroupHorizon): string {
  if (head.holds === 'yes' || head.holds === 'no') return HOLDS_TEXT[head.holds]
  if (row.verdict === 'few') return FEW_CASES_TEXT
  return head.edge == null || head.edge === 0 ? NO_EDGE_TEXT : FEW_CASES_TEXT
}

// El día anterior al corte: hasta ahí llega el montaje
function dayBefore(iso: string): string {
  const d = new Date(iso)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

function HoldoutNote({ r }: { r: RunResult }) {
  const ho = r.holdout
  if (!ho) {
    if (!r.holdout_skipped) return null
    const years = r.holdout_years ?? HOLDOUT_YEARS
    return <p className="sub bt-sub">Periodo demasiado corto para reservar {years === 1 ? 'el último año' : `los últimos ${years} años`}: todo el periodo cuenta arriba.</p>
  }
  const head = headlineHorizon(r.horizons)
  const row = head ? ho.horizons.find((h) => h.days === head.days) : undefined
  return (
    <>
      {head && row && (
        <p className="sub bt-sub">
          Tramo reservado ({dayUtc(ho.start)} – {dayUtc(ho.end)}), sin usar arriba: a {sessions(row.days)}, ventaja de {fmtPts(row.edge)}
          {row.edge_low != null && row.edge_high != null && ` (de ${fmtMargin(row.edge_low, row.edge_high)})`}, {fmtInt(row.n)} casos
          {row.blocks != null && ` en ${fmtInt(row.blocks)} periodos`}. {holdsText(head, row)}
        </p>
      )}
      <HoldoutTable ho={ho} />
    </>
  )
}

const distinctText = (h: GroupHorizon) => (h.n === 0 ? EMDASH : h.verdict === 'few_periods' ? 'Pocos periodos' : h.distinct ? 'Sí' : 'No')

function HoldoutTable({ ho }: { ho: Holdout }) {
  return (
    <details className="bt-sub">
      <summary>Tramo reservado por plazo</summary>
      <div className="table-wrap">
        <table aria-label="Tramo reservado por plazo" className="bt-summary">
          <thead>
            <tr>
              <th scope="col">Plazo</th>
              <th scope="col">Casos</th>
              <th scope="col" title="Tramos de calendario distintos con algún caso. Hacen falta 20 para decir si se distingue.">Periodos</th>
              <th scope="col">Ventaja</th>
              <th scope="col">Margen</th>
              <th scope="col">¿Se distingue?</th>
            </tr>
          </thead>
          <tbody>
            {ho.horizons.map((h) => (
              <tr key={h.days}>
                <th scope="row" className="name">{sessions(h.days)}</th>
                <td className="num">{h.n}</td>
                <td className="num">{h.blocks ?? EMDASH}</td>
                <td className={`num bt-fig ${kindOf(h)}`}>{fmtPts(h.edge)}</td>
                <td className="num">{fmtMargin(h.edge_low, h.edge_high)}</td>
                <td>{distinctText(h)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

// ---- Tabla por plazo ----

function HorizonTable({ r }: { r: RunResult }) {
  return (
    <section className="panel bt-panel enter-item" style={stagger(4)} aria-label="Tabla por plazo">
      <div className="panel-head">
        <h3>Resultado por plazo</h3>
      </div>
      <div className="table-wrap">
        <table aria-label="Resumen por plazo" className="bt-summary">
          <thead>
            <tr>
              <th scope="col">Plazo</th>
              <th scope="col">Casos</th>
              <th scope="col" title="Tramos de calendario distintos con algún caso. Hacen falta 20 para decir si se distingue.">Periodos</th>
              <th scope="col">Condición</th>
              <th scope="col">Azar</th>
              <th scope="col">Ventaja</th>
              <th scope="col">Margen</th>
              <th scope="col">¿Se distingue?</th>
              <th scope="col" title="Casos con resultado positivo, de la condición">% positivos condición</th>
              <th scope="col" title="Casos con resultado positivo, de los días al azar">% positivos azar</th>
            </tr>
          </thead>
          <tbody>
            {r.horizons.map((h) => (
              <tr key={h.days}>
                <th scope="row" className="name">{sessions(h.days)}</th>
                <td className="num">{h.n}</td>
                <td className="num">{h.blocks ?? EMDASH}</td>
                <td className="num">{fmtPctD(h.mean)}</td>
                <td className="num">{fmtPctD(h.random.mean)}</td>
                <td className={`num bt-fig ${kindOf(h)}`}>{fmtPts(h.edge)}</td>
                <td className="num">{fmtMargin(h.edge_low, h.edge_high)}</td>
                <td>{h.n === 0 ? EMDASH : h.verdict === 'few_periods' ? 'Pocos periodos' : h.distinct ? 'Sí' : 'No'}</td>
                <td className="num">{fmtPctPlainD(h.pct_positive)}</td>
                <td className="num">{fmtPctPlainD(h.random.pct_positive)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.min_blocks != null && <p className="sub bt-sub">Periodos: bloques de calendario distintos con casos; hacen falta {r.min_blocks}.</p>}
    </section>
  )
}

// ---- Avisos (textos literales de «Restricciones globales»; «No se distingue del azar.» va solo en el titular) ----

function Notes({ r }: { r: RunResult }) {
  const warn: string[] = []
  if (r.used_universes.length > 0) warn.push('Se usa la composición de hoy del índice: faltan las empresas que salieron, y eso mejora el resultado.')
  if (r.horizons.some((h) => h.n > 0 && h.n < (r.min_cases ?? 0))) warn.push('Pocos casos: el resultado puede ser casualidad.')
  if (r.horizons.some((h) => h.verdict === 'few_periods')) warn.push(`Pocos periodos independientes: los casos se concentran en menos de ${r.min_blocks} tramos de calendario y la diferencia puede ser casualidad.`)
  if (r.symbols_missing.length > 0) warn.push(`Sin datos de: ${r.symbols_missing.join(', ')}`)
  const note = staleNote(r.symbols_stale)
  if (note) warn.push(note)
  return (
    <div className="bt-notes">
      {warn.length > 0 && (
        <ul className="bt-warn">
          {warn.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <p>Resultado pasado, no promesa. La app no recomienda comprar ni vender.</p>
      <p>Si pruebas muchas variantes hasta que una salga bien, lo más probable es que hayas encontrado ruido.</p>
    </div>
  )
}

// ---- Tablas ----

type CaseKey = string
const flat = (c: CaseRow, hs: HorizonResult[]) => ({ symbol: c.symbol, date: c.date, price: c.price, reserved: c.reserved ? 1 : 0, ...Object.fromEntries(hs.map((h) => [`r${h.days}`, c.returns[String(h.days)] ?? null])) }) as Record<string, string | number | null>

const CROSS_TITLE = 'El plazo acaba dentro del tramo reservado; no cuenta en el montaje.'
const CROSS_NOTE = '—: el plazo acaba dentro del tramo reservado; no cuenta en el montaje.'

function Cases({ r, onOpenCase, stage }: { r: RunResult; onOpenCase: (symbol: string, date: string, opener?: HTMLElement | null) => void; stage: number }) {
  const [sort, setSort] = useState<{ key: CaseKey; desc: boolean } | null>(null)
  const [shown, setShown] = useState(INITIAL_CASES)
  const rows = useMemo(() => r.cases.map((c) => flat(c, r.horizons)), [r.cases, r.horizons])
  const sorted = useMemo(() => (sort ? sortRows(rows, sort.key, sort.desc) : rows), [rows, sort])
  const cols: { key: CaseKey; label: string; hint?: string }[] = [
    { key: 'symbol', label: 'Acción' },
    { key: 'date', label: 'Fecha' },
    { key: 'price', label: 'Precio' },
    ...r.horizons.map((h) => ({ key: `r${h.days}`, label: `${h.days} ses.`, hint: `Resultado neto a ${sessions(h.days)}` })),
  ]
  const onSort = (k: CaseKey) => setSort((s) => (s?.key === k ? { key: k, desc: !s.desc } : { key: k, desc: k !== 'symbol' }))
  const hasCross = r.holdout != null && sorted.slice(0, shown).some((c) => c.reserved === 0 && r.horizons.some((h) => c[`r${h.days}`] == null))
  return (
    <section className="panel bt-panel enter-item" style={stagger(stage)} aria-label="Casos de la prueba">
      <div className="panel-head">
        <h3>Casos</h3>
        <p className="sub">
          {r.cases_total} {r.cases_total === 1 ? 'compra ficticia' : 'compras ficticias'}
          {r.cases.length < r.cases_total && ` · se muestran las ${r.cases.length} más recientes`}
        </p>
      </div>
      <div className="table-wrap">
        <table aria-label="Casos">
          <thead>
            <tr>{cols.map((c) => <SortHeader key={c.key} col={c} sort={sort} onSort={onSort} />)}</tr>
          </thead>
          <tbody>
            {sorted.slice(0, shown).map((c, i) => (
              <tr key={`${c.symbol}-${c.date}-${i}`}>
                <td className="bt-left">
                  <button type="button" className="sym" onClick={(e) => onOpenCase(String(c.symbol), String(c.date), e.currentTarget)} aria-label={`Abrir ${c.symbol} del ${dayUtc(String(c.date))}`}>{c.symbol}</button>
                </td>
                <td className="bt-left">{dayUtc(String(c.date))}{c.reserved === 1 && <span className="muted"> reservado</span>}</td>
                <td className="num">{fmtAmount(Number(c.price))}</td>
                {r.horizons.map((h) => {
                  const v = c[`r${h.days}`] as number | null
                  // Un caso del montaje sin resultado con tramo reservado: su plazo acaba pasado el corte
                  const crosses = v == null && r.holdout != null && c.reserved === 0
                  return <td key={h.days} className={`num bt-soft ${tone(v)}`} title={crosses ? CROSS_TITLE : undefined}>{fmtPctD(v)}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hasCross && <p className="sub bt-sub">{CROSS_NOTE}</p>}
      {shown < sorted.length && (
        <button type="button" className="pf-btn bt-more" onClick={() => setShown((s) => s + PAGE)}>
          Ver {PAGE} más ({sorted.length - shown} restantes)
        </button>
      )}
    </section>
  )
}

type BKey = 'symbol' | 'n' | 'mean' | 'random' | 'edge'

function Breakdown({ r }: { r: RunResult }) {
  const [days, setDays] = useState(headlineHorizon(r.horizons)?.days ?? 20)
  const [sort, setSort] = useState<{ key: BKey; desc: boolean } | null>({ key: 'n', desc: true })
  const [all, setAll] = useState(false)
  const rows = useMemo(
    () =>
      r.by_symbol.map((s) => {
        const mean = s.means[String(days)] ?? null
        const random = s.random_means?.[String(days)] ?? null
        return { symbol: s.symbol, n: s.ns?.[String(days)] ?? s.n, mean, random, edge: mean == null || random == null ? null : mean - random }
      }),
    [r.by_symbol, days],
  )
  const sorted = sort ? sortRows(rows, sort.key, sort.desc) : rows
  const onSort = (k: BKey) => setSort((s) => (s?.key === k ? { key: k, desc: !s.desc } : { key: k, desc: k !== 'symbol' }))
  if (rows.length === 0) return null
  return (
    <section className="panel bt-panel enter-item" style={stagger(6)} aria-label="Desglose">
      <div className="panel-head">
        <h3>Desglose por acción</h3>
        <label className="bt-pick">
          Plazo
          <select aria-label="Plazo del desglose" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {r.horizons.map((h) => <option key={h.days} value={h.days}>{sessions(h.days)}</option>)}
          </select>
        </label>
      </div>
      <p className="sub bt-sub">Para ver si el resultado lo hace una sola empresa.</p>
      <div className="table-wrap">
        <table aria-label="Desglose por acción">
          <thead>
            <tr>
              <SortHeader col={{ key: 'symbol', label: 'Acción' }} sort={sort} onSort={onSort} />
              <SortHeader col={{ key: 'n', label: 'Casos' }} sort={sort} onSort={onSort} />
              <SortHeader col={{ key: 'mean', label: `Media a ${sessions(days)}` }} sort={sort} onSort={onSort} />
              <SortHeader col={{ key: 'random', label: 'Azar de la acción' }} sort={sort} onSort={onSort} />
              <SortHeader col={{ key: 'edge', label: 'Ventaja' }} sort={sort} onSort={onSort} />
            </tr>
          </thead>
          <tbody>
            {(all ? sorted : sorted.slice(0, 10)).map((s) => (
              <tr key={s.symbol}>
                <th scope="row" className="name">{s.symbol}</th>
                <td className="num">{s.n}</td>
                <td className="num">{fmtPctD(s.mean)}</td>
                <td className="num">{fmtPctD(s.random)}</td>
                <td className="num bt-fig muted">{fmtPts(s.edge)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!all && sorted.length > 10 && (
        <button type="button" className="pf-btn bt-more" onClick={() => setAll(true)}>Ver todas ({sorted.length})</button>
      )}
    </section>
  )
}

export default function BacktestResult({ r, onOpenCase }: { r: RunResult; onOpenCase: (symbol: string, date: string, opener?: HTMLElement | null) => void }) {
  const none = hasNoCases(r)
  const [picked, setPicked] = useState<number | null>(null)
  // Un plazo elegido en la prueba anterior que esta no tiene no vale: se vuelve al del titular
  const days = picked != null && r.horizons.some((h) => h.days === picked) ? picked : headlineHorizon(r.horizons)?.days
  const hasGroups = (r.by_sector?.length ?? 0) > 0 || (r.by_industry?.length ?? 0) > 0
  return (
    <div className="bt-result">
      <section className="panel bt-panel enter-item" style={stagger(2)} aria-label="Resultado">
        <div className="panel-head">
          <h3>Ventaja frente al azar</h3>
          <p className="sub">
            Compra ficticia al cierre del día en que se cumple la condición, neta de comisión. Datos hasta el {dayUtc(r.data_until)} · {r.symbols_ok} {r.symbols_ok === 1 ? 'acción' : 'acciones'}.
            {r.holdout && ` Montaje hasta el ${dayUtc(dayBefore(r.holdout.start))}; ${r.holdout.years === 1 ? 'el último año se reserva y se enseña' : `los últimos ${r.holdout.years} años se reservan y se enseñan`} abajo.`}
          </p>
        </div>
        {none && <p className="bt-none">La condición no se cumplió ninguna vez en el periodo</p>}
        <EdgeChart horizons={r.horizons} />
        <HoldoutNote r={r} />
      </section>
      <Spread r={r} days={days} onPick={setPicked} />
      <HorizonTable r={r} />
      <section className="enter-item" style={{ '--i': 5 } as CSSProperties} aria-label="Avisos">
        <Notes r={r} />
      </section>
      {!none && <Breakdown r={r} />}
      {!none && days != null && <BacktestGroups bySector={r.by_sector} byIndustry={r.by_industry} days={days} />}
      {!none && r.cases.length > 0 && <Cases r={r} onOpenCase={onOpenCase} stage={hasGroups ? 8 : 7} />}
    </div>
  )
}
