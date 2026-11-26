import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchHistory, isIntraday, type History, type HistoryPoint, type Peers, type Range } from './api'
import { POLL_MS } from './compareApi'
import { fetchRange, RANGE_RETRY_MS, type RangeResponse, type RangeStatus } from './rangeApi'
import { fetchAnalysis, type Analysis, type AnalysisZone } from './analysisApi'
import AnalysisPanel from './AnalysisPanel'
import { DASH, dayUtc, fmtCap, fmtMoney, fmtPct, pointDate, extremeNote, shortMonthYear, zoneNotes } from './format'
import IndicatorPane from './IndicatorPane'
import SegPill from './SegPill'
import { nearLevels, numberLevels } from './levels'
import LineChart, { type Candle, type Marker, type Overlay, type Series } from './LineChart'
import { hasCompleteCandle, markerIndex, markerOutside } from './LineChart.helpers'

type Mode = 'price' | 'bench'

// Alto de la gráfica: ~55 % del alto de la ventana entre 420 y 720 px, igual con y sin análisis
const chartHeightFor = (viewport: number) => Math.round(Math.min(720, Math.max(420, viewport * 0.55)))

// El alto solo depende de la ventana en la variante completa: las incrustadas no escuchan resize, y el estado
// solo cambia si cambia el alto redondeado
function useChartHeight(variant: 'full' | 'embedded' | 'embedded-toggles') {
  const [h, setH] = useState(() => chartHeightFor(window.innerHeight))
  useEffect(() => {
    if (variant !== 'full') return
    const onResize = () => setH((prev) => {
      const next = chartHeightFor(window.innerHeight)
      return next === prev ? prev : next
    })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [variant])
  return h
}

const RANGES: { id: Range; label: string; long: string }[] = [
  { id: '1d', label: '1D', long: 'en la última sesión' },
  { id: '1s', label: '1S', long: 'en una semana' },
  { id: '1m', label: '1M', long: 'en un mes' },
  { id: '6m', label: '6M', long: 'en 6 meses' },
  { id: '1a', label: '1A', long: 'en 12 meses' },
  { id: '2a', label: '2A', long: 'en 2 años' },
  { id: '5a', label: '5A', long: 'en 5 años' },
  { id: '10a', label: '10A', long: 'en 10 años' },
]

// Gráficas semanales o mensuales: el rango esperado solo se pinta en la diaria (hasta 1 año)
const LONG_RANGES: Range[] = ['2a', '5a', '10a']

// Por qué no hay abanico, según la respuesta del rango esperado (y, si la petición falla, el texto de error)
const RANGE_ERROR_NOTE = 'Rango esperado: no se pudo calcular ahora.'
const RANGE_NOTES: Partial<Record<RangeStatus, (r: RangeResponse) => string>> = {
  entrenando: () => 'Rango esperado: el modelo se está entrenando (tarda unos minutos). Aparecerá solo.',
  sin_modelo: () => 'Rango esperado: todavía no hay modelo; se entrena con la tarea nocturna.',
  datos_atrasados: (r) => `Rango esperado: los datos de los demás valores son del ${dayUtc(r.as_of)}; falta la actualización nocturna.`,
  calidad_insuficiente: () => 'Rango esperado: el último modelo no pasó el control de calidad y no se pinta.',
  sin_datos: () => 'Rango esperado: este valor no tiene historia suficiente.',
}

const num2 = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' })
const num1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 })

// Duración de cada barra en los rangos intradía (lo que dibuja una vela y lo que promedian las medias)
const BAR: Partial<Record<Range, string>> = { '1d': '5 minutos', '1s': '30 minutos' }

// Etiquetas de los horizontes del abanico en el tooltip
const HORIZON_LABEL: Record<number, string> = { 1: 'Mañana', 5: '1 semana', 20: '1 mes' }
const weekdayShort = new Intl.DateTimeFormat('es-ES', { weekday: 'short', timeZone: 'UTC' })
const dayNum = new Intl.DateTimeFormat('es-ES', { day: 'numeric', timeZone: 'UTC' })
// «mar 11 nov»: el día del primer punto del abanico cuando ya no es «mañana»
const fanDay = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
// «4 de noviembre»: hasta cuándo llegan los precios guardados
const storedDay = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const pct1 = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
// Variación respecto al último cierre, con signo y menos tipográfico (nunca verde ni rojo)
const signedPct = (v: number) => {
  const r = Math.round(v * 1000) / 10
  return `${r < 0 ? '−' : '+'}${pct1.format(Math.abs(r))} %`
}

// «R · resultados jue 12» para la fecha ISO local del anuncio
const earningsLabel = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`)
  return `R · resultados ${weekdayShort.format(d).replace('.', '')} ${dayNum.format(d)}`
}

// Punto vacío de relleno: los indicadores de debajo se alargan con huecos bajo el abanico
const gapPoint = (date: string): HistoryPoint => ({ date, open: null, high: null, low: null, close: NaN, ma50: null, ma200: null, rel: NaN, bench_rel: null, volume: null, bb_upper: null, bb_mid: null, bb_lower: null, rsi: null, macd: null, macd_signal: null, macd_hist: null })

const isGroup = (symbol: string | null): symbol is string => symbol != null && symbol.startsWith('group:')

// Mes de una fecha ISO, para agrupar sesiones por mes
const monthKey = (date: string) => date.slice(0, 7)

// Lunes de la semana de una fecha ISO, para agrupar sesiones por semana
function weekKey(date: string) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

interface PanelProps {
  symbol: string
  markers?: Marker[]
  initialRange?: Range
  // 'full': panel con título y todas las casillas (Volumen y RSI encendidas además de las medias);
  // 'embedded-toggles': incrustado, con las casillas pero solo las medias encendidas;
  // 'embedded': incrustado y sin casillas (solo las medias)
  variant?: 'full' | 'embedded' | 'embedded-toggles'
  // Los fondos (MUTUALFUND) no tienen rango esperado y no lo piden
  kind?: string
}

export default function ChartPanel({ symbol, markers, initialRange = '1a', variant = 'full', kind }: PanelProps) {
  const embedded = variant !== 'full'
  const [showMa50, setShowMa50] = useState(true)
  const [showMa200, setShowMa200] = useState(true)
  const [showBoll, setShowBoll] = useState(false)
  const [showVolume, setShowVolume] = useState(!embedded)
  const [showRsi, setShowRsi] = useState(!embedded)
  const [showMacd, setShowMacd] = useState(false)
  const showToggles = variant !== 'embedded'
  // Rango esperado: encendido en la ficha; en las gráficas incrustadas, apagado (se enciende con su casilla)
  const [showRange, setShowRange] = useState(!embedded)
  const [range, setRange] = useState<Range>(initialRange)
  // La nota de «fuera del rango» solo vale mientras el rango es el elegido al abrir la ficha
  const [rangePicked, setRangePicked] = useState(false)
  const [mode, setMode] = useState<Mode>('price')
  // null = el índice por defecto según el mercado del valor
  const [benchmark, setBenchmark] = useState<string | null>(null)
  // null = las empresas del grupo que elige el servidor según el mercado del valor
  const [peers, setPeers] = useState<Peers | null>(null)
  const [data, setData] = useState<History | null>(null)
  // Los pares con que se pidió `data`: cambiarlos deja la gráfica atenuada hasta que llegan los nuevos
  const [dataPeers, setDataPeers] = useState<Peers | null>(null)
  // Sube cada vez que el servidor aún trae las series de los pares: vuelve a pedir el histórico
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [analyze, setAnalyze] = useState(false)
  const chartHeight = useChartHeight(variant)
  const [analysisState, setAnalysisState] = useState<{ symbol: string; data?: Analysis; error?: string } | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  // Los niveles lejanos no se pintan salvo que se pida; la elección no se guarda
  const [showAllLevels, setShowAllLevels] = useState(false)
  const [rangeState, setRangeState] = useState<{ symbol: string; data?: RangeResponse; failed?: boolean } | null>(null)
  // Márgenes efectivos de la gráfica, para que las franjas de indicadores casen con sus fechas
  const [margins, setMargins] = useState<{ left: number; right: number } | null>(null)
  const onMargins = useCallback((m: { left: number; right: number }) => {
    setMargins((prev) => (prev && prev.left === m.left && prev.right === m.right ? prev : m))
  }, [])
  const [prevSymbol, setPrevSymbol] = useState(symbol)
  // Las marcas se comparan por contenido: el histórico crea el array en cada render
  const markersKey = (markers ?? []).map((mk) => `${mk.date}|${mk.label}|${mk.kind}`).join('\n')
  const [prevMarkersKey, setPrevMarkersKey] = useState(markersKey)
  // Otro caso con la ficha aún montada: la elección de rango del caso anterior ya no vale
  if (prevMarkersKey !== markersKey) {
    setPrevMarkersKey(markersKey)
    setRangePicked(false)
  }
  // Cambiar de valor apaga el análisis: no deben quedar marcas de la empresa anterior
  if (prevSymbol !== symbol) {
    setPrevSymbol(symbol)
    setRangePicked(false)
    setAnalyze(false)
    setHighlight(null)
    setShowAllLevels(false)
    setAnalysisState((s) => (s?.error ? null : s))
    // El grupo es de la empresa: el nuevo valor puede no estar clasificado
    if (isGroup(benchmark)) {
      setBenchmark(null)
      setPeers(null)
    }
  }
  const analysisActive = analyze && mode === 'price' && variant === 'full'

  const analysis = analysisState?.symbol === symbol ? analysisState : null
  const hasAnalysisData = analysis?.data != null

  // La vista actual, para el fallo que llega con la vista ya en «Contra índice»
  const modeRef = useRef(mode)
  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  // El análisis cargado se conserva al apagar: solo se pide si no hay datos de este valor
  useEffect(() => {
    if (!analyze || hasAnalysisData) return
    const ctl = new AbortController()
    fetchAnalysis(symbol)
      .then((data) => !ctl.signal.aborted && setAnalysisState({ symbol, data }))
      .catch((e) => {
        if (ctl.signal.aborted) return
        // En «Contra índice» el aviso ya no tiene sitio: no se guarda para que no reaparezca
        setAnalysisState(modeRef.current === 'bench' ? null : { symbol, error: (e as Error).message })
        setAnalyze(false)
      })
    return () => ctl.abort()
  }, [analyze, symbol, hasAnalysisData])

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // Las empresas del grupo solo se piden con un grupo elegido
    const req = isGroup(benchmark) ? fetchHistory(symbol, range, benchmark, peers ?? undefined) : fetchHistory(symbol, range, benchmark ?? undefined)
    req
      .then((d) => {
        if (!live) return
        setData(d)
        setDataPeers(isGroup(benchmark) ? peers : null)
        setError(null)
        // Los pares se bajan en segundo plano: se vuelve a pedir hasta que estén
        if (d.summary.peers_loading) timer = setTimeout(() => setRetry((n) => n + 1), POLL_MS)
      })
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [symbol, range, benchmark, peers, retry])

  // El rango esperado se pide cuando la gráfica ya está pintada y nunca la bloquea; un fallo o un estado
  // distinto de «ok» no pinta nada y no muestra error
  const rangeWanted = showRange && kind !== 'MUTUALFUND' && !isIntraday(range) && data?.points != null && data.symbol === symbol
  // Con el modelo entrenándose se vuelve a pedir cada RANGE_RETRY_MS mientras el efecto siga vivo;
  // un fallo guarda el estado «error» y no vuelve a pedir solo
  useEffect(() => {
    if (!rangeWanted) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      fetchRange(symbol)
        .then((r) => {
          if (!live) return
          setRangeState({ symbol, data: r })
          if (r.status === 'entrenando') timer = setTimeout(load, RANGE_RETRY_MS)
        })
        .catch(() => live && setRangeState({ symbol, failed: true }))
    }
    load()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [symbol, rangeWanted])

  // Al cambiar de valor se sigue viendo la gráfica anterior, atenuada, hasta que llegan los datos nuevos
  // (antes se quedaba en blanco y la línea se volvía a trazar entera)
  const current = data?.points ? data : null
  const stale = current != null && current.symbol !== symbol
  const loading = !current || stale || current.range !== range || (benchmark != null && current.benchmark.symbol !== benchmark) || (isGroup(benchmark) && peers !== dataPeers)

  // Con el análisis encendido la gráfica dibuja velas: una por semana en 2A y 5A y una por mes en 10A
  const grouping: 'daily' | 'weekly' | 'monthly' =
    !current || !analysisActive ? 'daily' : current.range === '10a' ? 'monthly' : current.range === '2a' || current.range === '5a' ? 'weekly' : 'daily'
  // Las medias son diarias muestreadas en cada vela: en semanal y mensual se dice «sesiones»
  const maSuffix = grouping === 'daily' ? '' : ' sesiones'

  const series = useMemo<Series[]>(() => {
    if (!current) return []
    const p = current.points
    if (mode === 'bench') {
      const group = isGroup(current.benchmark.symbol)
      return [
        { id: 'rel', label: current.symbol, color: 'var(--series-1)', values: p.map((d) => d.rel) },
        {
          id: 'bench',
          label: current.benchmark.name,
          color: 'var(--series-2)',
          values: p.map((d) => d.bench_rel),
          // La media del grupo va discontinua y con la franja de sus empresas centrales (p25 a p75)
          ...(group && { dash: '6 4', band: { low: p.map((d) => d.bench_low ?? null), high: p.map((d) => d.bench_high ?? null) } }),
        },
      ]
    }
    const out: Series[] = [{ id: 'close', label: 'Precio', badge: 'Precio', priority: 0, color: 'var(--series-1)', values: p.map((d) => d.close) }]
    if (showMa50) out.push({ id: 'ma50', label: `Media 50${maSuffix}`, badge: 'M50', priority: 3, color: 'var(--series-2)', values: p.map((d) => d.ma50), width: 1.5 })
    if (showMa200) out.push({ id: 'ma200', label: `Media 200${maSuffix}`, badge: 'M200', priority: 3, color: 'var(--series-3)', values: p.map((d) => d.ma200), width: 1.5 })
    if (showBoll) {
      // Una sola insignia para las bandas de Bollinger: la de la banda media
      out.push({ id: 'bb_upper', label: 'Bollinger sup.', badge: '', color: 'var(--series-4)', values: p.map((d) => d.bb_upper), width: 1 })
      out.push({ id: 'bb_mid', label: 'Bollinger med.', badge: 'Boll.', priority: 6, color: 'var(--series-4)', values: p.map((d) => d.bb_mid), width: 1, dash: '4 3' })
      out.push({ id: 'bb_lower', label: 'Bollinger inf.', badge: '', color: 'var(--series-4)', values: p.map((d) => d.bb_lower), width: 1 })
    }
    return out
  }, [current, mode, showMa50, showMa200, showBoll, maSuffix])

  // Fecha de cada marca llevada al rango dibujado (como hace la gráfica) para la columna «Marca» de la tabla
  const markerMonths = useMemo(() => {
    const first = current?.points[0]?.date
    const last = current?.points[current.points.length - 1]?.date
    if (!markers || !first || !last || stale) return []
    const dates = current.points.map((p) => p.date)
    return markers
      .filter((mk) => !markerOutside(mk, dates))
      // En 1D, 1S y 1M la tabla tiene una fila por punto: la marca va a la fila de su punto, no a todo el mes
      .map((mk) => {
        const d = dates[markerIndex(dates, mk.date)]
        return { label: mk.label, month: isIntraday(current.range) || current.range === '1m' ? d : d.slice(0, 7) }
      })
  }, [markers, current, stale])

  // Marcas estrictas cuya fecha cae fuera de la gráfica: no se pintan y se avisa
  const outsideMarkers = useMemo(() => {
    if (!markers || !current || stale || rangePicked) return []
    const dates = current.points.map((p) => p.date)
    return markers.filter((mk) => markerOutside(mk, dates))
  }, [markers, current, stale, rangePicked])

  const extraCols = useMemo(() => {
    const dash = (v: number | null, f: (n: number) => string) => (v == null ? DASH : f(v))
    const cols: { id: string; label: string; cell: (p: History['points'][number]) => string }[] = []
    if (mode !== 'price') return cols
    if (showVolume) cols.push({ id: 'volume', label: 'Volumen', cell: (p) => fmtCap(p.volume) })
    if (showRsi) cols.push({ id: 'rsi', label: 'RSI', cell: (p) => dash(p.rsi, (n) => num1.format(n)) })
    if (showMacd) {
      cols.push({ id: 'macd', label: 'MACD', cell: (p) => dash(p.macd, (n) => num2.format(n)) })
      cols.push({ id: 'macd_signal', label: 'Señal', cell: (p) => dash(p.macd_signal, (n) => num2.format(n)) })
    }
    return cols
  }, [mode, showVolume, showRsi, showMacd])

  const priceLabel = useMemo(() => {
    const unit = BAR[range] ? `barras de ${BAR[range]}` : 'sesiones'
    const on = [showMa50 && `media de 50 ${unit}`, showMa200 && `media de 200 ${unit}`, showBoll && 'bandas de Bollinger'].filter(Boolean) as string[]
    const list = on.length > 1 ? `${on.slice(0, -1).join(', ')} y ${on[on.length - 1]}` : on.join('')
    return `Precio de ${symbol}${list ? ` con ${list}` : ''}`
  }, [symbol, range, showMa50, showMa200, showBoll])

  const dates = useMemo(() => current?.points.map((p) => p.date) ?? [], [current])

  // Con el análisis encendido la gráfica dibuja velas; en 2A y 5A, una por semana y en 10A, una por mes (las series se alinean con la última sesión de cada una);
  // en 1D y 1S, una por barra de 5 o 30 minutos
  const chart = useMemo(() => {
    if (!current || !analysisActive) return { dates, series, candles: undefined as Candle[] | undefined, grouping }
    const p = current.points
    const groups: number[][] = []
    let lastKey = ''
    p.forEach((pt, i) => {
      const key = grouping === 'monthly' ? monthKey(pt.date) : grouping === 'weekly' ? weekKey(pt.date) : pt.date
      if (key !== lastKey) groups.push([])
      groups[groups.length - 1].push(i)
      lastKey = key
    })
    const candles = groups.map<Candle>((g) => {
      const pts = g.map((i) => p[i])
      const highs = pts.map((x) => x.high).filter((v): v is number => v != null)
      const lows = pts.map((x) => x.low).filter((v): v is number => v != null)
      return {
        open: pts.find((x) => x.open != null)?.open ?? null,
        high: highs.length ? Math.max(...highs) : null,
        low: lows.length ? Math.min(...lows) : null,
        close: pts[pts.length - 1].close,
      }
    })
    const lastIdx = groups.map((g) => g[g.length - 1])
    // Sin ninguna vela completa (un fondo) no se pasan velas: la gráfica sigue siendo la línea de precio
    const complete = hasCompleteCandle(candles)
    return {
      dates: lastIdx.map((i) => p[i].date),
      series: series.map((s) => ({ ...s, values: lastIdx.map((i) => s.values[i]) })),
      candles: complete ? candles : undefined,
      grouping,
    }
  }, [current, analysisActive, dates, series, grouping])

  // El abanico: solo en vista de precio, rangos diarios y con el estado «ok»
  const rangeData = rangeState?.symbol === symbol && rangeState.data?.status === 'ok' ? rangeState.data : null
  const staleInputs = rangeData?.model?.stale_inputs ?? 0
  const fan = useMemo(() => {
    // Con la gráfica agrupada (semanas o meses) los 20 días no caben como 20 velas: solo se pinta en la diaria (hasta 1 año)
    if (!showRange || mode !== 'price' || !current || stale || isIntraday(current.range) || LONG_RANGES.includes(current.range) || chart.grouping !== 'daily' || !rangeData?.fan?.length || rangeData.last_close == null) return null
    // Pegado al último punto de la gráfica: lo que no sea posterior a su fecha no se pinta (ninguna fecha repetida en el eje)
    const lastDate = chart.dates[chart.dates.length - 1]
    const f = rangeData.fan.filter((p) => p.date > lastDate)
    if (!f.length) return null
    const close = current.points[current.points.length - 1].close
    const base = chart.dates.length
    const pad = (at: number, vals: (number | null)[]) => [...Array.from({ length: base - 1 }, () => null), at, ...vals] as (number | null)[]
    // Solo el último cierre lleva valor: el abanico nace ahí y la línea de las franjas no se dibuja
    const anchor = pad(close, f.map(() => null))
    const lows80 = pad(close, f.map((p) => p.q10))
    const lows50 = pad(close, f.map((p) => p.q25))
    const fanSeries: Series[] = [
      { id: 'range80', label: 'Rango 80 %', color: 'var(--muted)', values: anchor, badge: '', quiet: true, bandOpacity: 0.12, band: { low: lows80, high: pad(close, f.map((p) => p.q90)) } },
      { id: 'range50', label: 'Rango 50 %', color: 'var(--muted)', values: anchor, badge: '', quiet: true, bandOpacity: 0.16, band: { low: lows50, high: pad(close, f.map((p) => p.q75)) } },
    ]
    // La «R» va en la sesión del abanico que recoge el anuncio; su rótulo lleva la fecha real del anuncio
    const e = rangeData.earnings
    const session = e ? rangeData.fan[e.session - 1]?.date : undefined
    const marks: Marker[] = e && session && session > lastDate ? [{ date: session, label: earningsLabel(e.date), kind: 'event' }] : []
    return { fanSeries, marks, dates: f.map((p) => p.date), lastIdx: base - 1 }
  }, [showRange, mode, current, stale, rangeData, chart.dates, chart.grouping])

  // La nota de por qué no hay abanico: solo con el conmutador marcado, en vista de precio, en rangos diarios o
  // largos, sin fondos y cuando ya ha llegado la primera respuesta (o su fallo)
  const rangeAnswer = rangeState?.symbol === symbol ? rangeState : null
  let rangeNote: string | null = null
  if (showRange && mode === 'price' && kind !== 'MUTUALFUND' && current && !stale && !isIntraday(current.range) && rangeAnswer) {
    if (LONG_RANGES.includes(current.range)) rangeNote = 'El rango esperado solo se pinta en la gráfica diaria (hasta 1 año).'
    else if (rangeAnswer.failed) rangeNote = RANGE_ERROR_NOTE
    else if (rangeAnswer.data && rangeAnswer.data.status !== 'ok') rangeNote = RANGE_NOTES[rangeAnswer.data.status]?.(rangeAnswer.data) ?? null
  }

  const chartDates = useMemo(() => (fan ? [...chart.dates, ...fan.dates] : chart.dates), [fan, chart.dates])
  const chartSeries = useMemo(
    () => (fan ? [...chart.series.map((s) => ({ ...s, values: [...s.values, ...fan.dates.map(() => null)] })), ...fan.fanSeries] : chart.series),
    [fan, chart.series],
  )
  const chartCandles = useMemo(
    () => (fan && chart.candles ? [...chart.candles, ...fan.dates.map<Candle>(() => ({ open: null, high: null, low: null, close: null }))] : chart.candles),
    [fan, chart.candles],
  )
  const chartMarkers = useMemo(() => {
    if (stale) return undefined
    return fan?.marks.length ? [...(markers ?? []), ...fan.marks] : markers
  }, [stale, markers, fan])
  // Los indicadores de debajo comparten el eje de fechas: se alargan con huecos
  const paneDates = useMemo(() => (fan ? [...dates, ...fan.dates] : dates), [fan, dates])
  const panePoints = useMemo<HistoryPoint[]>(
    () =>
      !current ? [] : fan ? [...current.points, ...fan.dates.map(gapPoint)] : current.points,
    [fan, current],
  )

  const tipExtra = useMemo(() => {
    if (!fan || !rangeData?.horizons?.length || rangeData.last_close == null) return undefined
    const close = rangeData.last_close
    const money = (v: number) => {
      try {
        return new Intl.NumberFormat('es-ES', { style: 'currency', currency: current?.currency ?? 'EUR' }).format(v)
      } catch {
        return num2.format(v)
      }
    }
    const span = (lo: number, hi: number) => `${signedPct(lo / close - 1)} a ${signedPct(hi / close - 1)} · ${money(lo)} a ${money(hi)}`
    // Con el cierre de los demás valores atrasado, el primer día del abanico ya no es «mañana»: se dice su fecha
    const firstDay = (rangeData.behind ?? 0) >= 1 ? rangeData.fan?.find((p) => p.step === 1)?.date : undefined
    const horizonLabel = (h: number) => (h === 1 && firstDay ? fanDay.format(new Date(`${firstDay}T00:00:00Z`)).replace(/[.,]/g, '') : (HORIZON_LABEL[h] ?? `${h} sesiones`))
    return (i: number) =>
      i <= fan.lastIdx ? null : (
        <div className="tip-range">
          <div className="tip-range-title">Rango en el que suele quedar</div>
          {rangeData.horizons!.map((h) => (
            <div key={h.h} className="tip-horizon">
              <span className="tip-h">{horizonLabel(h.h)}</span>
              <div className="tip-span"><span>80 %</span><strong>{span(h.q10, h.q90)}</strong></div>
              <div className="tip-span"><span>50 %</span><strong>{span(h.q25, h.q75)}</strong></div>
            </div>
          ))}
        </div>
      )
  }, [fan, rangeData, current])

  // Los niveles que se pintan: los cercanos al precio (y el más fuerte de un lado sin ninguno) salvo que se pidan todos
  const levelSplit = useMemo(() => (analysis?.data ? nearLevels(analysis.data.zones, analysis.data.summary.price) : null), [analysis])
  const hiddenLevels = analysisActive && levelSplit ? levelSplit.hidden : 0

  const overlays = useMemo<Overlay[] | undefined>(() => {
    const a = analysis?.data
    if (!analysisActive || !a || !levelSplit) return undefined
    const price = a.summary.price
    // La numeración S1…, R1… es la de todos los niveles, se pinten o no
    const levels = numberLevels(a.zones, price ?? NaN).labels
    const zones = showAllLevels ? a.zones : levelSplit.shown
    // La zona más fuerte de cada lado va con prioridad 2; el resto, con 4
    const strongest = (role: 'support' | 'resistance') =>
      zones.filter((z) => z.role === role).reduce<AnalysisZone | null>((best, z) => (best == null || z.strength > best.strength ? z : best), null)?.id
    const top = { support: strongest('support'), resistance: strongest('resistance') }
    const out: Overlay[] = zones.map((z) => {
      const name = z.role === 'support' ? 'Soporte' : 'Resistencia'
      const last = z.last_touch ? `, último toque ${shortMonthYear(z.last_touch)}` : ''
      return {
        kind: 'zone',
        id: z.id,
        low: z.low,
        high: z.high,
        role: z.role,
        strength: z.strength,
        badge: levels.get(z.id) ?? (z.role === 'support' ? 'S' : 'R'),
        title: `${name}, ${z.touches} ${z.touches === 1 ? 'toque' : 'toques'}${last}${zoneNotes(z)}`,
        priority: top[z.role] === z.id ? 2 : 4,
        // Borde más cercano al precio actual
        edgePrice: price != null && price > z.high ? z.high : price != null && price < z.low ? z.low : z.role === 'support' ? z.high : z.low,
      }
    })
    if (a.price_zone) {
      const z = a.price_zone
      out.push({ kind: 'zone', id: z.id, low: z.low, high: z.high, role: 'price', strength: 0, badge: null, title: `Zona del precio${z.touches >= 1 ? `, ${z.touches} ${z.touches === 1 ? 'toque' : 'toques'}` : ''}${extremeNote(z.extreme)}`, priority: 4, edgePrice: price ?? z.high })
    }
    a.patterns.forEach((pt, k) => {
      out.push({ kind: 'box', id: pt.id, start: pt.start, end: pt.end, low: pt.low, high: pt.high, number: k + 1, title: `${k + 1} · ${pt.label} (${pt.status})` })
      // Rectángulo y triángulo simétrico confirman al romper por cualquiera de los dos bordes: no hay anulación
      const both = pt.type === 'rectangle' || pt.type === 'triangle_sym'
      const priority = pt.status === 'anulado' ? 5 : 1
      if (pt.confirm != null) out.push({ kind: 'level', id: `${pt.id}:confirm`, value: pt.confirm, start: pt.end, badge: both ? 'Rupt. sup.' : 'Conf.', title: `${pt.label}: ${both ? 'ruptura superior' : 'confirmación'} (${pt.status})`, priority, style: 'confirm' })
      if (pt.invalidate != null) out.push({ kind: 'level', id: `${pt.id}:invalidate`, value: pt.invalidate, start: pt.end, badge: both ? 'Rupt. inf.' : 'Anul.', title: `${pt.label}: ${both ? 'ruptura inferior' : 'anulación'} (${pt.status})`, priority, style: 'invalidate' })
    })
    for (const g of a.gaps) out.push({ kind: 'gap', id: g.id, date: g.date, low: g.low, high: g.high })
    return out
  }, [analysis, analysisActive, levelSplit, showAllLevels])
  const rangeLong = RANGES.find((r) => r.id === range)!.long
  const format = mode === 'bench' ? (v: number) => num1.format(v) : (v: number) => num2.format(v)

  // Para la vista de tabla: un punto por mes (el último cierre de cada mes); en 1D, 1S y 1M, todos
  const shortRange = current != null && (isIntraday(current.range) || current.range === '1m')
  const monthly = useMemo(() => {
    if (!current) return []
    const pts = current.points
    if (shortRange) return [...pts].reverse()
    return pts.filter((p, i) => i === pts.length - 1 || p.date.slice(0, 7) !== pts[i + 1].date.slice(0, 7)).reverse()
  }, [current, shortRange])

  const analyzeLoading = analyze && !hasAnalysisData
  // Tras un fallo el análisis queda apagado, pero el panel sigue con el aviso
  const analysisFailed = !analyze && !!analysis?.error && mode === 'price' && variant === 'full'
  const showAnalysisPanel = analysisActive || analysisFailed

  return (
    <section className={embedded ? undefined : 'panel'} aria-label={`Gráfica de ${symbol}`}>
      <div className="panel-head">
        <div>
          {current && (
            <p className="panel-summary" style={stale ? { visibility: 'hidden' } : undefined}>
              <span className={current.summary.return >= 0 ? 'up' : 'down'}>{fmtPct(current.summary.return)}</span> {rangeLong}
              {current.summary.bench_return != null &&
                (isGroup(current.benchmark.symbol) ? (
                  <>
                    , frente a {fmtPct(current.summary.bench_return)} de media del grupo ({current.benchmark.name})
                    {current.summary.rank && <>; mejor que {current.summary.rank.better_than} de {current.summary.rank.of}</>}
                  </>
                ) : (
                  <>
                    , frente a {fmtPct(current.summary.bench_return)} del {current.benchmark.name}
                  </>
                ))}
            </p>
          )}
        </div>
        <div className="controls chart-controls">
          <div className="seg" role="group" aria-label="Qué mostrar">
            <button aria-pressed={mode === 'price'} onClick={() => setMode('price')}>Precio y medias</button>
            <button
              aria-pressed={mode === 'bench'}
              onClick={() => {
                if (analysis?.error) setAnalysisState(null)
                setMode('bench')
              }}
            >Contra índice</button>
            <SegPill />
          </div>
          <div className="seg" role="group" aria-label="Periodo">
            {RANGES.map((r) => (
              <button key={r.id} aria-pressed={range === r.id} onClick={() => {
                setRange(r.id)
                setRangePicked(true)
                // En rangos intradía no hay grupo: se vuelve al índice por defecto
                if (isIntraday(r.id) && isGroup(benchmark)) setBenchmark(null)
              }}>
                {r.label}
              </button>
            ))}
            <SegPill />
          </div>
          {current && (
            <label className="bench-select">
              <span className="visually-hidden">Índice de referencia</span>
              <select value={current.benchmark.symbol} onChange={(e) => setBenchmark(e.target.value)}>
                {current.benchmarks.map((b) => (
                  <option key={b.symbol} value={b.symbol}>{b.name}</option>
                ))}
              </select>
            </label>
          )}
          {current && isGroup(current.benchmark.symbol) && symbol.endsWith('.MC') && (
            <label className="bench-select">
              <span className="visually-hidden">Empresas del grupo</span>
              <select value={peers ?? 'ibex35'} onChange={(e) => setPeers(e.target.value as Peers)}>
                <option value="ibex35">Solo IBEX 35</option>
                <option value="both">IBEX 35 + S&amp;P 500</option>
              </select>
            </label>
          )}
        </div>
      </div>

      {error && <p className="banner" role="alert">No se ha podido cargar el histórico: {error}</p>}

      {current && !error ? (
        <div className={loading ? 'chart-area is-loading' : 'chart-area'}>
          <div className="analysis-layout">
          <div className="analysis-main">
          {showToggles && mode === 'price' && (
            <div className="pf-ma-toggles">
              <div className="ma-checks">
              {(
                [
                  ['MM50', showMa50, setShowMa50],
                  ['MM200', showMa200, setShowMa200],
                  ['Bollinger', showBoll, setShowBoll],
                  ['Volumen', showVolume, setShowVolume],
                  ['RSI', showRsi, setShowRsi],
                  ['MACD', showMacd, setShowMacd],
                  ['Rango esperado', showRange, setShowRange],
                ] as const
              ).map(([name, on, set]) => (
                <label key={name}>
                  <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
                  <span>{name}</span>
                </label>
              ))}
              </div>
              {variant === 'full' && mode === 'price' && (
                <button
                  type="button"
                  className="an-toggle"
                  aria-pressed={analyze}
                  aria-busy={analyzeLoading}
                  onClick={() => {
                    if (analysis?.error) setAnalysisState(null)
                    setHighlight(null)
                    setAnalyze(!analyze)
                  }}
                >
                  {analyzeLoading && <span className="an-spinner" aria-hidden="true"></span>}
                  {analyze ? 'Quitar análisis' : 'Analizar'}
                </button>
              )}
            </div>
          )}
          <ul className="legend">
            {series.map((s) =>
              s.id === 'close' && chart.candles ? (
                <li key={s.id}>
                  <span className="key-candle" aria-hidden="true" />
                  {chart.grouping === 'monthly' ? 'Velas mensuales' : chart.grouping === 'weekly' ? 'Velas semanales' : BAR[current.range] ? `Velas de ${BAR[current.range]}` : 'Velas diarias'}
                </li>
              ) : (
                <li key={s.id}>
                  <span className="key" style={{ background: s.color }} />
                  {s.label}
                </li>
              ),
            )}
            {fan && (
              <>
                <li><span className="key key-band" aria-hidden="true" />Rango 80 %</li>
                <li><span className="key key-band key-band-inner" aria-hidden="true" />Rango 50 %</li>
                <li className="legend-note">Rango en el que suele quedar el precio en 20 sesiones, no una previsión</li>
              </>
            )}
            {mode === 'bench' && <li className="legend-note">Base 100 al inicio del periodo</li>}
            {hiddenLevels > 0 && (
              <li>
                <button type="button" className="legend-btn" onClick={() => setShowAllLevels(!showAllLevels)}>
                  {showAllLevels ? 'Solo los cercanos' : `Ver todos los niveles (${hiddenLevels})`}
                </button>
              </li>
            )}
          </ul>
          <LineChart
            dates={chartDates}
            series={chartSeries}
            candles={chartCandles}
            overlays={overlays}
            highlight={highlight}
            onOverlayHover={(id) => setHighlight(id?.split(':')[0] ?? null)}
            onMargins={onMargins}
            format={format}
            baseline={mode === 'bench' ? 100 : undefined}
            markers={chartMarkers}
            tipExtra={tipExtra}
            height={variant === 'full' ? chartHeight : undefined}
            label={mode === 'bench' ? `${symbol} contra ${current.benchmark.name}, base 100` : priceLabel}
          />
          {mode === 'price' && !isIntraday(current.range) && (
            <p className="chart-note">Precios sin ajustar por dividendos, como en Investing. La rentabilidad del periodo sí los incluye.</p>
          )}
          {current.offline && current.stored_until && !stale && (
            <p className="chart-note">Sin conexión con Yahoo: precios guardados hasta el {storedDay.format(new Date(`${current.stored_until}T00:00:00Z`))}.</p>
          )}
          {mode === 'bench' && isGroup(current.benchmark.symbol) && current.summary.few_peers && (
            <p className="chart-note">Pocas empresas en el grupo: la franja dice poco.</p>
          )}
          {fan && rangeData?.dividend && (
            <p className="chart-note">Incluye el dividendo previsto del {dayUtc(rangeData.dividend.date)} ({fmtMoney(rangeData.dividend.amount, current.currency)}), estimado con el último pagado.</p>
          )}
          {fan && rangeData?.extrapolated && <p className="chart-note">extrapolado: este valor no está entre los que entrenan el modelo</p>}
          {/* Una sola región montada y vacía de antemano: el lector de pantalla anuncia lo que llega del rango esperado */}
          {showRange && mode === 'price' && kind !== 'MUTUALFUND' && !isIntraday(current.range) && (
            <div role="status">
              {fan && rangeData && (rangeData.behind ?? 0) >= 1 && (
                <p className="chart-note">Rango esperado calculado con el cierre del {dayUtc(rangeData.as_of)}: los demás valores se actualizan por la noche.</p>
              )}
              {fan && rangeData?.model?.stale && (
                <p className="chart-note">Rango esperado: el modelo es del {dayUtc(rangeData.model.trained)} y la tarea nocturna no lo ha renovado.</p>
              )}
              {fan && staleInputs > 0 && (
                <p className="chart-note">Rango esperado: el modelo se entrenó con precios sin actualizar de {staleInputs} {staleInputs === 1 ? 'valor' : 'valores'}.</p>
              )}
              {rangeNote && <p className="chart-note">{rangeNote}</p>}
            </div>
          )}
          {outsideMarkers.map((mk) => (
            <p key={`${mk.label}-${mk.date}`} className="chart-note">La {mk.label.toLowerCase()} del {dayUtc(mk.date)} queda fuera del rango de la gráfica.</p>
          ))}
          {mode === 'price' && showVolume && <IndicatorPane dates={paneDates} kind="volume" points={panePoints} label="Volumen" margins={margins ?? undefined} />}
          {mode === 'price' && showRsi && <IndicatorPane dates={paneDates} kind="rsi" points={panePoints} label="RSI" barUnit={isIntraday(current.range) ? 'velas' : 'sesiones'} margins={margins ?? undefined} />}
          {mode === 'price' && showMacd && <IndicatorPane dates={paneDates} kind="macd" points={panePoints} label="MACD" margins={margins ?? undefined} />}
          <details className="data-table">
            <summary>Ver los datos en tabla</summary>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{current && isIntraday(current.range) ? 'Hora' : shortRange ? 'Sesión' : 'Cierre de mes'}</th>
                    {series.map((s) => <th key={s.id} scope="col">{s.label}</th>)}
                    {extraCols.map((c) => <th key={c.id} scope="col">{c.label}</th>)}
                    {markerMonths.length > 0 && <th scope="col">Marca</th>}
                  </tr>
                </thead>
                <tbody>
                  {monthly.map((p) => {
                    const i = current.points.indexOf(p)
                    return (
                      <tr key={p.date}>
                        <th scope="row">{pointDate(p.date)}</th>
                        {series.map((s) => <td key={s.id} className="num">{s.values[i] == null ? '–' : format(s.values[i]!)}</td>)}
                        {extraCols.map((c) => <td key={c.id} className="num">{c.cell(p)}</td>)}
                        {markerMonths.length > 0 && (
                          <td>{markerMonths.filter((mk) => mk.month === (shortRange ? p.date : p.date.slice(0, 7))).map((mk) => mk.label).join(', ')}</td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </details>
          </div>
          {showAnalysisPanel &&
            (analysisActive && analysis?.data ? (
              <AnalysisPanel data={analysis.data} highlight={highlight} onHover={setHighlight} />
            ) : (
              <aside className="analysis-panel analysis-notice" aria-label="Resumen del análisis">
                {analysis?.error ? (
                  <p className="banner" role="alert">No se ha podido cargar el análisis: {analysis.error}</p>
                ) : (
                  <p role="status">Calculando el análisis…</p>
                )}
              </aside>
            ))}
          </div>
        </div>
      ) : (
        !error && <div className="chart-skeleton" aria-label="Cargando histórico" />
      )}
    </section>
  )
}
