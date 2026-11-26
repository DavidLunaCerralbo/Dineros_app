import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listSaved, updateSaved, type Saved } from './backtestApi'
import { edgeText, stocks } from './BacktestCollection.helpers'
import { VERDICT_ORDER, VERDICT_TEXT, type Verdict } from './verdictText'
import DayFigures, { type Figure } from './DayFigures'
import { EMDASH, fmtPct, fmtPrice, timeFmt, tone } from './format'
import Headline from './Headline'
import { stagger } from './motion'
import Sparkline from './Sparkline'
import { staleNote } from './staleNote'
import { fetchWatch, startWatch, type WatchMatch, type WatchTest } from './watchApi'
import './styles/watch.css'

interface Props {
  selected: string | null
  onPick: (symbol: string, opener?: HTMLElement | null) => void
  onGoToTests: () => void
  active?: boolean // false mientras la pestaña está oculta; al volver a true se pide de nuevo la lista y la comprobación
}

const POLL_MS = 3000
const COLS = 6

// «4 nov»; si es de otro año que hoy, «4 nov 2025». La fecha es de día: la zona horaria no la mueve
const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const dayYearFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
function fmtDay(iso: string): string {
  const sameYear = Number(iso.slice(0, 4)) === new Date().getFullYear()
  return (sameYear ? dayFmt : dayYearFmt).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`))
}

type State = 'pending' | 'error' | 'done'

interface Group {
  saved: Saved
  verdict: Verdict
  state: State
  test: WatchTest | null
  matches: WatchMatch[] // de la más reciente a la más antigua
}

const verdictOf = (s: Saved): Verdict => s.summary?.verdict ?? 'untested'

// Vigiladas primero; dentro, por veredicto y luego por nombre
function orderSaved(list: Saved[]): Saved[] {
  const rank = (s: Saved) => VERDICT_ORDER.indexOf(verdictOf(s))
  return [...list].sort((a, b) => Number(b.watched) - Number(a.watched) || rank(a) - rank(b) || a.name.localeCompare(b.name, 'es'))
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

function headlineLines(saved: Saved[] | null, groups: Group[], failed: boolean): [string | null, string | null] {
  if (!saved) return failed ? ['Oportunidades', null] : [null, null]
  if (saved.length === 0) return ['Aún no hay pruebas guardadas', 'Guárdalas en Pruebas para vigilarlas aquí.']
  if (groups.length === 0) return ['No vigilas ninguna prueba', 'Marca alguna en la lista.']
  if (groups.some((g) => g.state === 'pending')) return [null, null]
  // Una prueba con error no se sabe si se cumple: no cuenta como «no se cumple»
  const nFailed = groups.filter((g) => g.state === 'error').length
  const nFailedText = nFailed === 0 ? '' : ` ${nFailed} no se ${plural(nFailed, 'pudo', 'pudieron')} comprobar.`
  const checked = groups.filter((g) => g.state === 'done')
  if (checked.length === 0) return ['No se han podido comprobar tus pruebas', `${nFailed} ${plural(nFailed, 'prueba falló', 'pruebas fallaron')}.`]
  const hits = new Set(checked.flatMap((g) => g.matches.map((m) => m.symbol))).size
  if (hits === 0) {
    return [
      nFailed === 0 ? 'Ninguna acción cumple hoy tus pruebas' : 'Ninguna acción cumple hoy las pruebas comprobadas',
      `Vigilas ${groups.length} ${plural(groups.length, 'prueba', 'pruebas')}.${nFailedText}`,
    ]
  }
  const matching = checked.filter((g) => g.matches.length > 0).length
  const none = checked.length - matching
  return [
    `${hits} ${plural(hits, 'acción cumple', 'acciones cumplen')} hoy ${matching} de tus pruebas`,
    (none === 0 ? (nFailed === 0 ? 'Todas tus pruebas vigiladas tienen alguna.' : 'Todas las comprobadas tienen alguna.') : `${none} ${plural(none, 'prueba vigilada no se cumple', 'pruebas vigiladas no se cumplen')} en ninguna.`) + nFailedText,
  ]
}

function figures(groups: Group[]): Figure[] {
  const done = groups.filter((g) => g.state === 'done')
  const counts = new Map<string, number>()
  for (const g of groups) for (const m of g.matches) counts.set(m.symbol, (counts.get(m.symbol) ?? 0) + 1)
  // El primero por orden de la tabla: Map conserva el de la primera aparición y solo gana uno con más pruebas
  let top: [string, number] | null = null
  for (const e of counts) if (!top || e[1] > top[1]) top = e
  const latest = done.filter((g) => g.test?.data_until).reduce<WatchTest | null>((b, g) => (!b || g.test!.data_until! > b.data_until! ? g.test : b), null)
  let until = EMDASH
  if (latest?.data_until) {
    until = fmtDay(latest.data_until)
    if (latest.live) until += `${latest.downloaded_at ? `, ${timeFmt.format(new Date(latest.downloaded_at))}` : ''} (sesión en curso)`
  }
  return [
    { label: 'Pruebas vigiladas', value: String(groups.length) },
    { label: 'Acciones que cumplen alguna', value: done.length > 0 ? String(counts.size) : EMDASH },
    { label: 'Cumple más pruebas', value: top ? `${top[0]} (${top[1]})` : EMDASH },
    { label: 'Datos hasta', value: until },
  ]
}

function pickMeta(s: Saved): string {
  const v = verdictOf(s)
  if (!s.summary || v === 'untested') return `${stocks(s)} · ${VERDICT_TEXT.untested}`
  return [stocks(s), VERDICT_TEXT[v], edgeText(s.summary), `${s.summary.n} casos`].join(' · ')
}

// Dónde mira la prueba, su ventaja con margen y sus casos: la evidencia bajo la que se leen sus acciones
function groupMeta(s: Saved): string {
  if (!s.summary) return stocks(s)
  return [stocks(s), edgeText(s.summary), `${s.summary.n} casos`].join(' · ')
}

export default function SavedWatch({ selected, onPick, onGoToTests, active = true }: Props) {
  const [saved, setSaved] = useState<Saved[] | null>(null)
  const [order, setOrder] = useState<number[]>([]) // el orden de la lista se fija al cargarla: marcar una casilla no la reordena
  const [watch, setWatch] = useState<WatchTest[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0) // repite el sondeo aunque la respuesta no cambie nada
  const gen = useRef(0) // cada comprobación nueva deja obsoletas las respuestas de las anteriores
  const seq = useRef(0) // cada casilla cambiada
  const chain = useRef<Promise<void>>(Promise.resolve()) // los PATCH van de uno en uno
  const dirty = useRef(false) // hay un PATCH guardado sin comprobar

  const showWatch = useCallback((g: number, tests: WatchTest[]) => {
    if (g !== gen.current) return
    setWatch(tests)
    setError(null)
  }, [])

  const failWatch = useCallback((g: number, e: Error) => {
    if (g === gen.current) setError(e.message)
  }, [])

  const check = useCallback(async () => {
    const g = ++gen.current
    try {
      showWatch(g, (await startWatch()).tests)
    } catch (e) {
      failWatch(g, e as Error)
    }
  }, [showWatch, failWatch])

  useEffect(() => {
    if (!active) return
    listSaved()
      .then((list) => {
        setOrder(orderSaved(list).map((s) => s.id))
        setSaved(list)
      })
      .catch((e: Error) => setError(e.message))
    const g = ++gen.current
    startWatch().then((d) => showWatch(g, d.tests), (e) => failWatch(g, e as Error))
  }, [active, showWatch, failWatch])

  const anyRunning = watch?.some((t) => t.status === 'running') ?? false

  // Mientras alguna prueba se calcula, pregunta cada 3 s
  useEffect(() => {
    if (!anyRunning) return
    const ctl = new AbortController()
    const t = setTimeout(async () => {
      const g = gen.current
      try {
        const d = await fetchWatch()
        if (!ctl.signal.aborted && g === gen.current) setWatch(d.tests)
      } catch {
        // se vuelve a intentar en la siguiente vuelta
      }
      if (!ctl.signal.aborted) setTick((n) => n + 1)
    }, POLL_MS)
    return () => {
      ctl.abort()
      clearTimeout(t)
    }
  }, [anyRunning, watch, tick])

  function toggle(s: Saved) {
    const next = !s.watched
    const set = (id: number, watched: boolean) => setSaved((list) => list && list.map((x) => (x.id === id ? { ...x, watched } : x)))
    set(s.id, next)
    const mine = ++seq.current
    chain.current = chain.current.then(async () => {
      try {
        await updateSaved(s.id, { watched: next })
        dirty.current = true
      } catch (e) {
        set(s.id, !next)
        setError((e as Error).message)
      }
      // Con otra casilla cambiada detrás, solo cuenta la comprobación de esa
      if (mine === seq.current && dirty.current) {
        dirty.current = false
        await check()
      }
    })
  }

  const ordered = useMemo(() => {
    const pos = (id: number) => (order.includes(id) ? order.indexOf(id) : order.length)
    return saved ? [...saved].sort((a, b) => pos(a.id) - pos(b.id)) : []
  }, [saved, order])
  const groups = useMemo<Group[]>(
    () =>
      ordered
        .filter((s) => s.watched)
        .map((s) => {
          const test = watch?.find((t) => t.id === s.id) ?? null
          const state: State = !test || test.status === 'running' ? 'pending' : test.status
          const matches = state === 'done' && test ? [...test.matches].sort((a, b) => b.since.localeCompare(a.since)) : []
          return { saved: s, verdict: verdictOf(s), state, test, matches }
        }),
    [ordered, watch],
  )

  const [line1, line2] = headlineLines(saved, groups, error != null)
  const figs = useMemo(() => figures(groups), [groups])
  const note = useMemo(
    () => staleNote([...new Set(watch?.filter((t) => t.status === 'done').flatMap((t) => t.symbols_stale ?? []))]),
    [watch],
  )
  const groupOf = (id: number) => groups.find((g) => g.saved.id === id)

  function count(s: Saved) {
    if (!s.watched) return <span className="watch-count">{EMDASH}</span>
    const g = groupOf(s.id)
    if (!g || g.state === 'pending') return <span className="watch-count" role="img" aria-label="Comprobando">…</span>
    if (g.state === 'error') return <span className="watch-count">{EMDASH}</span>
    return <span className={`watch-count${g.matches.length === 0 ? ' zero' : ''}`}>{g.matches.length}</span>
  }

  return (
    <section className="watch" aria-label="Pruebas guardadas">
      <Headline title="Oportunidades" line1={line1} line2={line2} />
      {saved && <DayFigures figures={figs} />}
      {saved && saved.length > 0 && (
        <div role="status">{note && <p className="chart-note">{note}</p>}</div>
      )}
      {saved && saved.length === 0 && (
        <p className="watch-hint">
          <button className="link" onClick={onGoToTests}>Ir a Pruebas</button>
        </p>
      )}
      {error && <p className="banner" role="alert">{error}</p>}

      {saved && saved.length > 0 && (
        <div className="watch-cols">
          <div className="enter-item" style={stagger(0)}>
            <h2 className="watch-title">Tus pruebas</h2>
            <ul className="watch-list">
              {ordered.map((s) => (
                <li key={s.id} className={`watch-pick${s.watched ? '' : ' muted'}`}>
                  <label>
                    <input type="checkbox" checked={s.watched} onChange={() => toggle(s)} />
                    <span className="watch-pick-name">
                      {s.name}
                      <small>{pickMeta(s)}</small>
                    </span>
                  </label>
                  {count(s)}
                </li>
              ))}
            </ul>
            <p className="watch-note">El número es cuántas acciones la cumplen hoy. Las que no ganan al azar salen en gris.</p>
          </div>

          <div className="enter-item" style={stagger(1)}>
            {groups.length > 0 && (
              <div className="table-wrap">
                <table className="rows-clickable dense track-table watch-table">
                  <thead>
                    <tr>
                      <th scope="col" className="name">Valor</th>
                      <th scope="col">Desde</th>
                      <th scope="col">Precio</th>
                      <th scope="col" title="Variación desde el cierre anterior">Día</th>
                      <th scope="col" title="Distancia al máximo de 52 semanas">Desde máx.</th>
                      <th scope="col">3 meses</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((g) => (
                      <GroupRows key={g.saved.id} g={g} selected={selected} onPick={onPick} onRetry={() => void check()} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="watch-note">La ventaja de cada prueba es su media histórica frente a días al azar, no una previsión para la acción. En los índices se usa su composición de hoy.</p>
          </div>
        </div>
      )}
    </section>
  )
}

function GroupRows({ g, selected, onPick, onRetry }: { g: Group; selected: string | null; onPick: Props['onPick']; onRetry: () => void }) {
  const note = (cell: React.ReactNode, cls = '') => (
    <tr>
      <td colSpan={COLS} className={`empty ${cls}`.trim()}>{cell}</td>
    </tr>
  )
  return (
    <>
      <tr className="watch-group">
        <th colSpan={COLS} scope="colgroup">
          {g.saved.name}{' '}
          <small>{groupMeta(g.saved)}</small>
        </th>
      </tr>
      {g.state === 'pending' &&
        note(`Comprobando…${g.test ? ` ${g.test.progress.done} de ${g.test.progress.total}` : ''}`)}
      {g.state === 'error' &&
        note(
          <>
            <span className="down">{g.test?.error || 'No se pudo comprobar esta prueba.'}</span>{' '}
            <button className="link" onClick={onRetry}>Reintentar</button>
          </>,
        )}
      {g.state === 'done' && g.matches.length === 0 && note('Ninguna acción la cumple hoy.')}
      {g.matches.map((m) => (
        <tr key={m.symbol} className={m.symbol === selected ? 'selected' : undefined} onClick={(e) => onPick(m.symbol, e.currentTarget.querySelector<HTMLElement>('button.sym'))}>
          <th scope="row" className="name">
            <button className="sym">{m.symbol}</button>
            {m.name && <span className="nm" title={m.name}>{m.name}</span>}
          </th>
          <td>{fmtDay(m.since)}</td>
          <td className="num">{fmtPrice(m.price ?? undefined, m.currency ?? '')}</td>
          <td className={`num ${tone(m.change_1d)}`.trim()}>{fmtPct(m.change_1d)}</td>
          <td className={`num ${tone(m.from_52w_high)}`.trim()}>{fmtPct(m.from_52w_high)}</td>
          <td><Sparkline closes={m.spark_3m} /></td>
        </tr>
      ))}
    </>
  )
}
