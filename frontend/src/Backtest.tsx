import { useEffect, useRef, useState } from 'react'
import './styles/backtest.css'
import { request } from './api'
import {
  createSaved, deleteSaved, fetchRun, getSaved, HOLDOUT_YEARS, listSaved, startRun, updateSaved,
  type Definition, type Run, type RunResult, type Saved, type SavedFull,
} from './backtestApi'
import BacktestCollection from './BacktestCollection'
import type { Example } from './backtestExamples'
import BacktestSaveBar from './BacktestSaveBar'
import BacktestBuilder from './BacktestBuilder'
import { buildDefinition, conditionPhrase, draftFromDefinition, emptyDraft, UNIVERSES, type Draft } from './BacktestBuilder.helpers'
import BacktestResult from './BacktestResult'
import { resultHeadline } from './BacktestResult.helpers'
import { dayUtc, instantDay } from './format'
import Headline from './Headline'
import { stagger } from './motion'
import StatusNotice from './StatusNotice'
import { useUndoDelete } from './useUndoDelete'

export interface BacktestProps {
  onOpenCase: (symbol: string, date: string, opener?: HTMLElement | null, testId?: number) => void
  // La prueba guardada que pide la dirección (null: ninguna) y el aviso de cuál abre o deja Pruebas
  testId: number | null
  onTestChange: (id: number | null, mode: 'push' | 'replace') => void
  seed?: { symbols?: string[]; universes?: string[]; sectors?: string[]; industries?: string[]; nonce: number }
  active: boolean
}

const POLL_MS = 1000
// Fallos de red seguidos que tolera el sondeo (reintenta a 1 s, 2 s y 4 s) antes de dar la prueba por fallida
const MAX_POLL_RETRIES = 3
// Lo que dura el aviso de «Deshacer» antes de mandar el borrado (como UNDO_MS de App.tsx)
const UNDO_MS = 5000
// Acciones e índices que caben en la línea del constructor plegado antes de contar el resto
const FOLDED_SCOPE_MAX = 4
const DISCARD_ASK = '¿Descartar la prueba sin guardar?'

// Borrador sin condiciones con lo que trae el seed (de la ficha: símbolos; de Comparar: índices y filtro)
const draftFromSeed = (seed: NonNullable<BacktestProps['seed']>): Draft => ({
  ...emptyDraft(seed.symbols ?? []),
  universes: seed.universes ?? [],
  sectors: seed.sectors ?? [],
  industries: seed.industries ?? [],
})

type View = 'collection' | 'investigate'
// Resultado que se enseña sin haberlo calculado en esta visita: el guardado de la prueba abierta
interface Loaded {
  result: RunResult
  definition: Definition
  testedAt: string | null
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

// Una definición sin holdout_years vale HOLDOUT_YEARS: no cuenta como cambiada
const withHoldout = (d: unknown) => (d && typeof d === 'object' ? { holdout_years: HOLDOUT_YEARS, ...(d as object) } : d)

function progressText(run: Run) {
  const { done, total, stage } = run.progress
  if (stage === 'calculando') return total > 0 ? `Calculando ${done} de ${total}…` : 'Calculando…'
  return total > 0 ? `Descargando precios ${done}/${total}…` : 'Preparando…'
}

export default function Backtest({ onOpenCase, testId, onTestChange, seed, active }: BacktestProps) {
  const [view, setView] = useState<View>(seed ? 'investigate' : 'collection')
  const [draft, setDraft] = useState<Draft>(() => seed ? draftFromSeed(seed) : emptyDraft())
  const [seenNonce, setSeenNonce] = useState(seed?.nonce)
  const [run, setRun] = useState<Run | null>(null)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const [saved, setSaved] = useState<Saved[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [listError, setListError] = useState<string | null>(null)
  const [current, setCurrent] = useState<SavedFull | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  // Ejecución terminada que ya está guardada (con POST o PATCH): no hay nada que descartar
  const [savedRunId, setSavedRunId] = useState<number | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [posting, setPosting] = useState(false)
  // El constructor se pliega en una línea cuando hay resultado, para que se lea sin bajar el formulario
  const [folded, setFolded] = useState(false)
  // Nombre y nota escritos sin guardar: sobreviven a volver a la colección
  const [draftText, setDraftText] = useState<{ name: string; note: string } | null>(null)
  const launches = useRef(0)
  const opening = useRef(0)

  // Deja el montaje y la investigación como nuevos y enseña investigar
  function resetInvestigation(next: Draft, nextView: View = 'investigate') {
    launches.current += 1
    opening.current += 1
    setDraft(next)
    setRun(null)
    setPosting(false)
    setFolded(false)
    setLaunchError(null)
    setCurrent(null)
    setLoaded(null)
    setSavedRunId(null)
    setDraftText(null)
    setSaveError(null)
    setListError(null)
    setView(nextView)
  }

  // Un `nonce` nuevo (venir de la ficha o de Comparar) abre investigar con lo que trae el seed y ninguna condición, sin preguntar
  if (seed && seed.nonce !== seenNonce) {
    setSeenNonce(seed.nonce)
    resetInvestigation(draftFromSeed(seed))
  }

  useEffect(() => {
    let cancelled = false
    listSaved()
      .then((list) => {
        if (cancelled) return
        setSaved(list)
        setLoading(false)
      })
      .catch((e: Error) => {
        if (cancelled) return
        setListError(e.message)
        setLoadFailed(true)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  function reload() {
    setListError(null)
    setLoadFailed(false)
    setLoading(true)
    setReloadKey((k) => k + 1)
  }

  const restore = (item: Saved) => setSaved((list) => (list.some((x) => x.id === item.id) ? list : [item, ...list]))

  // Manda el borrado; si falla, la prueba vuelve a la lista con el error (al cerrar la página ya no hay a quién avisar)
  const { undo, schedule: scheduleDelete, cancel: cancelDelete, holdProps: undoHold } = useUndoDelete<Saved>((item, keepalive) => {
    const job = keepalive ? request<void>(`/api/backtests/saved/${item.id}/`, { method: 'DELETE', keepalive: true }) : deleteSaved(item.id)
    job.catch((e: Error) => {
      if (keepalive) return
      restore(item)
      setListError(e.message)
    })
  }, UNDO_MS)

  // Sondeo de la ejecución en marcha cada segundo. Cambiar de ejecución (o terminar) lo corta, y una
  // respuesta tardía de la anterior se descarta. Sigue aunque la pestaña esté oculta.
  const pollId = run?.status === 'running' ? run.id : null
  useEffect(() => {
    if (pollId == null) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    const tick = async () => {
      try {
        const r = await fetchRun(pollId)
        if (cancelled) return
        failures = 0
        setRun(r)
        if (r.status === 'done' && r.result) setFolded(true)
        if (r.status === 'running') timer = setTimeout(tick, POLL_MS)
      } catch (e) {
        if (cancelled) return
        if (failures < MAX_POLL_RETRIES) {
          timer = setTimeout(tick, POLL_MS * 2 ** failures)
          failures += 1
          return
        }
        setRun((prev) => (prev && prev.id === pollId ? { ...prev, status: 'error', error: (e as Error).message } : prev))
      }
    }
    timer = setTimeout(tick, POLL_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [pollId])

  const { definition, missing } = buildDefinition(draft)
  const freshRunId = run?.status === 'done' ? run.id : null
  const unsavedRun = freshRunId != null && freshRunId !== savedRunId
  const running = run?.status === 'running' || posting
  // Cambios en montaje, nombre o nota de la prueba abierta
  const edited =
    current != null &&
    (stableJson(withHoldout(definition)) !== stableJson(withHoldout(current.definition)) ||
      (draftText != null && (draftText.name.trim() !== current.name || draftText.note.trim() !== current.note)))
  // «Sin guardar»: una ejecución terminada sin guardar o cambios en la prueba abierta
  const unsaved = unsavedRun || edited

  const launch = () => launchWith(definition)

  // `fresh`: viene de resetInvestigation, cuyo `posting` a false aún no se ha pintado
  async function launchWith(def: Definition | null, fresh = false) {
    if (!def || (posting && !fresh)) return
    const mine = ++launches.current
    setLaunchError(null)
    setRun(null)
    setFolded(false)
    setPosting(true)
    try {
      const r = await startRun(def)
      if (mine === launches.current) {
        setRun(r)
        if (r.status === 'done' && r.result) setFolded(true)
      }
    } catch (e) {
      if (mine === launches.current) setLaunchError((e as Error).message)
    } finally {
      if (mine === launches.current) setPosting(false)
    }
  }

  async function saveAction(action: () => Promise<void>) {
    if (busy) return
    setSaveError(null)
    setBusy(true)
    try {
      await action()
    } catch (e) {
      setSaveError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const bump = (s: SavedFull) => setSaved((list) => [s, ...list.filter((x) => x.id !== s.id)])
  const create = (name: string, note: string) =>
    saveAction(async () => {
      if (freshRunId == null) return
      const s = await createSaved({ name, run_id: freshRunId, note })
      bump(s)
      setCurrent(s)
      setSavedRunId(freshRunId)
      setDraftText(null)
      onTestChange(s.id, 'replace')
    })
  const update = ({ name, note, withRun }: { name?: string; note?: string; withRun: boolean }) =>
    saveAction(async () => {
      if (!current) return
      const runId = withRun ? freshRunId : null
      const s = await updateSaved(current.id, { name, note, ...(runId != null ? { run_id: runId } : {}) })
      bump(s)
      setCurrent(s)
      if (runId != null) setSavedRunId(runId)
      setDraftText(null)
    })

  // Borrar: la prueba sale de la lista y el borrado real espera a que caduque el aviso
  function removeCurrent() {
    if (!current) return
    if ((running || unsavedRun) && !window.confirm(DISCARD_ASK)) return
    const item = current
    setSaved((list) => list.filter((x) => x.id !== item.id))
    scheduleDelete(item)
    resetInvestigation(emptyDraft([]), 'collection')
    onTestChange(null, 'replace')
  }
  function undoRemove() {
    const item = cancelDelete()
    if (item) restore(item)
  }

  // Un ejemplo abre el constructor ya rellenado y lanza la prueba: sin dirección, no hay nada que guardar aún
  function runExample(ex: Example) {
    if ((running || unsaved) && !window.confirm(DISCARD_ASK)) return
    const draft = draftFromDefinition(ex.definition)
    resetInvestigation(draft)
    void launchWith(buildDefinition(draft).definition, true)
  }

  function startNew() {
    if ((running || unsaved) && !window.confirm(DISCARD_ASK)) return
    const hadAddress = current != null
    resetInvestigation(emptyDraft([]))
    if (hadAddress) onTestChange(null, 'push')
  }

  // Volver a la colección: la dirección deja de llevar la prueba abierta
  function toCollection() {
    setView('collection')
    if (current) onTestChange(null, 'push')
  }

  // fromUrl: la pide la dirección, que ya la lleva (no se añade); si no existe, se sustituye por la colección
  async function openSaved(id: number, fromUrl = false) {
    // La misma prueba que ya está abierta se retoma tal cual, con sus cambios
    if (current?.id === id) {
      setView('investigate')
      if (!fromUrl) onTestChange(id, 'push')
      return
    }
    if ((running || unsaved) && !window.confirm(DISCARD_ASK)) return
    setListError(null)
    const mine = ++opening.current
    try {
      const s = await getSaved(id)
      if (mine !== opening.current) return
      resetInvestigation(draftFromDefinition(s.definition))
      setCurrent(s)
      setLoaded(s.result ? { result: s.result, definition: s.definition, testedAt: s.tested_at } : null)
      setFolded(s.result != null)
      if (!fromUrl) onTestChange(id, 'push')
    } catch (e) {
      if (mine !== opening.current) return
      setListError((e as Error).message)
      if (fromUrl) onTestChange(null, 'replace')
    }
  }

  // La dirección manda: otra guardada en la URL la abre; al dejarla (Atrás) con la pestaña a la vista, vuelve la colección
  const urlId = useRef<number | null>(null)
  useEffect(() => {
    const before = urlId.current
    urlId.current = testId
    if (testId != null) {
      if (current?.id !== testId) void openSaved(testId, true)
      else setView('investigate')
    } else if (before != null && active && current?.id === before) setView('collection')
    // Solo reacciona a la dirección: openSaved y current son los de este render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testId])

  // Resultado mostrado: el de la última ejecución terminada en esta visita; si no, el de la prueba abierta
  // (también si la última ejecución falló; mientras se calcula una nueva no se enseña ninguno)
  const shown: Loaded | null = run?.status === 'done' && run.result ? { result: run.result, definition: run.definition, testedAt: null } : running ? null : loaded
  const result = shown?.result ?? null
  const lines: [string, string | null] = result
    ? resultHeadline(result)
    : run?.status === 'running'
      ? ['Calculando la prueba', null]
      : run?.status === 'error' || launchError
        ? ['La prueba no terminó', null]
        : ['Prueba qué habría pasado', 'cuando se cumpla tu condición']
  // Un error o la falta de resultado dejan el constructor a la vista, aunque el último resultado lo plegara
  const isFolded = folded && result != null
  const foldedGroups = (definition ?? shown?.definition)?.groups ?? []
  const foldedScope = [...draft.universes.map((u) => UNIVERSES.find(([k]) => k === u)?.[1] ?? u), ...draft.symbols]
  const stale = shown != null && stableJson(withHoldout(shown.definition)) !== stableJson(withHoldout(definition))

  return (
    <section className="bt" hidden={!active}>
      {listError && (
        <p className="banner bt-banner bt-list-error" role="alert">
          {listError}
          {loadFailed && (
            <>
              {' '}
              <button type="button" className="link" onClick={reload}>Reintentar</button>
            </>
          )}
        </p>
      )}

      {view === 'collection' ? (
        loadFailed ? (
          <div className="bc-head">
            <Headline title="Pruebas" line1="No se pudieron cargar" line2="las pruebas guardadas" />
            <button type="button" className="pf-btn pf-primary bc-new" onClick={startNew}>Investigar nueva prueba</button>
          </div>
        ) : (
          <BacktestCollection
            saved={saved}
            loading={loading}
            pending={running ? 'running' : unsaved ? 'unsaved' : null}
            onOpen={openSaved}
            onNew={startNew}
            onResume={() => setView('investigate')}
            onExample={runExample}
          />
        )
      ) : (
        <>
          <button type="button" className="link bt-back" onClick={toCollection}>← Pruebas guardadas</button>
          <Headline title="Pruebas" line1={lines[0]} line2={lines[1]} />
          {shown?.testedAt && <p className="sub bt-tested">Resultado del {instantDay(shown.testedAt)}</p>}
          {isFolded && result ? (
            <div className="panel bt-folded enter-item" style={stagger(1)}>
              <p className="bt-folded-phrase">{conditionPhrase(foldedGroups)}</p>
              <p className="bt-folded-meta">
                {foldedScope.length > FOLDED_SCOPE_MAX ? `${foldedScope.slice(0, FOLDED_SCOPE_MAX).join(', ')} y ${foldedScope.length - FOLDED_SCOPE_MAX} más` : foldedScope.join(', ')}
                {foldedScope.length > 0 && ' · '}
                {dayUtc(result.start)} – {dayUtc(result.end)}
              </p>
              <button type="button" className="pf-btn" onClick={() => setFolded(false)}>Cambiar condición</button>
            </div>
          ) : (
            <BacktestBuilder draft={draft} setDraft={setDraft}>
              <div className="bt-actions">
                <button type="button" className="pf-btn pf-primary" disabled={!definition || posting} onClick={launch}>{posting ? 'Probando…' : 'Probar'}</button>
                {missing.length > 0 && <p className="sub bt-missing">Para probar falta {missing.join(' y ')}.</p>}
              </div>
            </BacktestBuilder>
          )}

          {launchError && <p className="banner" role="alert">{launchError}</p>}
          {run?.status === 'running' && (
            <p className="bt-progress enter-item" style={stagger(2)} role="status">
              {run.progress.total > 0 && (
                <span className="bt-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (run.progress.done / run.progress.total) * 100)}%` }} /></span>
              )}
              {progressText(run)}
            </p>
          )}
          {run?.status === 'error' && <p className="banner" role="alert">{run.error || 'La prueba falló.'}</p>}
          {result && (
            <>
              {stale && (
                <p className="bt-stale-note" role="status">
                  Has cambiado la prueba: el resultado es de la anterior.{' '}
                  <button type="button" className="pf-btn" disabled={!definition || posting} onClick={launch}>Probar de nuevo</button>
                </p>
              )}
              <div className={stale ? 'bt-stale' : undefined}>
                <BacktestResult r={result} onOpenCase={(s, d, o) => (current ? onOpenCase(s, d, o, current.id) : onOpenCase(s, d, o))} />
              </div>
            </>
          )}
          {saveError && <p className="banner bt-banner" role="alert">{saveError}</p>}
          <BacktestSaveBar
            current={current}
            freshRunId={freshRunId}
            stale={stale}
            busy={busy}
            onCreate={create}
            onUpdate={update}
            onSaveAsNew={create}
            onDelete={removeCurrent}
            draft={draftText}
            onDraft={setDraftText}
          />
        </>
      )}

      <StatusNotice>
        {undo && (
          <div className="undo" {...undoHold}>
            <span>Prueba borrada.</span>
            <button type="button" onClick={undoRemove}>Deshacer</button>
          </div>
        )}
      </StatusNotice>
    </section>
  )
}
