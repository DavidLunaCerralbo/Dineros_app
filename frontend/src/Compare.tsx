import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import './styles/compare.css'
import { fetchGroups, type Groups } from './backtestApi'
import CompareGroup from './CompareGroup'
import CompareGroupPicker from './CompareGroupPicker'
import ComparePeers from './ComparePeers'
import { findOption, groupOptions, type GroupOption } from './compareGroups'
import {
  fetchComparison, isGroupId, isLoading, loadingText, MAX_ITEMS, POLL_MS, universeOfSymbol, universesOf,
  type CompareItem, type CompareKind, type CompareRange, type CompareUniverse, type Comparison, type Loading,
} from './compareApi'
import { dayUtc, EMDASH, fmtPctD, fmtPctPlainD, tone } from './format'
import { fetchFunds } from './fundsApi'
import Headline from './Headline'
import LineChart from './LineChart'
import { stagger, useReducedMotion } from './motion'
import SegPill from './SegPill'
import { staleNote } from './staleNote'
import StatusNotice from './StatusNotice'
import type { SymbolHit } from './symbolsApi'
import { SymbolSearch } from './SymbolSearch'

export interface CompareProps {
  initialItems?: { items: string[]; nonce: number; universe?: CompareUniverse }
  onOpenCompany: (symbol: string, opener?: HTMLElement | null) => void
  onTest: (seed: { universes: string[]; sectors?: string[]; industries?: string[] }) => void
  active: boolean
}

const STORE_KEY = 'comparar'
const RANGES: { id: CompareRange; label: string }[] = [
  { id: '1a', label: '1A' },
  { id: '3a', label: '3A' },
  { id: '5a', label: '5A' },
  { id: '10a', label: '10A' },
  { id: 'max', label: 'Máx.' },
]
const UNIVERSES: { id: CompareUniverse; label: string }[] = [
  { id: 'ibex35', label: 'IBEX 35' },
  { id: 'sp500', label: 'S&P 500' },
  { id: 'both', label: 'Los dos' },
]
const PERIOD_PREFIX: Record<CompareRange, string> = {
  '1a': 'En 1 año', '3a': 'En 3 años', '5a': 'En 5 años', '10a': 'En 10 años', max: 'En todo el histórico',
}
const KIND_TEXT: Record<CompareKind, string> = {
  EQUITY: 'acción', ETF: 'ETF', FUND: 'fondo', INDEX: 'índice', OTHER: 'valor', SECTOR: 'sector', INDUSTRY: 'industria',
}
// Índices de referencia que se pueden añadir por su nombre
const INDEXES: { id: string; name: string }[] = [
  { id: 's:^IBEX', name: 'IBEX 35' },
  { id: 's:^GSPC', name: 'S&P 500' },
  { id: 's:^NDX', name: 'Nasdaq 100' },
  { id: 's:^STOXX50E', name: 'Euro Stoxx 50' },
  { id: 's:^STOXX', name: 'Stoxx Europe 600' },
]
// Puntos de partida de Comparar vacío
const exampleName = (id: string) => INDEXES.find((i) => i.id === id)?.name ?? plain(id)
const COMPARE_EXAMPLES: { label: string; what: string; items: string[] }[] = [
  { label: 'IBEX 35 frente al S&P 500', what: 'Dibuja los dos índices en base 100 desde la misma fecha, para ver cuál ha subido más.', items: ['s:^IBEX', 's:^GSPC'] },
  { label: 'Los cinco índices', what: 'Los cinco índices en una sola gráfica, todos en base 100 desde la misma fecha.', items: INDEXES.map((i) => i.id) },
  { label: 'Santander, BBVA y CaixaBank', what: 'Los tres bancos del IBEX 35 en base 100 desde la misma fecha.', items: ['s:SAN.MC', 's:BBVA.MC', 's:CABK.MC'] },
]
const UNIVERSE_TEXT = Object.fromEntries(UNIVERSES.map((u) => [u.id, u.label])) as Record<CompareUniverse, string>
UNIVERSE_TEXT.both = 'los dos índices'
const DASHED = '6 4' // los grupos van a trazos: son una media, no un valor
const MAX_MATCHES = 8

const fmt1 = (v: number) => v.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const fmtTer = (v: number) => `${v.toFixed(2).replace('.', ',')} %`
const plain = (id: string) => id.slice(id.indexOf(':') + 1)
// Para buscar: sin acentos ni mayúsculas
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

interface Saved { items: string[]; universe: CompareUniverse; range: CompareRange; bands: boolean }
const validId = (v: unknown): v is string => typeof v === 'string' && /^(s|sector|industry):.+/.test(v)

// Lo recordado, si se lee bien; un valor roto o ausente se ignora
function loadSaved(): Saved | null {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<Saved>
    return {
      items: Array.isArray(v.items) ? [...new Set(v.items.filter(validId))].slice(0, MAX_ITEMS) : [],
      universe: UNIVERSES.some((u) => u.id === v.universe) ? v.universe! : 'sp500',
      range: RANGES.some((r) => r.id === v.range) ? v.range! : '3a',
      bands: v.bands !== false,
    }
  } catch {
    return null
  }
}

// Elementos y número de color de cada uno: el color es de la posición de alta, y al quitar uno su color
// lo coge el siguiente que entre (el primero libre)
interface Selection { items: string[]; colors: Record<string, number> }
function select(prev: Record<string, number>, items: string[]): Selection {
  const colors: Record<string, number> = {}
  const used = new Set<number>()
  for (const id of items) {
    if (prev[id]) {
      colors[id] = prev[id]
      used.add(prev[id])
    }
  }
  for (const id of items) {
    if (colors[id]) continue
    let n = 1
    while (used.has(n)) n++
    colors[id] = n
    used.add(n)
  }
  return { items, colors }
}

interface Meta { name: string; kind?: CompareKind; count?: number }
interface Match { id: string; name: string; nameEn?: string; kind: CompareKind; count?: number }

// Titular: una acción con su industria dice dónde queda; si no, lo que más y lo que menos rindió
function headlineOf(c: Comparison, range: CompareRange): [string, string | null] {
  const prefix = PERIOD_PREFIX[range]
  const total = (it: CompareItem) => it.figures.total_return
  const ranked = c.items.find((it) => it.rank && total(it) != null && (c.items.length === 1 || c.items.some((o) => o.kind === 'INDUSTRY' && o.name === it.rank!.industry)))
  if (ranked) {
    return [`${prefix}, ${ranked.name} rindió ${fmtPctD(total(ranked))}, mejor que ${ranked.rank!.better_than} de las ${ranked.rank!.of} empresas de su industria`, null]
  }
  const withTotal = c.items.filter((it) => total(it) != null)
  if (withTotal.length === 0) return [`${prefix}: no hay cifras para estos elementos`, null]
  const sorted = [...withTotal].sort((a, b) => total(b)! - total(a)!)
  const best = sorted[0]
  const worst = sorted[sorted.length - 1]
  if (best === worst) return [`${prefix}, ${best.name} rindió ${fmtPctD(total(best))}`, null]
  return [
    `${prefix}, ${best.name} fue lo que más rindió: ${fmtPctD(total(best))}`,
    `${worst.name}, lo que menos: ${fmtPctD(total(worst))}`,
  ]
}

export default function Compare({ initialItems, onOpenCompany, onTest, active }: CompareProps) {
  const [saved] = useState(loadSaved)
  const [sel, setSel] = useState<Selection>(() => select({}, initialItems?.items.slice(0, MAX_ITEMS) ?? saved?.items ?? []))
  const [universe, setUniverse] = useState<CompareUniverse>(initialItems?.universe ?? saved?.universe ?? 'sp500')
  const [range, setRange] = useState<CompareRange>(saved?.range ?? '3a')
  const [bands, setBands] = useState(saved?.bands ?? true)
  // Mientras nadie toque el universo, la primera acción añadida lo decide (.MC → IBEX 35)
  const [universeChosen, setUniverseChosen] = useState((saved?.items.length ?? 0) > 0 || initialItems != null)
  const [seenNonce, setSeenNonce] = useState(initialItems?.nonce)
  const [meta, setMeta] = useState<Record<string, Meta>>({})
  const [text, setText] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [openGroup, setOpenGroup] = useState<{ id: string; name: string } | null>(null)
  // Cada apertura del panel de empresas (aunque sea la del grupo ya abierto) lo lleva a la vista
  const [peersTick, setPeersTick] = useState(0)
  const peersRef = useRef<HTMLElement>(null)
  const reduced = useReducedMotion()
  const [data, setData] = useState<{ key: string; range: CompareRange; comparison: Comparison } | null>(null)
  const [progress, setProgress] = useState<Loading['loading'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Los grupos van con el universo del que son: con otro distinto no valen para los recuentos
  const [groupsOf, setGroupsOf] = useState<{ universe: CompareUniverse; groups: Groups } | null>(null)
  const groups = groupsOf?.groups ?? null
  const [fundList, setFundList] = useState<{ symbol: string; name: string }[]>([])

  const { items, colors } = sel
  const full = items.length >= MAX_ITEMS
  const key = `${items.join(',')}|${universe}|${range}`

  // Un envío nuevo desde otra pantalla (Fondos) sustituye lo que hubiera
  if (initialItems && initialItems.nonce !== seenNonce) {
    setSeenNonce(initialItems.nonce)
    setSel(select({}, initialItems.items.slice(0, MAX_ITEMS)))
    setOpenGroup(null)
    setNotice(null)
    setUniverseChosen(true)
    if (initialItems.universe) setUniverse(initialItems.universe)
  }

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ items, universe, range, bands }))
    } catch {
      // sin almacenamiento, la comparación sigue funcionando
    }
  }, [items, universe, range, bands])

  // Sectores e industrias del universo elegido, para buscarlos; mientras Yahoo los lee, se repite
  useEffect(() => {
    if (!active) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      fetchGroups(universesOf(universe))
        .then((g) => {
          if (cancelled) return
          setGroupsOf({ universe, groups: g })
          if (g.pending) timer = setTimeout(load, 5 * POLL_MS)
        })
        .catch(() => {})
    void load()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [active, universe])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    fetchFunds()
      .then((list) => !cancelled && setFundList(list.map((f) => ({ symbol: f.symbol, name: f.name }))))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [active])

  // La comparación: si el servidor aún descarga precios (202), se vuelve a pedir cada 2 s
  useEffect(() => {
    if (!active) return
    // Sin elementos no hay nada que pedir ni error que enseñar
    setError(null)
    setProgress(null)
    if (items.length === 0) return
    const ctrl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () =>
      fetchComparison(items, universe, range, ctrl.signal)
        .then((r) => {
          if (ctrl.signal.aborted) return
          if (isLoading(r)) {
            setProgress(r.loading)
            timer = setTimeout(run, POLL_MS)
            return
          }
          setProgress(null)
          if (r.missing.length > 0) {
            // Lo que no existe se quita con un aviso; al cambiar los elementos se vuelve a pedir
            const names = r.missing.map((id) => meta[id]?.name ?? plain(id)).join(', ')
            setNotice(`Se quitó ${names}: no hay datos para compararlo.`)
            setSel((s) => select(s.colors, s.items.filter((id) => !r.missing.includes(id))))
            return
          }
          const off = r.unavailable ?? []
          if (off.length > 0) {
            // Sin datos aquí o ahora: se queda en la selección (atenuado), sin línea; volver al universo anterior lo recupera
            const names = off.map((id) => meta[id]?.name ?? plain(id)).join(', ')
            setNotice(`${names}: sin datos en ${UNIVERSE_TEXT[universe]}; sigue en la selección y vuelve si cambias de índice.`)
          }
          setData({ key, range, comparison: r })
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return
          setProgress(null)
          setError(e instanceof Error ? e.message : 'No se pudo cargar la comparación.')
        })
    void run()
    return () => {
      ctrl.abort()
      clearTimeout(timer)
    }
    // `key` resume items, universo y periodo; `meta` solo da el nombre del aviso
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active])

  // Lo que se enseña es la última comparación recibida (sin error y con elementos); `stale` marca que aún no es la de esta clave
  const shown = useMemo<Comparison | null>(() => {
    if (!data || items.length === 0 || error) return null
    return { ...data.comparison, items: data.comparison.items.filter((it) => items.includes(it.id)) }
  }, [data, items, error])
  const stale = shown != null && data!.key !== key
  const oldPrices = staleNote(shown?.symbols_stale)
  const byId = (id: string) => data?.comparison.items.find((it) => it.id === id)
  const nameOf = (id: string) => byId(id)?.name ?? meta[id]?.name ?? plain(id)
  const kindOf = (id: string): CompareKind | undefined =>
    byId(id)?.kind ?? meta[id]?.kind ?? (id.startsWith('sector:') ? 'SECTOR' : id.startsWith('industry:') ? 'INDUSTRY' : undefined)
  const countOf = (id: string) => {
    const it = byId(id)
    if (it?.members_in != null) return it.members_in === it.members_total ? `${it.members_in}` : `${it.members_in} de ${it.members_total}`
    const count = meta[id]?.count
    return count != null ? `${count}` : null
  }
  const colorVar = (id: string) => `var(--series-${colors[id]})`
  // Sectores e industrias de las acciones de la última respuesta que siguen en la comparación (aunque se esté recalculando)
  const options = useMemo(
    () => groupOptions((data?.comparison.items ?? []).filter((it) => items.includes(it.id)), items, groupsOf?.universe === universe && groups?.sectors ? groups : null),
    [data, items, groups, groupsOf, universe],
  )

  function add(id: string, info: Meta) {
    if (full || items.includes(id)) return
    if (items.length === 0 && !universeChosen && id.startsWith('s:')) setUniverse(universeOfSymbol(id))
    setMeta((m) => ({ ...m, [id]: info }))
    setNotice(null)
    setText('')
    setSel((s) => select(s.colors, [...s.items, id]))
  }

  // Igual que un envío desde otra pantalla: sustituye lo que hubiera y fija el universo por el primer elemento
  function startWith(items: string[]) {
    setSel(select({}, items))
    setUniverse(universeOfSymbol(items[0]))
    setUniverseChosen(true)
    setNotice(null)
  }

  function remove(id: string) {
    setSel((s) => select(s.colors, s.items.filter((x) => x !== id)))
    // Si lo abierto era el grupo quitado se cierra; los demás casos los cubre el cierre del render
    if (openGroup?.id === id) setOpenGroup(null)
  }

  function toggleGroup(option: GroupOption, checked: boolean) {
    if (checked) add(option.id, { name: option.name, kind: option.id.startsWith('sector:') ? 'SECTOR' : 'INDUSTRY', count: option.count ?? undefined })
    else remove(option.id)
  }

  // Flecha abajo desde el campo llega a la primera sugerencia local (si SymbolSearch ya la usó, no se toca)
  function enterMatches(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowDown' || e.defaultPrevented || !(e.target instanceof HTMLInputElement)) return
    const first = e.currentTarget.querySelector<HTMLButtonElement>('.cmp-matches button')
    if (!first) return
    e.preventDefault()
    first.focus()
  }

  // Dentro de la lista, flechas entre sugerencias; arriba desde la primera vuelve al campo
  function moveInMatches(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    e.stopPropagation()
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') buttons[Math.min(at + 1, buttons.length - 1)]?.focus()
    else if (at <= 0) e.currentTarget.parentElement?.querySelector<HTMLInputElement>('input')?.focus()
    else buttons[at - 1].focus()
  }

  function pickSymbol(symbol: string, _how: unknown, hit?: SymbolHit) {
    const kind: CompareKind | undefined = hit ? (hit.type === 'ETF' ? 'ETF' : hit.type === 'MUTUALFUND' ? 'FUND' : 'EQUITY') : undefined
    add(`s:${symbol.toUpperCase()}`, { name: hit?.name ?? symbol.toUpperCase(), kind })
  }

  // Sectores, industrias, fondos e índices que casan con lo escrito (los símbolos los busca SymbolSearch)
  const matches = useMemo<Match[]>(() => {
    const q = fold(text.trim())
    if (q.length < 2) return []
    const all: Match[] = [
      ...INDEXES.map((i) => ({ ...i, kind: 'INDEX' as const })),
      ...fundList.map((f) => ({ id: `s:${f.symbol}`, name: f.name, kind: 'FUND' as const })),
      ...(groups?.sectors ?? []).flatMap((s) => [
        { id: `sector:${s.key}`, name: s.name, nameEn: s.name_en, kind: 'SECTOR' as const, count: s.count },
        ...(s.industries ?? []).map((i) => ({ id: `industry:${i.key}`, name: i.name, nameEn: i.name_en, kind: 'INDUSTRY' as const, count: i.count })),
      ]),
    ]
    return all.filter((m) => !items.includes(m.id) && (fold(m.name).includes(q) || (m.nameEn != null && fold(m.nameEn).includes(q)) || (m.kind !== 'SECTOR' && m.kind !== 'INDUSTRY' && fold(plain(m.id)).includes(q)))).slice(0, MAX_MATCHES)
  }, [text, groups, fundList, items])

  // El panel de empresas sigue abierto mientras su grupo esté en la comparación o lo ofrezca el selector
  const peersOpen = !!openGroup && (items.includes(openGroup.id) || !!findOption(options, openGroup.id))
  // Si su grupo ya no está en la comparación ni en el selector, el panel se cierra y no vuelve solo al reaparecer
  if (openGroup && !peersOpen) setOpenGroup(null)

  function openPeers(id: string, name: string) {
    setOpenGroup({ id, name })
    setPeersTick((n) => n + 1)
  }

  // Al abrirlo: la sección a la vista (sin animar con «reducir movimiento») y el foco en su título
  useEffect(() => {
    const section = peersRef.current
    if (peersTick === 0 || !section) return
    section.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
    section.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true })
    // solo cuando se abre; `reduced` no debe volver a desplazar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peersTick])

  const loadingLabel = progress ? loadingText(progress) : 'Cargando…'
  // El titular sale de la última comparación recibida, sin lo ya quitado: no se recalcula con datos nuevos
  const headline = shown && data && shown.items.length > 0 ? headlineOf(shown, data.range) : null
  const hasGroups = !!shown?.items.some((it) => it.band)
  // Las columnas opcionales solo salen si alguna fila que se pinta tiene el dato
  const rows = shown?.items ?? []
  const hasDispersion = rows.some((it) => isGroupId(it.id) && it.p25_total != null && it.p75_total != null)
  const hasRank = rows.some((it) => it.rank)
  const hasTer = rows.some((it) => it.ter != null)

  return (
    <div className="cmp">
      <Headline
        title="Comparar"
        line1={items.length === 0 ? 'Añade acciones, fondos, índices, sectores o industrias para compararlos.' : headline ? headline[0] : null}
        line2={items.length === 0 ? 'Hasta 6 a la vez, todos en base 100 desde la misma fecha.' : headline ? headline[1] : null}
      />
      {shown && (
        <p className="sub">
          {stale
            ? loadingLabel
            : <>{shown.start ? `Base 100 desde el ${dayUtc(shown.start)} · ` : ''}cada uno en su moneda</>}
        </p>
      )}

      {items.length === 0 && (
        <div className="cmp-examples enter-item" style={stagger(2)} role="group" aria-label="Ejemplos para empezar">
          {COMPARE_EXAMPLES.map((ex, i) => (
            <div key={ex.label} className="cmp-example">
              <button type="button" className="pf-btn" aria-describedby={`cmp-example-${i}`} onClick={() => startWith(ex.items)}>{ex.label}</button>
              <p id={`cmp-example-${i}`} className="cmp-example-what">{ex.what}</p>
              <ul className="cmp-example-chips" aria-label="Qué compara">
                {ex.items.map((id) => <li key={id}>{exampleName(id)}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="cmp-bar enter-item" style={stagger(1)}>
        <div className="cmp-search" onKeyDown={enterMatches}>
          {full ? (
            <>
              <input type="text" className="cmp-search-off" aria-label="Añadir a la comparación" placeholder="Añadir a la comparación" disabled />
              <p className="sub cmp-full">Comparación llena: quita uno para añadir otro.</p>
            </>
          ) : (
            <SymbolSearch
              id="compare-search"
              label="Añadir a la comparación"
              labelHidden
              placeholder="Añadir acción, ETF, fondo, índice, sector o industria…"
              value={text}
              onChange={setText}
              onPick={pickSymbol}
            />
          )}
          <span className="visually-hidden" role="status">
            {!full && matches.length > 0 ? `${matches.length} ${matches.length === 1 ? 'sugerencia' : 'sugerencias'}` : ''}
          </span>
          {!full && matches.length > 0 && (
            <ul className="cmp-matches" aria-label="Sectores, industrias, fondos e índices" onKeyDown={moveInMatches}>
              {matches.map((m) => (
                <li key={m.id}>
                  <button type="button" aria-label={`Añadir ${m.name}, ${KIND_TEXT[m.kind]}${m.count != null ? `, ${m.count} ${m.count === 1 ? 'empresa' : 'empresas'}` : ''}`} onClick={() => add(m.id, { name: m.name, kind: m.kind, count: m.count })}>
                    <span>{m.name}</span>
                    <small>{KIND_TEXT[m.kind]}{m.count != null ? ` · ${m.count}` : ''}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <CompareGroupPicker
          sectors={options.sectors}
          industries={options.industries}
          selected={items}
          full={full}
          colorOf={colorVar}
          universeLabel={UNIVERSE_TEXT[universe]}
          onToggle={toggleGroup}
        />
        <div className="cmp-universe">
          <span className="cmp-groups-of">Grupos de:</span>
          <div className="seg" role="group" aria-label="De dónde salen los sectores e industrias">
            {UNIVERSES.map((u) => (
              <button
                key={u.id}
                type="button"
                aria-pressed={universe === u.id}
                onClick={() => {
                  setUniverse(u.id)
                  setUniverseChosen(true)
                }}
              >
                {u.label}
              </button>
            ))}
            <SegPill />
          </div>
        </div>
        <div className="seg cmp-period" role="group" aria-label="Periodo de la comparación">
          {RANGES.map((r) => (
            <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => setRange(r.id)}>
              {r.label}
            </button>
          ))}
          <SegPill />
        </div>
      </div>

      <StatusNotice>{notice}</StatusNotice>

      {items.length > 0 && (
        <ul className="cmp-pills enter-item" style={stagger(2)} aria-label="Elementos comparados">
          {items.map((id) => {
            const name = nameOf(id)
            const kind = kindOf(id)
            const count = countOf(id)
            const off = shown?.unavailable?.includes(id) ?? false
            return (
              <li key={id} className={off ? 'cmp-pill cmp-pill-off' : 'cmp-pill'}>
                <span className="cmp-swatch" aria-hidden="true" style={{ '--c': colorVar(id) } as CSSProperties} />
                {isGroupId(id) ? (
                  <button type="button" className="cmp-pill-name" aria-label={`Ver empresas de ${name}`} onClick={() => openPeers(id, name)}>{name}</button>
                ) : kind === 'EQUITY' ? (
                  <button type="button" className="cmp-pill-name" onClick={(e) => onOpenCompany(plain(id), e.currentTarget)}>{name}</button>
                ) : (
                  <span className="cmp-pill-name">{name}</span>
                )}
                <small className="cmp-pill-kind">{kind ? KIND_TEXT[kind] : KIND_TEXT.OTHER}{isGroupId(id) && count ? ` · ${count}` : ''}</small>
                <button type="button" className="cmp-pill-x" aria-label={`Quitar ${name}`} onClick={() => remove(id)}>×</button>
              </li>
            )
          })}
        </ul>
      )}

      {error && <p className="banner" role="alert">{error}</p>}
      {items.length > 0 && !error && !shown && (
        <p className="sub">{loadingLabel}</p>
      )}

      {shown && shown.items.length > 0 && (
        <>
          {shown.clipped_by && shown.start && (
            <p className="sub">Se compara desde el {dayUtc(shown.start)}, cuando empieza {shown.clipped_by}.</p>
          )}
          <section className={stale ? 'panel enter-item cmp-stale' : 'panel enter-item'} style={stagger(3)} aria-label="Evolución" aria-busy={stale || undefined}>
            <LineChart
              dates={shown.dates}
              baseline={100}
              label="Evolución en base 100"
              format={fmt1}
              series={shown.items.map((it) => ({
                id: it.id,
                label: it.name,
                color: colorVar(it.id),
                values: it.values,
                dash: it.band ? DASHED : undefined,
                band: bands && it.band ? { low: it.band.p25, high: it.band.p75 } : undefined,
              }))}
            />
            {hasGroups && (
              <div className="cmp-chart-foot">
                <p className="sub">Las líneas discontinuas son la media del grupo; la franja sombreada va del percentil 25 al 75 de sus empresas.</p>
                <label className="cmp-check">
                  <input type="checkbox" checked={bands} onChange={(e) => setBands(e.target.checked)} />
                  Ver dispersión
                </label>
              </div>
            )}
            <div role="status">{oldPrices && <p className="chart-note">{oldPrices}</p>}</div>
          </section>

          <div className={stale ? 'table-wrap enter-item cmp-stale' : 'table-wrap enter-item'} style={stagger(4)} aria-busy={stale || undefined}>
            <table className="dense cmp-table">
              <thead>
                <tr>
                  <th scope="col" className="cmp-left">Nombre</th>
                  <th scope="col">Rentabilidad</th>
                  <th scope="col">Anualizada</th>
                  <th scope="col">Volatilidad</th>
                  <th scope="col">Peor caída</th>
                  {hasDispersion && <th scope="col">Dispersión (p25 / p75)</th>}
                  {hasRank && <th scope="col">Posición en su industria</th>}
                  {hasTer && <th scope="col">TER</th>}
                </tr>
              </thead>
              <tbody>
                {shown.items.map((it) => {
                  const group = isGroupId(it.id)
                  return (
                    <tr key={it.id}>
                      <th scope="row" className="cmp-left">
                        <span className="cmp-swatch" aria-hidden="true" style={{ '--c': colorVar(it.id) } as CSSProperties} />
                        {group ? (
                          <button type="button" className="sym" title="Ver las empresas del grupo" onClick={() => openPeers(it.id, it.name)}>{it.name}</button>
                        ) : it.kind === 'EQUITY' ? (
                          <button type="button" className="sym" onClick={(e) => onOpenCompany(plain(it.id), e.currentTarget)}>{it.name}</button>
                        ) : (
                          it.name
                        )}
                        {group && it.members_in != null && <span className="cmp-muted"> (media de {it.members_in})</span>}
                      </th>
                      <td className={`num ${tone(it.figures.total_return)}`.trim()}>{fmtPctD(it.figures.total_return)}</td>
                      <td className="num">{fmtPctD(it.figures.annualized)}</td>
                      <td className="num">{fmtPctPlainD(it.figures.volatility)}</td>
                      <td className={`num ${tone(it.figures.max_drawdown)}`.trim()}>{fmtPctD(it.figures.max_drawdown)}</td>
                      {hasDispersion && (
                        <td className="num">
                          {group && it.p25_total != null && it.p75_total != null ? `${fmtPctD(it.p25_total)} / ${fmtPctD(it.p75_total)}` : EMDASH}
                        </td>
                      )}
                      {hasRank && (
                        <td>
                          {it.rank ? (
                            <>
                              mejor que {it.rank.better_than} de {it.rank.of}
                              <span className="cmp-muted cmp-rank-industry">{it.rank.industry}</span>
                            </>
                          ) : EMDASH}
                        </td>
                      )}
                      {hasTer && <td className="num">{it.ter != null ? fmtTer(it.ter) : EMDASH}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="cmp-peers-bar enter-item" style={stagger(4)}>
            <ComparePeers
              sectors={options.sectors}
              industries={options.industries}
              value={peersOpen ? openGroup!.id : null}
              colorOf={colorVar}
              universeLabel={UNIVERSE_TEXT[universe]}
              onPick={(o) => openPeers(o.id, o.name)}
            />
          </div>
        </>
      )}

      {peersOpen && (
        <CompareGroup
          ref={peersRef}
          item={openGroup!.id}
          name={openGroup!.name}
          universe={universe}
          range={range}
          inItems={items}
          full={full}
          onAdd={(symbol, name) => add(`s:${symbol}`, { name, kind: 'EQUITY' })}
          onOpenCompany={onOpenCompany}
          onTest={onTest}
          onClose={() => setOpenGroup(null)}
        />
      )}
    </div>
  )
}
