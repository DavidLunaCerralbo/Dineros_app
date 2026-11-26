import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import CompanyProfile from './CompanyProfile'
import Opportunities from './Opportunities'
import { loadThresholds } from './Opportunities.helpers'
import Movers from './Movers'
import { bigMoves, fetchMovers, hasMoverData, loadMoversUniverse, type Mover, type MoverUniverse } from './moversApi'
import Funds from './Funds'
import History from './History'
import Portfolio from './Portfolio'
import Backtest, { type BacktestProps } from './Backtest'
import Compare from './Compare'
import { universeOfSymbol, type CompareUniverse } from './compareApi'
import { useEntrance } from './motion'
import StatusNotice from './StatusNotice'
import { inZone, zoneReasons, zoneThresholds } from './ZoneMark.helpers'
import SegPill from './SegPill'
import Tracking from './Tracking'
import { formatRoute } from './route'
import { TABS, type TabId } from './tabs'
import { useRoute } from './useRoute'
import { useWatchlist, type Thresholds } from './useWatchlist'

// Marca única por clic para que Pruebas y Comparar reconozcan una petición nueva (fuera del componente: no es pura)
const freshNonce = () => Date.now()

type Opened = { scrollY: number; opener: HTMLElement | null }

export default function App() {
  const { route, go, back: historyBack } = useRoute()
  const tab = route.tab
  // Pestañas ya visitadas (también por dirección o por Atrás): se montan una vez y siguen montadas
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set())
  if (!visited.has(tab)) setVisited(new Set(visited).add(tab))
  const testsVisited = visited.has('tests')
  const compareVisited = visited.has('compare')
  const portfolioVisited = visited.has('portfolio')
  const fundsVisited = visited.has('funds')
  const moversVisited = visited.has('movers')
  const oppsVisited = visited.has('opportunities')
  // Semilla para la pestaña Pruebas
  const [seed, setSeed] = useState<BacktestProps['seed']>(undefined)
  // Elementos que Fondos (u otra pantalla) manda a Comparar; el nonce distingue un envío de otro
  const [compareItems, setCompareItems] = useState<{ items: string[]; nonce: number; universe?: CompareUniverse } | undefined>(undefined)
  // La prueba guardada abierta en Pruebas (la última que dijo Backtest): al volver a la pestaña vuelve su dirección
  const testsId = useRef<number | null>(null)
  useEffect(() => {
    if (tab === 'tests') testsId.current = route.testId
  }, [tab, route.testId])
  // La marca de un caso de una prueba sin guardar: su dirección no lleva la fecha
  const [sessionMarker, setSessionMarker] = useState<{ symbol: string; date: string } | null>(null)
  // La única ficha abierta, derivada de la dirección: cubre la pantalla y la pestaña de origen sigue montada debajo, oculta
  const fichaDate = route.ficha?.date ?? (sessionMarker && tab === 'tests' && sessionMarker.symbol === route.ficha?.symbol ? sessionMarker.date : null)
  const company = route.ficha ? { symbol: route.ficha.symbol, marker: fichaDate ? { date: fichaDate, label: 'Compra ficticia' } : undefined } : null
  const fichaKey = company ? `${company.symbol}|${company.marker?.date ?? ''}` : null
  // Símbolo de la ficha de la que se acaba de regresar (marca la fila); se borra al abrir otra o al cambiar de pestaña
  const [lastViewed, setLastViewed] = useState<string | null>(null)
  // Scroll y foco de la ficha abierta (recargar los pierde) y lo que se devuelve al regresar, cuando la pestaña ya se ve
  const openedRef = useRef<Opened>({ scrollY: 0, opener: null })
  const restoreRef = useRef<Opened | null>(null)
  // `leaveFicha` ya decidió qué hacer con la ficha que se cierra; si no, la cerró la dirección (Atrás del navegador)
  const leftRef = useRef(false)
  const fichaWas = useRef<string | null>(null)
  const stageTracking = useEntrance(tab === 'tracking')
  const stagePortfolio = useEntrance(tab === 'portfolio')
  const stageHistory = useEntrance(tab === 'history')
  const stageMovers = useEntrance(tab === 'movers')
  const stageOpps = useEntrance(tab === 'opportunities')
  const stageFunds = useEntrance(tab === 'funds')
  const stageTests = useEntrance(tab === 'tests')
  const stageCompare = useEntrance(tab === 'compare')
  const stageFicha = useEntrance(company !== null)
  // Umbrales que usa el panel de Oportunidades; Mi lista (con su borrado y su recuento de zona) vive en useWatchlist
  const [thr, setThr] = useState<Thresholds | null>(loadThresholds)
  const { rows, load, removed, syncTick, restoreRemoved, loadError, zone, onRemove, onWatchZone, undo, undoProps, undoButton, cancelUndo } = useWatchlist({ thr, oppsVisited })
  // Acciones de Novedades que se mueven más de 3 veces lo normal; null mientras no hay datos (o si la petición falla)
  const [moversCount, setMoversCount] = useState<number | null>(null)
  const moversReported = useRef(false)
  const onMoversResults = useCallback((_u: MoverUniverse, results: Mover[]) => {
    moversReported.current = true
    setMoversCount(hasMoverData(results) ? bigMoves(results) : null)
  }, [])

  // Al abrir una ficha, la página arranca arriba
  useEffect(() => {
    if (fichaKey !== null) window.scrollTo(0, 0)
  }, [fichaKey])

  // Al regresar, con la pestaña ya visible: primero el scroll y después el foco (al opener o, si no sirve, al botón de la pestaña)
  const fichaOpen = fichaKey !== null
  const fichaSymbol = route.ficha?.symbol ?? null
  useLayoutEffect(() => {
    if (fichaOpen) {
      fichaWas.current = fichaSymbol
      leftRef.current = false
      return
    }
    // Cerrada por un cambio de dirección que no pasó por `leaveFicha` (Atrás del navegador): lo mismo que «Regresar»
    if (fichaWas.current !== null && !leftRef.current) {
      restoreRef.current = openedRef.current
      setLastViewed(fichaWas.current)
    }
    fichaWas.current = null
    leftRef.current = false
    const r = restoreRef.current
    if (!r) return
    restoreRef.current = null
    window.scrollTo(0, r.scrollY)
    const usable = r.opener && r.opener.isConnected && !(r.opener as HTMLButtonElement).disabled
    const target = usable ? r.opener : document.querySelector<HTMLElement>('.tabbar [aria-pressed="true"]')
    target?.focus({ preventScroll: true })
  }, [fichaOpen, fichaSymbol])

  // Precarga del número de Novedades: pide el índice guardado al abrir la app y repite mientras el escaneo corre.
  // Cuando la pestaña ya está montada, ella misma informa; un error deja la pestaña sin número y sin más avisos
  useEffect(() => {
    const ctl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const go = () =>
      fetchMovers(loadMoversUniverse())
        .then((d) => {
          if (ctl.signal.aborted || moversReported.current || !Array.isArray(d.results)) return
          setMoversCount(hasMoverData(d.results) ? bigMoves(d.results) : null)
          if (d.scan?.running) timer = setTimeout(go, 4000)
        })
        .catch(() => {})
    go()
    return () => {
      ctl.abort()
      clearTimeout(timer)
    }
  }, [])

  // Abrir la ficha desde cualquier pestaña: no cambia de pestaña; la de origen queda oculta debajo y se regresa a ella
  function openFicha(sym: string, opener: HTMLElement | null | undefined, testId: number | null, date: string | null) {
    setLastViewed(null)
    openedRef.current = { scrollY: window.scrollY, opener: opener ?? null }
    setSessionMarker(date && testId == null ? { symbol: sym, date } : null)
    go({ tab, testId, ficha: { symbol: sym, date } }, 'push')
  }
  const openCompany = (sym: string, opener?: HTMLElement | null) => openFicha(sym, opener, tab === 'tests' ? route.testId : null, null)

  // Deja la ficha: con restore se devuelven scroll, foco y marca de fila; sin él, se descarta sin rastro
  function leaveFicha(restore: boolean) {
    if (!company) return
    leftRef.current = true
    restoreRef.current = restore ? openedRef.current : null
    setLastViewed(restore ? company.symbol : null)
  }

  // Regresar: si la entrada anterior es la pestaña de origen, es Atrás; si no (dirección o ventana nueva), la sustituye
  function back() {
    leaveFicha(true)
    const origin: typeof route = { tab, testId: route.testId, ficha: null }
    if (window.history.state?.prev === formatRoute(origin)) historyBack()
    else go(origin, 'replace')
  }

  // Un caso de Pruebas abre la ficha con su marca; el de una prueba guardada lleva su id
  function openCase(sym: string, date: string, opener?: HTMLElement | null, testId?: number) {
    openFicha(sym, opener, testId ?? null, date)
  }

  // Backtest avisa de la guardada que abre o deja; su dirección se añade (push) o sustituye (replace)
  function changeTest(id: number | null, mode: 'push' | 'replace') {
    testsId.current = id
    go({ tab: 'tests', testId: id, ficha: null }, mode)
  }

  function testSymbol(sym: string) {
    leaveFicha(false)
    setSeed({ symbols: [sym], nonce: freshNonce() })
    testsId.current = null
    go({ tab: 'tests', testId: null, ficha: null }, 'push')
  }

  // Un grupo de Comparar abre Pruebas con su índice y su filtro, sin condiciones
  function testGroup(s: { universes: string[]; sectors?: string[]; industries?: string[] }) {
    setSeed({ ...s, nonce: freshNonce() })
    goTab('tests')
  }

  // Abre Comparar con estos elementos (`s:SÍMBOLO`, `sector:`, `industry:`), sustituyendo lo que hubiera
  function openCompare(items: string[]) {
    setCompareItems({ items, nonce: freshNonce() })
    goTab('compare')
  }

  // La ficha abre Comparar solo con esta acción y su índice (.MC → IBEX 35, el resto → S&P 500)
  function compareSymbol(sym: string) {
    leaveFicha(false)
    setCompareItems({ items: [`s:${sym}`], nonce: freshNonce(), universe: universeOfSymbol(sym) })
    go({ tab: 'compare', testId: null, ficha: null }, 'push')
  }

  const zoneThr = useMemo(() => zoneThresholds(thr), [thr])
  const watchedOk = rows ? rows.filter((r) => r.ok).length : null
  // Marca «cumple tus umbrales» de la ficha: solo para valores de Mi lista, con los datos de su fila
  const fichaRow = company ? rows?.find((r) => r.symbol === company.symbol) : undefined
  const fichaReasons = fichaRow?.ok ? zoneReasons(fichaRow, zoneThr) : []
  const fichaZone = fichaRow ? { reasons: fichaReasons, inZone: inZone(fichaReasons, zoneThr), drop: fichaRow.from_52w_high ?? null, pe: fichaRow.pe } : undefined
  // Fila marcada al regresar de su ficha, solo en la pestaña a la que se vuelve
  // Una pestaña se ve solo si es la activa y no hay ficha encima
  const shown = (t: TabId) => tab === t && company === null
  const markedIn = (t: TabId) => (tab === t ? lastViewed : null)
  const selected = markedIn('tracking')

  // Pulsar la pestaña de origen con la ficha abierta es «Regresar»; otra pestaña descarta la ficha
  function goTab(t: TabId) {
    if (company && t === tab) {
      back()
      return
    }
    leaveFicha(false)
    if (t !== tab) setLastViewed(null)
    go({ tab: t, testId: t === 'tests' ? testsId.current : null, ficha: null }, 'push')
  }

  const openPortfolio = () => goTab('portfolio')

  const watchSymbols = useMemo(() => (rows ? rows.map((r) => r.symbol) : []), [rows])

  const tabs = (
    <nav className="tabbar" aria-label="Dineros">
      <span className="tabbar-brand">Dineros</span>
    <div className="seg" role="group" aria-label="Sección">
      {TABS.map((t) => (
        <button
          key={t.id}
          aria-pressed={tab === t.id}
          aria-label={t.id === 'movers' && moversCount !== null ? `${t.label}, ${moversCount} con movimientos fuertes` : undefined}
          onClick={() => goTab(t.id)}
        >
          {t.label}
          {t.id === 'movers' && moversCount !== null && <span className="tab-count" aria-hidden="true">{moversCount}</span>}
        </button>
      ))}
      <SegPill />
    </div>
    </nav>
  )

  return (
    <>
      {tabs}
      <div className="page">
      <main>
      {/* La única ficha abierta, a pantalla completa: las pestañas siguen montadas debajo, ocultas */}
      <div {...stageFicha}>
        {company && (
          <CompanyProfile
            key={`${company.symbol}|${company.marker?.date ?? ''}`}
            symbol={company.symbol}
            onTest={testSymbol}
            onCompare={compareSymbol}
            marker={company.marker}
            onBack={back}
            backLabel={TABS.find((t) => t.id === tab)?.label ?? ''}
            onFollowed={load}
            removed={removed.has(company.symbol)}
            reloadKey={syncTick}
            beforeAdd={restoreRemoved}
            zone={fichaZone}
          />
        )}
      </div>
      {/* Novedades y Oportunidades se montan al visitarlas y siguen montadas */}
      {moversVisited && (
        <div hidden={!shown('movers')} {...stageMovers}>
          <Movers watchlist={watchSymbols} selected={markedIn('movers')} onPick={openCompany} onResults={onMoversResults} />
        </div>
      )}
      {oppsVisited && (
        <div hidden={!shown('opportunities')} {...stageOpps}>
          <Opportunities watchedCount={watchedOk} onThresholds={setThr} onWatchZone={onWatchZone} watchlist={watchSymbols} selected={markedIn('opportunities')} onPick={openCompany} onAdded={load} onGoToTests={() => goTab('tests')} beforeAdd={restoreRemoved} reloadKey={syncTick} active={tab === 'opportunities'} />
        </div>
      )}
      {/* Seguimiento y Mi cartera siguen montadas una vez visitadas: la inactiva se oculta y conserva su estado */}
      {portfolioVisited && (
        <div hidden={!shown('portfolio')} {...stagePortfolio}>
          <Portfolio onOpenCompany={openCompany} />
        </div>
      )}
      {/* El Histórico se vuelve a montar al abrirlo desde otra pestaña (recarga los viajes); con una ficha encima sigue montado */}
      {tab === 'history' && (
        <div hidden={!shown('history')} {...stageHistory}>
          <History onGoPortfolio={openPortfolio} onOpenCompany={openCompany} />
        </div>
      )}
      {/* Fondos sigue montada una vez visitada, como Mi cartera: conserva lo marcado y recarga al volver (active) */}
      {fundsVisited && (
        <div hidden={!shown('funds')} {...stageFunds}>
          <Funds onOpenCompany={openCompany} onCompare={openCompare} active={shown('funds')} />
        </div>
      )}
      {/* Pruebas sigue montada una vez visitada: conserva el montaje y el resultado, y el sondeo de la ejecución */}
      {testsVisited && (
        <div hidden={!shown('tests')} {...stageTests}>
          <Backtest onOpenCase={openCase} testId={tab === 'tests' ? route.testId : null} onTestChange={changeTest} seed={seed} active={shown('tests')} />
        </div>
      )}
      {/* Comparar sigue montada una vez visitada: conserva lo elegido y la gráfica */}
      {compareVisited && (
        <div hidden={!shown('compare')} {...stageCompare}>
          <Compare initialItems={compareItems} onOpenCompany={openCompany} onTest={testGroup} active={shown('compare')} />
        </div>
      )}
      <div hidden={!shown('tracking')} {...stageTracking}>
      <Tracking
        rows={rows}
        loadError={loadError}
        onReload={load}
        zone={zone}
        thr={thr}
        selected={selected}
        onOpen={openCompany}
        onRemove={onRemove}
        restoreRemoved={restoreRemoved}
      />
      </div>
      </main>
      {/* La región de estado existe siempre; solo cambia su contenido */}
      <StatusNotice>
        {undo && (
          <div className="undo" {...undoProps}>
            <span>{undo} quitado de tu lista.</span>
            <button type="button" ref={undoButton} onClick={cancelUndo}>Deshacer</button>
          </div>
        )}
      </StatusNotice>
      </div>
    </>
  )
}
