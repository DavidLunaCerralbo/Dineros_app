import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SortHeader } from './sort'
import { sortRows } from './sort.helpers'
import { createFund, deleteFund, fetchFunds, searchFunds, updateFund, type Candidate, type Fund } from './fundsApi'
import { countWord, EMDASH, fmtPct, fmtPctD, fmtPctPlainD, tone } from './format'
import DayFigures, { type Figure } from './DayFigures'
import { extremeRow } from './extremeRow'
import Headline from './Headline'
import { stagger } from './motion'

type SortKey = 'name' | 'group' | 'currency' | 'ter' | 'return_1y' | 'return_3y' | 'return_5y' | 'volatility_3y' | 'max_drawdown_5y'

const COLUMNS: { key: SortKey; label: string; hint?: string }[] = [
  { key: 'name', label: 'Nombre' },
  { key: 'group', label: 'Grupo' },
  { key: 'currency', label: 'Moneda' },
  { key: 'ter', label: 'TER', hint: 'Gastos corrientes anuales' },
  { key: 'return_1y', label: 'Rent. 1A', hint: 'Rentabilidad del último año' },
  { key: 'return_3y', label: 'Rent. 3A', hint: 'Rentabilidad anualizada de 3 años' },
  { key: 'return_5y', label: 'Rent. 5A', hint: 'Rentabilidad anualizada de 5 años' },
  { key: 'volatility_3y', label: 'Volatilidad 3A', hint: 'Volatilidad anualizada de los últimos 3 años' },
  { key: 'max_drawdown_5y', label: 'Peor caída 5A', hint: 'Mayor caída desde un máximo en los últimos 5 años' },
]

const MAX_COMPARED = 6 // tantos colores de serie hay (--series-1 … --series-6)
const TEXT_KEYS: SortKey[] = ['name', 'group', 'currency']
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/

// Un TER vacío es «sin TER» (undefined); si no es un número, NaN
function parseTer(text: string): number | undefined {
  const t = text.trim().replace(',', '.')
  if (!t) return undefined
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN
}

const terText = (ter: number | null) => (ter == null ? '' : String(ter).replace('.', ','))
const fmtTer = (ter: number) => `${ter.toFixed(2).replace('.', ',')} %`

type ErrorField = 'query' | 'group' | 'ter' | 'editGroup' | 'editTer'

function headlineLines(funds: Fund[]): [string, string] {
  if (funds.length === 0) return ['Aún no has añadido fondos.', 'Busca uno por ISIN o ticker.']
  const first = funds.length === 1 ? 'Un fondo en tu lista;' : `${countWord(funds.length, 'm', true)} fondos en tu lista;`
  let best: Fund | null = null
  for (const f of funds) if (f.return_1y != null && (!best || f.return_1y > best.return_1y!)) best = f
  if (!best) return [first, 'aún sin rentabilidad a un año.']
  return [first, `el mejor a un año, ${best.name}, ${fmtPct(best.return_1y)}.`]
}

function figuresFor(funds: Fund[]): Figure[] {
  const best = extremeRow(funds, 'return_1y', 'max')
  const ter = extremeRow(funds, 'ter', 'min')
  const vol = extremeRow(funds, 'volatility_3y', 'min')
  return [
    best ? { label: 'Mejor a 1 año', who: best.name, value: fmtPct(best.return_1y), tone: tone(best.return_1y) } : { label: 'Mejor a 1 año', value: EMDASH },
    ter ? { label: 'Menor TER', who: ter.name, value: fmtTer(ter.ter!) } : { label: 'Menor TER', value: EMDASH },
    vol ? { label: 'Menor volatilidad a 3 años', who: vol.name, value: fmtPct(vol.volatility_3y, false) } : { label: 'Menor volatilidad a 3 años', value: EMDASH },
  ]
}

function byGroupName(a: Fund, b: Fund) {
  return a.group.localeCompare(b.group) || a.name.localeCompare(b.name)
}

export default function Funds({ onOpenCompany, onCompare, active = true }: { onOpenCompany?: (symbol: string, opener?: HTMLElement | null) => void; onCompare?: (items: string[]) => void; active?: boolean }) {
  const [funds, setFunds] = useState<Fund[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorField, setErrorField] = useState<ErrorField | null>(null)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null)
  const [selected, setSelected] = useState<number[]>([])

  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [terInput, setTerInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [chosen, setChosen] = useState('')

  const [editId, setEditId] = useState<number | null>(null)
  const [editGroup, setEditGroup] = useState('')
  const [editTer, setEditTer] = useState('')
  const [editTerStart, setEditTerStart] = useState('')

  const show = useCallback((list: Fund[]) => {
    setFunds(list)
    setLoadError(null)
  }, [])

  const load = useCallback(async () => {
    try {
      const list = await fetchFunds()
      show(list)
      return list
    } catch (e) {
      setLoadError((e as Error).message)
      return null
    }
  }, [show])

  // Lo mismo que load(), pero con then: el compilador de React no deja llamar desde un efecto a una función async que cambia estado
  useEffect(() => {
    fetchFunds().then(show, (e) => setLoadError((e as Error).message))
  }, [show])

  // Al volver a la pestaña se piden los fondos otra vez y se sueltan las marcas de los que ya no están
  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current) {
      load().then((list) => {
        if (list) setSelected((s) => s.filter((id) => list.some((f) => f.id === id)))
      })
    }
    wasActive.current = active
  }, [active, load])

  const groups = useMemo(() => [...new Set((funds ?? []).map((f) => f.group))].sort((a, b) => a.localeCompare(b)), [funds])

  const visible = useMemo(() => {
    if (!funds) return []
    if (!sort) return funds
    return sortRows(funds, sort.key, sort.desc)
  }, [funds, sort])

  function fail(message: string, field: ErrorField | null) {
    setError(message)
    setErrorField(field)
  }

  const invalid = (f: ErrorField) => (error && errorField === f ? { 'aria-invalid': true as const, 'aria-describedby': 'funds-error' } : {})

  function toggleSort(key: SortKey) {
    setSort((s) => (s?.key === key ? { key, desc: !s.desc } : { key, desc: !TEXT_KEYS.includes(key) }))
  }

  function toggleSelected(id: number) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_COMPARED ? s : [...s, id]))
  }

  function resetForm() {
    setQuery('')
    setGroup('')
    setTerInput('')
    setCandidates(null)
    setChosen('')
  }

  async function add(candidate: Candidate) {
    const ter = parseTer(terInput)
    const compact = query.replace(/\s/g, '').toUpperCase()
    setBusy(true)
    setError(null)
    try {
      const fund = await createFund({
        symbol: candidate.symbol,
        ...(ISIN.test(compact) ? { isin: compact } : {}),
        group: group.trim(),
        ...(ter === undefined ? {} : { ter }),
      })
      setFunds((prev) => [...(prev ?? []), fund].sort(byGroupName))
      resetForm()
    } catch (e) {
      fail((e as Error).message, null)
    } finally {
      setBusy(false)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const q = query.trim()
    if (!q) return
    if (!group.trim()) return fail('Indica el grupo del fondo.', 'group')
    if (Number.isNaN(parseTer(terInput))) return fail('El TER debe ser un número, por ejemplo 0,15.', 'ter')
    setBusy(true)
    setError(null)
    try {
      const found = await searchFunds(q)
      if (found.length === 1) {
        await add(found[0])
        return
      }
      setCandidates(found)
      setChosen((found.find((c) => c.currency === 'EUR') ?? found[0]).symbol)
    } catch (err) {
      fail((err as Error).message, 'query')
    } finally {
      setBusy(false)
    }
  }

  function startEdit(f: Fund) {
    setEditId(f.id)
    setEditGroup(f.group)
    // solo un TER manual se vuelca al campo: el de Yahoo no es un dato del usuario
    const text = f.ter_source === 'manual' ? terText(f.ter) : ''
    setEditTer(text)
    setEditTerStart(text)
    setError(null)
  }

  async function saveEdit(f: Fund) {
    const ter = parseTer(editTer)
    if (!editGroup.trim()) return fail('Indica el grupo del fondo.', 'editGroup')
    if (Number.isNaN(ter)) return fail('El TER debe ser un número, por ejemplo 0,15.', 'editTer')
    setError(null)
    try {
      const changed = editTer.trim() !== editTerStart.trim()
      const updated = await updateFund(f.id, { group: editGroup.trim(), ...(changed ? { ter: ter ?? null } : {}) })
      setFunds((prev) => (prev ?? []).map((x) => (x.id === f.id ? updated : x)).sort(byGroupName))
      setEditId(null)
    } catch (err) {
      fail((err as Error).message, null)
    }
  }

  async function remove(f: Fund) {
    if (!window.confirm(`¿Quitar ${f.name} de la lista?`)) return
    setError(null)
    try {
      await deleteFund(f.id)
      setFunds((prev) => (prev ?? []).filter((x) => x.id !== f.id))
      setSelected((s) => s.filter((x) => x !== f.id))
    } catch (err) {
      fail((err as Error).message, null)
    }
  }

  // Los marcados, en el orden en que se marcaron, como elementos de Comparar
  const compareItems = selected.flatMap((id) => {
    const f = funds?.find((x) => x.id === id)
    return f ? [`s:${f.symbol}`] : []
  })

  const lines = funds ? headlineLines(funds) : null

  return (
    <section>
      {/* Sin datos y con error, el titular es el nombre de la sección en vez del hueco de carga */}
      <Headline title="Fondos" line1={lines ? lines[0] : loadError ? 'Fondos' : null} line2={lines ? lines[1] : null} />
      {funds && funds.length > 0 && <DayFigures figures={figuresFor(funds)} />}


      {!funds ? (
        loadError ? (
          <p className="banner" role="alert">
            No se han podido cargar los fondos: {loadError}{' '}
            <button className="link" onClick={load}>vuelve a intentarlo</button>.
          </p>
        ) : (
          <p className="pf-empty">Cargando los fondos…</p>
        )
      ) : funds.length === 0 ? (
        <p className="pf-empty">Aún no hay fondos. Añade uno por su ISIN o ticker.</p>
      ) : (
        <div className="table-wrap enter-item" style={stagger(1)}>
          <table className="funds-table dense">
            <thead>
              <tr>
                <th scope="col">Comparar</th>
                {COLUMNS.map((c) => (
                  <SortHeader key={c.key} col={c} sort={sort} onSort={toggleSort} />
                ))}
                <th><span className="visually-hidden">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((f) => {
                const editing = editId === f.id
                return (
                  <tr key={f.id}>
                    <td>
                      <label className="funds-check">
                        <input
                          type="checkbox"
                          aria-label={`Comparar ${f.name}`}
                          checked={selected.includes(f.id)}
                          disabled={!selected.includes(f.id) && selected.length >= MAX_COMPARED}
                          onChange={() => toggleSelected(f.id)}
                        />
                      </label>
                    </td>
                    <th scope="row" className="name">
                      <button className="sym" title="Ver la ficha" onClick={(e) => onOpenCompany?.(f.symbol, e.currentTarget)}>{f.name}</button>
                    </th>
                    <td className="funds-left">
                      {editing ? (
                        <input className="funds-edit" {...invalid('editGroup')} aria-label={`Grupo de ${f.name}`} value={editGroup} list="funds-groups" onChange={(e) => setEditGroup(e.target.value)} />
                      ) : f.group}
                    </td>
                    <td className="funds-left">{f.currency}</td>
                    <td className="num">
                      {editing ? (
                        <input className="funds-edit funds-edit-ter" {...invalid('editTer')} aria-label={`TER de ${f.name}`} value={editTer} placeholder={f.ter_source === 'yahoo' ? `${terText(f.ter)} (Yahoo)` : undefined} inputMode="decimal" onChange={(e) => setEditTer(e.target.value)} />
                      ) : f.ter == null ? EMDASH : (
                        <>
                          {fmtTer(f.ter)}
                          {f.ter_source === 'yahoo' && <span className="pf-sub"> (Yahoo)</span>}
                        </>
                      )}
                    </td>
                    <td className={`num ${tone(f.return_1y)}`.trim()}>{fmtPctD(f.return_1y)}</td>
                    <td className={`num ${tone(f.return_3y)}`.trim()}>{fmtPctD(f.return_3y)}</td>
                    <td className={`num ${tone(f.return_5y)}`.trim()}>{fmtPctD(f.return_5y)}</td>
                    <td className="num">{fmtPctPlainD(f.volatility_3y)}</td>
                    <td className={`num ${tone(f.max_drawdown_5y)}`.trim()}>{fmtPctD(f.max_drawdown_5y)}</td>
                    <td className="funds-actions">
                      {editing ? (
                        <>
                          <button className="pf-btn pf-primary" onClick={() => saveEdit(f)}>Guardar</button>
                          <button className="pf-btn" onClick={() => setEditId(null)}>Cancelar</button>
                        </>
                      ) : (
                        <>
                          <button className="link" aria-label={`Editar ${f.name}`} onClick={() => startEdit(f)}>Editar</button>
                          <button className="remove" aria-label={`Quitar ${f.name}`} title="Quitar de la lista" onClick={() => remove(f)}>×</button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {error && <p className="banner" id="funds-error" role="alert">{error}</p>}

      <form className="pf-form funds-form enter-item" style={stagger(2)} onSubmit={onSubmit} aria-labelledby="funds-add-title">
        <h3 id="funds-add-title" className="funds-add-title">Añadir fondo</h3>
        <label>
          ISIN o ticker
          <input value={query} onChange={(e) => setQuery(e.target.value)} {...invalid('query')} autoComplete="off" spellCheck={false} placeholder="IE0007471471 o QDVE.DE" disabled={candidates !== null} />
        </label>
        <label>
          Grupo
          <input value={group} onChange={(e) => setGroup(e.target.value)} {...invalid('group')} list="funds-groups" autoComplete="off" placeholder="Renta fija" disabled={candidates !== null} />
        </label>
        <datalist id="funds-groups">
          {groups.map((g) => <option key={g} value={g} />)}
        </datalist>
        <label>
          TER (%)
          <input value={terInput} onChange={(e) => setTerInput(e.target.value)} {...invalid('ter')} inputMode="decimal" autoComplete="off" placeholder="0,15" disabled={candidates !== null} />
        </label>
        {candidates === null && (
          <button type="submit" className="pf-btn pf-primary" disabled={busy || !query.trim()}>
            {busy ? 'Buscando…' : 'Buscar y añadir'}
          </button>
        )}
        {candidates !== null && (
          <fieldset className="funds-candidates">
            <legend>Elige el valor que quieres añadir</legend>
            {candidates.map((c) => (
              <label key={c.symbol} className="funds-candidate">
                <input type="radio" name="candidate" checked={chosen === c.symbol} onChange={() => setChosen(c.symbol)} />
                {c.name} · {c.exchange} · {c.currency}
              </label>
            ))}
            <div className="pf-actions">
              <button type="button" className="pf-btn pf-primary" disabled={busy} onClick={() => add(candidates.find((c) => c.symbol === chosen)!)}>Añadir</button>
              <button type="button" className="pf-btn" onClick={() => setCandidates(null)}>Cancelar</button>
            </div>
          </fieldset>
        )}
      </form>

      {funds && funds.length > 0 && (
        <div className="funds-compare-bar">
          <button
            type="button"
            className="pf-btn pf-primary"
            disabled={selected.length === 0}
            onClick={() => onCompare?.(compareItems)}
          >
            {selected.length === 0 ? 'Comparar' : `Comparar (${selected.length})`}
          </button>
          {selected.length >= MAX_COMPARED && <p className="sub">Puedes comparar hasta {MAX_COMPARED} fondos.</p>}
        </div>
      )}
    </section>
  )
}
