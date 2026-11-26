import { Fragment, useEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react'
import { fetchMetrics, fetchPortfolio } from './api'
import { familyOf, labeled, UNIVERSE_NAME, useEvidence, type Evidence, type UniverseKey } from './evidenceApi'
import { fetchGroups, type Groups } from './backtestApi'
import { defaults, draftGroups, GROUPS, kindOf, KINDS, newRow, parseHorizons, parseNum, PATTERNS, phraseParts, UNIVERSES, type Draft, type Field, type Row } from './BacktestBuilder.helpers'
import { dayUtc, fmtPctPlainD } from './format'
import { stagger } from './motion'
import { SymbolSearch, type SymbolSearchHandle } from './SymbolSearch'

// ---- Interfaz ----

function settingsPhrase(d: Draft) {
  const period = d.start && d.end ? `${dayUtc(d.start)} – ${dayUtc(d.end)}` : d.start ? `desde ${dayUtc(d.start)}` : d.end ? `hasta ${dayUtc(d.end)}` : '10 años'
  const h = parseHorizons(d.horizons)
  const hz = !h ? 'plazos sin definir' : h.length === 1 ? `${h[0]} ${h[0] === 1 ? 'sesión' : 'sesiones'}` : `${h[0]}–${h[h.length - 1]} sesiones`
  const cost = Number.isFinite(parseNum(d.cost)) ? fmtPctPlainD(parseNum(d.cost) / 100) : 'comisión sin definir'
  const cd = parseNum(d.cooldown)
  const wait = cd === 0 ? 'sin días de espera' : `${d.cooldown} ${cd === 1 ? 'día' : 'días'} de espera`
  const ho = parseNum(d.holdout)
  const reserve = Number.isInteger(ho) && ho > 0 ? [`reserva ${ho} ${ho === 1 ? 'año' : 'años'}`] : []
  return [period, hz, cost, wait, ...reserve].join(' · ')
}

// Clave de evidencia de una fila de condición; null si la condición no se mide
function evidenceKey(type: string, params: Record<string, string>): string | null {
  if (type === 'touch_support') return 'zone:touch_support'
  if (type === 'break_resistance') return 'zone:break_resistance'
  if (type === 'pattern_confirmed') return `pattern:${familyOf(params.pattern ?? PATTERNS[0][0])}`
  return null
}

// «Sin evidencia en…» si la condición lleva rótulo en todos los universos del fichero
function evidenceLine(evidence: Evidence | null, key: string | null): string | null {
  if (!evidence || !key) return null
  const present = (Object.keys(evidence.universes) as UniverseKey[]).filter((u) => evidence.universes[u])
  if (present.length === 0 || !present.every((u) => labeled(evidence.universes[u]?.conditions[key]))) return null
  return `Sin evidencia en ${present.map((u) => `el ${UNIVERSE_NAME[u]}`).join(' y ')}: lo que sigue no ha superado la medición contra el azar a 20 sesiones.`
}

function ParamInput({ f, value, onChange }: { f: Field; value: string; onChange: (v: string) => void }) {
  return (
    <>
      {f.before && <span className="bt-word">{f.before}</span>}
      {f.options ? (
        <select aria-label={f.label} value={value} onChange={(e) => onChange(e.target.value)}>
          {f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      ) : (
        <input className="bt-num" aria-label={f.label} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
      {f.after && <span className="bt-word">{f.after}</span>}
    </>
  )
}

const POLL_MS = 3000
const plural = (n: number) => `${n} ${n === 1 ? 'acción' : 'acciones'}`
const toggle = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key])

interface Props {
  draft: Draft
  setDraft: Dispatch<SetStateAction<Draft>>
  children?: ReactNode // la fila de acciones (Probar, guardar…)
}

export default function BacktestBuilder({ draft, setDraft, children }: Props) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [loaded, setLoaded] = useState<Groups | 'error' | null>(null)
  const evidence = useEvidence()
  const searchRef = useRef<SymbolSearchHandle>(null)

  // Sectores e industrias de los índices elegidos; mientras Yahoo los lee, se vuelve a pedir cada pocos segundos
  const universesKey = draft.universes.join(',')
  useEffect(() => {
    if (!universesKey) return
    const ctl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      fetchGroups(universesKey.split(','))
        .then((g) => {
          if (ctl.signal.aborted) return
          setLoaded(g)
          if (g.pending) timer = setTimeout(load, POLL_MS)
        })
        .catch(() => { if (!ctl.signal.aborted) setLoaded('error') })
    load()
    return () => {
      ctl.abort()
      clearTimeout(timer)
    }
  }, [universesKey])
  const groups = universesKey && loaded !== 'error' ? loaded : null

  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }))
  const addSymbols = (list: string[]) =>
    setDraft((d) => ({ ...d, symbols: [...new Set([...d.symbols, ...list.map((s) => s.trim().toUpperCase()).filter(Boolean)])] }))

  function onAdd(e: FormEvent) {
    e.preventDefault()
    searchRef.current?.submit()
  }

  async function fromSource(load: () => Promise<string[]>) {
    setBusy(true)
    setError(null)
    try {
      addSymbols(await load())
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const setRows = (gi: number, fn: (rows: Row[]) => Row[]) =>
    setDraft((d) => ({ ...d, groups: d.groups.map((g, i) => (i === gi ? fn(g) : g)).filter((g) => g.length > 0) }))
  const setRow = (gi: number, ri: number, fn: (r: Row) => Row) => setRows(gi, (rows) => rows.map((r, i) => (i === ri ? fn(r) : r)))

  // Filtro «Solo…»: nombres de lo marcado y cuántas acciones de la prueba quedan (solo se sabe con los grupos leídos)
  const filterKeys = [...draft.sectors.map((key) => ({ key, kind: 'sector' as const })), ...draft.industries.map((key) => ({ key, kind: 'industry' as const }))]
  const nameOf = (kind: 'sector' | 'industry', key: string) =>
    (kind === 'sector' ? groups?.sectors : groups?.sectors.flatMap((s) => s.industries))?.find((o) => o.key === key)?.name ?? key
  const filterNames = filterKeys.map((f) => nameOf(f.kind, f.key)).join(', ')
  let kept: number | null = null
  if (groups && filterKeys.length > 0) {
    const members = new Set([...draft.symbols, ...groups.unclassified, ...groups.sectors.flatMap((s) => s.symbols)])
    const chosen = new Set([
      ...groups.sectors.filter((s) => draft.sectors.includes(s.key)).flatMap((s) => s.symbols),
      ...groups.sectors.flatMap((s) => s.industries).filter((i) => draft.industries.includes(i.key)).flatMap((i) => i.symbols),
    ])
    kept = [...chosen].filter((sym) => members.has(sym)).length
  }
  const sentence = phraseParts(draftGroups(draft).groups, filterKeys.length === 0 ? '' : kept == null ? `, solo en las acciones de ${filterNames}` : `, sobre ${plural(kept)} de ${filterNames}`)
  const count = filterKeys.length > 0
    ? kept == null ? `Solo ${filterNames}` : `${plural(kept)} de ${filterNames}`
    : [
        draft.symbols.length > 0 ? plural(draft.symbols.length) : '',
        ...draft.universes.map((u) => UNIVERSES.find(([k]) => k === u)?.[1] ?? u),
      ].filter(Boolean).join(' + ')

  return (
    <section className="panel bt-card enter-item" style={stagger(1)} aria-label="Montaje de la prueba">
      <div className="bt-block">
        <div className="bt-head">
          <h3>Acciones</h3>
          <span className="sub">{count || 'Ninguna acción elegida'}</span>
        </div>
        <ul className="bt-chips" aria-label="Acciones elegidas">
          {draft.symbols.map((s) => (
            <li key={s} className="bt-chip">
              {s}
              <button type="button" className="bt-hit" aria-label={`Quitar ${s}`} onClick={() => patch({ symbols: draft.symbols.filter((x) => x !== s) })}>×</button>
            </li>
          ))}
          {draft.universes.map((u) => {
            const name = UNIVERSES.find(([k]) => k === u)?.[1] ?? u
            return (
              <li key={u} className="bt-chip bt-chip-index">
                {name}
                <button type="button" className="bt-hit" aria-label={`Quitar ${name}`} onClick={() => patch({ universes: draft.universes.filter((x) => x !== u) })}>×</button>
              </li>
            )
          })}
          {filterKeys.map((f) => {
            const name = nameOf(f.kind, f.key)
            return (
              <li key={`${f.kind}-${f.key}`} className="bt-chip bt-chip-filter">
                {name}
                <button
                  type="button"
                  className="bt-hit"
                  aria-label={`Quitar ${name}`}
                  onClick={() => patch(f.kind === 'sector' ? { sectors: draft.sectors.filter((k) => k !== f.key) } : { industries: draft.industries.filter((k) => k !== f.key) })}
                >
                  ×
                </button>
              </li>
            )
          })}
        </ul>
        <div className="bt-add">
          <form className="bt-symbol-form" onSubmit={onAdd}>
            <SymbolSearch
              ref={searchRef}
              id="bt-symbol"
              label="Añadir símbolo"
              labelHidden
              placeholder="Símbolo, p. ej. AAPL"
              value={text}
              onChange={setText}
              allowList
              onPick={(symbol) => {
                addSymbols(symbol.split(/[\s,;]+/))
                setText('')
              }}
            />
            <button type="submit" className="pf-btn" disabled={!text.trim()}>Añadir</button>
          </form>
          <div className="bt-sources">
            <button type="button" className="pf-btn" disabled={busy} onClick={() => fromSource(async () => (await fetchMetrics()).map((r) => r.symbol))}>Mi lista</button>
            <button
              type="button"
              className="pf-btn"
              disabled={busy}
              onClick={() => fromSource(async () => (await fetchPortfolio()).positions.filter((p) => p.source === 'YAHOO' && p.symbol).map((p) => p.symbol))}
            >
              Mi cartera
            </button>
            {UNIVERSES.map(([key, name]) => (
              <button key={key} type="button" className="pf-btn" onClick={() => setDraft((d) => (d.universes.includes(key) ? d : { ...d, universes: [...d.universes, key] }))}>{name}</button>
            ))}
            {draft.universes.length > 0 && (
              <button type="button" className="pf-btn" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>Solo…</button>
            )}
          </div>
        </div>
        {draft.universes.length > 0 && groups?.pending && <p className="sub bt-reading" role="status">Leyendo sectores de Yahoo…</p>}
        {draft.universes.length > 0 && filterOpen && (
          <div className="bt-filter" role="group" aria-label="Solo estos sectores e industrias">
            {loaded === 'error' ? (
              <p className="sub">No se pudieron leer los sectores.</p>
            ) : !groups ? (
              <p className="sub">Leyendo sectores…</p>
            ) : (
              <>
                <p className="sub bt-filter-note">Solo se prueban las acciones de lo marcado, índices y sueltas. Las que no tienen clasificación quedan fuera mientras haya filtro.</p>
                <ul className="bt-filter-list">
                  {groups.sectors.map((sec) => (
                    <li key={sec.key}>
                      <label className="bt-opt bt-opt-sector">
                        <input type="checkbox" checked={draft.sectors.includes(sec.key)} onChange={() => patch({ sectors: toggle(draft.sectors, sec.key) })} />
                        {`${sec.name} · ${sec.count}`}
                      </label>
                      <ul className="bt-filter-sub">
                        {sec.industries.map((ind) => (
                          <li key={ind.key}>
                            <label className="bt-opt">
                              <input type="checkbox" checked={draft.industries.includes(ind.key)} onChange={() => patch({ industries: toggle(draft.industries, ind.key) })} />
                              {`${ind.name} · ${ind.count}`}
                            </label>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {error && <p className="banner" role="alert">{error}</p>}
      </div>

      <div className="bt-block">
        <div className="bt-head">
          <h3>Condiciones</h3>
          <span className="sub">Se compra, de forma ficticia, al cierre de cada día en que se cumplan.</span>
        </div>
        <div className="bt-groups">
          {draft.groups.map((rows, gi) => (
            <Fragment key={rows[0].id}>
              {gi > 0 && <div className="bt-or"><span>o</span></div>}
              <div className="bt-group" role="group" aria-label={`Grupo ${gi + 1}`}>
                {rows.map((r, ri) => {
                  const kind = kindOf(r.type)
                  return (
                    <Fragment key={r.id}>
                      {ri > 0 && <div className="bt-and"><span>y</span></div>}
                      <div className="bt-row">
                        <div className="bt-cond">
                          <select
                            aria-label="Condición"
                            value={r.type}
                            onChange={(e) => {
                              const next = kindOf(e.target.value)
                              setRow(gi, ri, (x) => ({ ...x, type: e.target.value, params: next ? defaults(next) : {} }))
                            }}
                          >
                            <option value="">Elige una condición</option>
                            {GROUPS.map((g) => (
                              <optgroup key={g} label={g}>
                                {KINDS.filter((k) => k.group === g).map((k) => <option key={k.type} value={k.type}>{k.name}</option>)}
                              </optgroup>
                            ))}
                          </select>
                          {kind?.fields.map((f) => (
                            <ParamInput key={f.key} f={f} value={r.params[f.key] ?? f.def} onChange={(v) => setRow(gi, ri, (x) => ({ ...x, params: { ...x.params, [f.key]: v } }))} />
                          ))}
                        </div>
                        <button
                          type="button"
                          className="remove bt-remove bt-hit"
                          aria-label="Quitar condición"
                          onClick={() => (draft.groups.length === 1 && rows.length === 1 ? setRow(gi, ri, () => newRow()) : setRows(gi, (rs) => rs.filter((_, i) => i !== ri)))}
                        >
                          ×
                        </button>
                      </div>
                      {(() => {
                        const line = evidenceLine(evidence, evidenceKey(r.type, r.params))
                        return line ? <p className="sub bt-sub">{line}</p> : null
                      })()}
                    </Fragment>
                  )
                })}
                {rows.length < 5 && (
                  <button type="button" className="link bt-plus" onClick={() => setRows(gi, (rs) => [...rs, newRow()])}>+ Añadir condición (y)</button>
                )}
              </div>
            </Fragment>
          ))}
        </div>
        {draft.groups.length < 5 && (
          <button type="button" className="link bt-plus bt-plus-or" onClick={() => setDraft((d) => ({ ...d, groups: [...d.groups, [newRow()]] }))}>+ Añadir alternativa (o)</button>
        )}
        <p className="bt-sentence" data-testid="bt-condition-phrase">
          {sentence.length > 0
            ? sentence.map((p, i) => (p.bold ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>))
            : 'Elige una condición y aquí se leerá la compra ficticia completa.'}
        </p>
      </div>

      <div className="bt-block bt-settings">
        <p className="bt-phrase">
          {settingsPhrase(draft)}
          <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Cerrar' : 'Cambiar'}</button>
        </p>
        {open && (
          <div className="bt-fields">
            <label>Desde<input type="date" value={draft.start} onChange={(e) => patch({ start: e.target.value })} /></label>
            <label>Hasta<input type="date" value={draft.end} onChange={(e) => patch({ end: e.target.value })} /></label>
            <label>Reservar los últimos años<input inputMode="numeric" value={draft.holdout} onChange={(e) => patch({ holdout: e.target.value })} /></label>
            <label>Plazos (sesiones)<input inputMode="numeric" value={draft.horizons} onChange={(e) => patch({ horizons: e.target.value })} /></label>
            <label>Comisión (%)<input inputMode="decimal" value={draft.cost} onChange={(e) => patch({ cost: e.target.value })} /></label>
            <label>Días de espera<input inputMode="numeric" value={draft.cooldown} onChange={(e) => patch({ cooldown: e.target.value })} /></label>
          </div>
        )}
      </div>
      {children}
    </section>
  )
}
