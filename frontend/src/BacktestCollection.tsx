import { useMemo, useState } from 'react'
import type { Saved } from './backtestApi'
import { conditionPhrase } from './BacktestBuilder.helpers'
import { edgeText, horizonSuffix, stocks } from './BacktestCollection.helpers'
import { VERDICT_ORDER, VERDICT_TEXT, type Verdict } from './verdictText'
import DayFigures from './DayFigures'
import { EMDASH, instantDay, fmtPts } from './format'
import Headline from './Headline'
import { EXAMPLES, type Example } from './backtestExamples'
import { stagger } from './motion'
import { SortHeader } from './sort'
import { sortRows } from './sort.helpers'
import './styles/backtest-collection.css'

export interface BacktestCollectionProps {
  saved: Saved[]
  loading: boolean
  pending: 'running' | 'unsaved' | null // investigación a la que se puede volver: calculándose o terminada sin guardar
  onOpen: (id: number) => void
  onNew: () => void
  onResume: () => void
  onExample: (example: Example) => void
}

type SortKey = 'name' | 'rank' | 'edge' | 'n' | 'tested'

interface Row {
  saved: Saved
  name: string
  verdict: Verdict
  // Las cifras que faltan son null: sortRows las deja al final en los dos sentidos
  rank: number | null
  edge: number | null
  n: number | null
  tested: number | null
}

const COLS: { key: SortKey; label: string; hint?: string }[] = [
  { key: 'rank', label: 'Veredicto', hint: 'Gana al azar, no se distingue, pocos casos, pocos periodos, pierde' },
  { key: 'edge', label: 'Ventaja', hint: 'Ventaja frente al azar en el plazo del titular, con su margen' },
  { key: 'n', label: 'Casos', hint: 'Casos de ese plazo' },
  { key: 'tested', label: 'Probada', hint: 'Fecha del resultado' },
]

const tone = (v: Verdict) => (v === 'wins' ? 'bc-pos' : v === 'loses' ? 'bc-neg' : '')

function toRow(s: Saved): Row {
  const v: Verdict = s.summary?.verdict ?? 'untested'
  return {
    saved: s,
    name: s.name,
    verdict: v,
    rank: v === 'untested' ? null : VERDICT_ORDER.indexOf(v),
    edge: s.summary?.edge ?? null,
    n: s.summary?.n ?? null,
    tested: s.tested_at ? Date.parse(s.tested_at) : null,
  }
}

function period(s: Saved['summary']): string {
  if (!s) return EMDASH
  const a = s.start.slice(0, 4)
  const b = s.end.slice(0, 4)
  return a === b ? a : `${a}–${b}`
}

const firstLine = (note: string) => note.split('\n').find((l) => l.trim() !== '')?.trim() ?? ''

function headlineLines(total: number, wins: number, loses: number, same: number, anySaved: boolean): [string, string] {
  if (!anySaved) return ['Aún no hay pruebas guardadas', 'Investiga una condición y guárdala con su resultado']
  if (total === 0) return ['Ninguna prueba tiene resultado todavía', 'Abre una y vuélvela a probar']
  const first = total === 1 ? `${wins} de 1 prueba gana al azar` : `${wins} de ${total} pruebas ganan al azar`
  return [first, `${loses} ${loses === 1 ? 'pierde' : 'pierden'} y ${same} ${same === 1 ? 'no se distingue' : 'no se distinguen'}`]
}

export default function BacktestCollection({ saved, loading, pending, onOpen, onNew, onResume, onExample }: BacktestCollectionProps) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'tested', desc: true })

  const rows = useMemo(() => saved.map(toRow), [saved])
  const tested = rows.filter((r) => r.verdict !== 'untested')
  const wins = tested.filter((r) => r.verdict === 'wins')
  const loses = tested.filter((r) => r.verdict === 'loses').length
  const same = tested.length - wins.length - loses
  // Mayor ventaja: la más alta entre las que ganan; en empate, la probada más recientemente
  const best = wins.reduce<Row | null>((b, r) => (!b || (r.edge ?? 0) > (b.edge ?? 0) || ((r.edge ?? 0) === (b.edge ?? 0) && (r.tested ?? 0) > (b.tested ?? 0)) ? r : b), null)

  const sorted = useMemo(() => {
    return sortRows(rows, sort.key, sort.desc)
  }, [rows, sort])

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' && key !== 'rank' }))
  }

  const lines = loading ? null : headlineLines(tested.length, wins.length, loses, same, saved.length > 0)

  return (
    <section className="bc">
      <div className="bc-head">
        <Headline title="Pruebas" line1={lines ? lines[0] : null} line2={lines ? lines[1] : null} />
        <button className="pf-btn pf-primary bc-new" onClick={onNew}>Investigar nueva prueba</button>
      </div>

      {loading ? (
        <p className="pf-empty">Cargando las pruebas…</p>
      ) : (
        <>
          {tested.length > 0 && (
            <div className="enter-item" style={stagger(0)} role="group" aria-label="Cifras">
              <DayFigures
                figures={[
                  { label: 'Ganan al azar', value: String(wins.length), tone: wins.length > 0 ? 'up' : undefined },
                  best && best.saved.summary
                    ? { label: 'Mayor ventaja', who: best.name, value: `${fmtPts(best.saved.summary.edge)}${horizonSuffix(best.saved.summary.days)}`, tone: 'up' }
                    : { label: 'Mayor ventaja', value: EMDASH },
                  { label: 'Probadas', value: `${tested.length} de ${saved.length}` },
                ]}
              />
            </div>
          )}

          {pending && (
            <p className="bc-running" role="status">
              {pending === 'running' ? 'Hay una prueba calculándose.' : 'Hay una prueba sin guardar.'}{' '}
              <button className="link" onClick={onResume}>Ver</button>
            </p>
          )}

          {saved.length > 0 ? (
            <div className="table-wrap enter-item" style={stagger(1)}>
              <table className="bc-table dense rows-clickable">
                <thead>
                  <tr>
                    <SortHeader col={{ key: 'name', label: 'Prueba' }} sort={sort} onSort={toggleSort} />
                    <th scope="col" className="bc-left">Condición</th>
                    <th scope="col" className="bc-left">Acciones</th>
                    <th scope="col" className="bc-left">Periodo</th>
                    {COLS.map((c) => <SortHeader key={c.key} col={c} sort={sort} onSort={toggleSort} />)}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => {
                    const s = r.saved
                    const phrase = conditionPhrase(s.definition.groups)
                    const note = firstLine(s.note)
                    return (
                      <tr key={s.id} onClick={() => onOpen(s.id)}>
                        <th scope="row" className="name">
                          <button className="sym" title={s.name}>{s.name}</button>
                          {note && <span className="bc-note" title={s.note.trim()}>{note}</span>}
                        </th>
                        <td className="bc-left bc-cond" title={phrase}><span>{phrase || EMDASH}</span></td>
                        <td className="bc-left">{stocks(s)}</td>
                        <td className="bc-left">{period(s.summary)}</td>
                        <td className={`bc-left bc-verdict ${tone(r.verdict)}`}>
                          {VERDICT_TEXT[r.verdict]}
                          {s.summary?.holds === 'no' && <span className="bc-gray"> · no se mantuvo</span>}
                        </td>
                        <td className={`num bc-edge ${tone(r.verdict) || 'bc-gray'}`}>{edgeText(s.summary)}</td>
                        <td className="num">{r.n ?? EMDASH}</td>
                        <td>{s.tested_at ? instantDay(s.tested_at) : EMDASH}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <p className="pf-empty">Aquí irán las pruebas que guardes, con su resultado y una nota.</p>
              <div className="bc-examples enter-item" style={stagger(1)} role="group" aria-label="Ejemplos para empezar">
                {EXAMPLES.map((ex) => (
                  <button key={ex.id} type="button" className="pf-btn" onClick={() => onExample(ex)}>{ex.label}</button>
                ))}
              </div>
            </>
          )}

          <p className="bc-disclaimer">Resultado pasado, no promesa. La app no recomienda comprar ni vender.</p>
        </>
      )}
    </section>
  )
}
