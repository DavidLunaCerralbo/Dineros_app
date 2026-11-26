import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Backtest from './Backtest'
import { flushSync } from 'react-dom'
import { useRoute } from './useRoute'

// El buscador de símbolos lleva su propio role="status" siempre montado (vacío): el aviso vivo es el que tiene texto
const liveStatus = () => screen.getAllByRole('status').find((el) => el.textContent) as HTMLElement
import type { CaseRow, Definition, HorizonResult, Run, RunResult, Saved, SavedFull } from './backtestApi'

// Intl pone espacios duros; el DOM de las pruebas los normaliza a espacios normales
const sp = (s: string | null) => (s ?? '').replace(/ /g, ' ')

type Call = { method: string; url: string; body: any; keepalive?: boolean }
let calls: Call[]

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status })
}

// handlers por «MÉTODO ruta»; el resto de rutas devuelve 500
function mockApi(handlers: Record<string, (body: any) => Response | Promise<Response>>) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      const path = String(url).split('?')[0]
      calls.push({ method, url: String(url), body, keepalive: init?.keepalive })
      const h = handlers[`${method} ${path}`]
      return h ? h(body) : json({ error: 'sin simular' }, 500)
    }),
  )
}

const callsTo = (method: string, url: string) => calls.filter((c) => c.method === method && c.url.split('?')[0] === url)

const random = { n: 4980, mean: 0.015, median: 0.013, pct_positive: 0.601, p10: -0.06, p25: -0.024, p75: 0.052, p90: 0.09, min: -0.35, max: 0.4 }
const horizon = (days: number, over: Partial<HorizonResult> = {}): HorizonResult => ({
  days, n: 143, mean: 0.018, median: 0.012, pct_positive: 0.58, p10: -0.061, p25: -0.021, p75: 0.05, p90: 0.094, min: -0.31, max: 0.42,
  edge: 0.003, edge_low: 0.001, edge_high: 0.006, distinct: true, random, verdict: 'wins', holds: 'unknown', ...over,
})
const aapl: CaseRow = { symbol: 'AAPL', date: '2020-03-12', price: 62.06, returns: { '1': -0.02, '5': 0.041, '20': 0.083 } }

function result(over: Partial<RunResult> = {}): RunResult {
  return {
    symbols_ok: 2, symbols_missing: [], used_universes: [], data_until: '2026-11-04', start: '2016-11-05', end: '2026-11-04',
    horizons: [horizon(1), horizon(5), horizon(20)],
    by_symbol: [{ symbol: 'AAPL', n: 70, means: { '1': 0.002, '5': 0.01, '20': 0.021 }, random_means: { '1': 0.001, '5': 0.008, '20': 0.012 } }],
    cases_total: 1, cases: [aapl], min_cases: 30, min_blocks: 20, ...over,
  }
}

const emptyHorizon = (days: number) =>
  horizon(days, { n: 0, mean: null, median: null, pct_positive: null, p10: null, p25: null, p75: null, p90: null, min: null, max: null, edge: null, edge_low: null, edge_high: null, distinct: false, verdict: 'few' })

function runOf(id: number, over: Partial<Run> = {}): Run {
  return {
    id, status: 'done', progress: { done: 2, total: 2, stage: 'calculando' }, error: '',
    definition: {} as Run['definition'], result: result(), ...over,
  }
}

const base = {
  'GET /api/backtests/saved/': () => json([]),
  'GET /api/metrics/': () => json([{ symbol: 'NVDA' }, { symbol: 'KO' }]),
  'GET /api/portfolio/': () =>
    json({ positions: [{ symbol: 'AAPL', source: 'YAHOO' }, { symbol: 'FOO', source: 'MANUAL' }, { symbol: '', source: 'YAHOO' }] }),
}

const stored: Saved = {
  id: 3, name: 'Caídas MSFT', watched: false, updated_at: '2026-11-05T15:00:00Z', note: '', tested_at: '2026-11-05T15:00:00Z',
  summary: { days: 20, n: 143, edge: 0.003, edge_low: 0.001, edge_high: 0.006, distinct: true, cases_total: 1, start: '2016-11-05', end: '2026-11-04', used_universes: [], verdict: 'wins', holds: 'unknown' },
  definition: {
    symbols: ['MSFT'], universes: ['sp500'], start: null, end: null, horizons: [1, 20], cost: 0.002, cooldown: 3,
    groups: [[{ type: 'rsi', side: 'below', threshold: 30 }]],
  },
}
const full: SavedFull = { ...stored, result: result() }
const withStored = () => ({
  'GET /api/backtests/saved/': () => json([stored]),
  'GET /api/backtests/saved/3/': () => json(full),
})

function setup(handlers: Record<string, (body: any) => Response | Promise<Response>> = {}, props: Partial<Parameters<typeof Backtest>[0]> = {}) {
  mockApi({ ...base, ...handlers })
  const onOpenCase = vi.fn()
  const onTestChange = vi.fn()
  const user = userEvent.setup({ advanceTimers: (ms) => { if (vi.isFakeTimers()) vi.advanceTimersByTime(ms) } })
  const view = render(<Backtest onOpenCase={onOpenCase} testId={null} onTestChange={onTestChange} active {...props} />)
  return { user, onOpenCase, onTestChange, ...view }
}

const select = (user: ReturnType<typeof userEvent.setup>, row: number, option: string) =>
  user.selectOptions(screen.getAllByLabelText('Condición')[row], option)

const newTestButton = () => screen.queryByRole('button', { name: 'Investigar nueva prueba' })

// Pruebas abre en la colección: este paso entra a investigar con el montaje vacío
async function enter(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Investigar nueva prueba' }))
}

async function addSymbol(user: ReturnType<typeof userEvent.setup>, symbol: string) {
  if (newTestButton()) await enter(user)
  await user.type(screen.getByLabelText('Añadir símbolo'), `${symbol}{Enter}`)
}

async function fillMinimal(user: ReturnType<typeof userEvent.setup>) {
  await addSymbol(user, 'AAPL')
  await select(user, 0, 'Sube más de')
}

// Con resultado el constructor está plegado: este paso lo despliega para editar el montaje
const unfold = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Cambiar condición' }))

const probar = () => screen.getByRole('button', { name: 'Probar' })

// Lanza una prueba cuyo POST ya devuelve la ejecución terminada con ese resultado
async function runWith(res: RunResult) {
  const { user, ...rest } = setup({ 'POST /api/backtests/runs/': () => json(runOf(1, { result: res }), 201) })
  await fillMinimal(user)
  await user.click(probar())
  await screen.findByRole('table', { name: 'Resumen por plazo' })
  return { user, ...rest }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})
afterEach(() => {
  vi.useRealTimers()
})

// La dirección real (useRoute): al anunciar una prueba, la URL cambia por el carril síncrono de useSyncExternalStore.
// `flushSync` pinta ese cambio de inmediato, como el navegador. Con React 19 el carril por defecto se pinta junto al
// síncrono (el efecto ve `current` ya al día), así que estas pruebas guardan el comportamiento: no hay carrera que forzar
function Routed() {
  const { route, go } = useRoute()
  return <Backtest onOpenCase={vi.fn()} testId={route.testId} onTestChange={(id, mode) => flushSync(() => go({ tab: 'tests', testId: id, ficha: null }, mode))} active />
}

describe('Backtest con la dirección real', () => {
  beforeEach(() => { window.location.hash = '#/pruebas' })
  afterEach(() => { window.location.hash = '' })

  it('guardar una prueba nueva no la reabre ni pregunta por descartar', async () => {
    mockApi({
      ...base,
      'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201),
      'POST /api/backtests/saved/': (b) => json({ ...full, id: 9, name: b.name, note: b.note }, 201),
      'GET /api/backtests/saved/9/': () => json({ ...full, id: 9 }),
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = userEvent.setup()
    render(<Routed />)
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.type(screen.getByLabelText('Nombre de la prueba'), 'Mi prueba')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await screen.findByRole('button', { name: 'Borrar' })
    expect(window.location.hash).toBe('#/pruebas/9')
    expect(confirm).not.toHaveBeenCalled()
    expect(callsTo('GET', '/api/backtests/saved/9/')).toHaveLength(0)
  })

  it('abrir una guardada desde la colección pide getSaved una sola vez', async () => {
    mockApi(withStored())
    const user = userEvent.setup()
    render(<Routed />)
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(window.location.hash).toBe('#/pruebas/3')
    expect(callsTo('GET', '/api/backtests/saved/3/')).toHaveLength(1)
  })
})

describe('Backtest', () => {
  it('run_disabled_until_symbols_and_condition', async () => {
    const { user } = setup()
    await enter(user)
    expect(probar()).toBeDisabled()
    expect(screen.getByText(/falta/i).textContent).toMatch(/acción/)
    expect(screen.getByText(/falta/i).textContent).toMatch(/condición/)

    await addSymbol(user, 'AAPL')
    expect(probar()).toBeDisabled()
    expect(screen.getByText(/falta/i).textContent).not.toMatch(/acción/)
    expect(screen.getByText(/falta/i).textContent).toMatch(/condición/)

    await select(user, 0, 'Sube más de')
    expect(probar()).toBeEnabled()
    expect(screen.queryByText(/falta/i)).toBeNull()
  })

  it('builds_definition_from_ui', async () => {
    const { user } = setup({ 'POST /api/backtests/runs/': () => json(runOf(1, { status: 'running', result: null }), 201) })
    await addSymbol(user, 'aapl')
    await addSymbol(user, 'MSFT')
    await select(user, 0, 'Cae más de')
    await user.click(screen.getByRole('button', { name: '+ Añadir alternativa (o)' }))
    await select(user, 1, 'Toca la media')
    await user.click(probar())
    await waitFor(() => expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(1))
    const body = callsTo('POST', '/api/backtests/runs/')[0].body
    expect(body).toEqual({
      symbols: ['AAPL', 'MSFT'],
      universes: [],
      start: null, // las fechas por defecto viajan como null
      end: null,
      horizons: [1, 5, 10, 20, 60, 120, 250],
      cost: 0.002,
      cooldown: 5,
      holdout_years: 3,
      groups: [[{ type: 'drop_pct', pct: 0.05, sessions: 5 }], [{ type: 'touch_ma', ma: 50 }]],
    })
  })

  it('edits_params_and_joins_with_and', async () => {
    const { user } = setup({ 'POST /api/backtests/runs/': () => json(runOf(1, { status: 'running', result: null }), 201) })
    await addSymbol(user, 'AAPL')
    await select(user, 0, 'RSI(14)')
    await user.click(screen.getByRole('button', { name: '+ Añadir condición (y)' }))
    await select(user, 1, 'Volumen mayor de')
    const umbral = screen.getByLabelText('Umbral')
    await user.clear(umbral)
    await user.type(umbral, '25')
    await user.click(screen.getByText('Cambiar'))
    const cost = screen.getByLabelText('Comisión (%)')
    await user.clear(cost)
    await user.type(cost, '0,5')
    await user.click(probar())
    await waitFor(() => expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(1))
    const body = callsTo('POST', '/api/backtests/runs/')[0].body
    expect(body.groups).toEqual([[{ type: 'rsi', side: 'below', threshold: 25 }, { type: 'rel_volume', mult: 2 }]])
    expect(body.cost).toBe(0.005)
    // quitar una condición
    expect(screen.getAllByRole('button', { name: 'Quitar condición' })).toHaveLength(2)
  })

  it('adds_watchlist_portfolio_and_index', async () => {
    const { user } = setup({ 'POST /api/backtests/runs/': () => json(runOf(1, { status: 'running', result: null }), 201) })
    await enter(user)
    await user.click(screen.getByRole('button', { name: 'Mi lista' }))
    await screen.findByText('NVDA')
    expect(screen.getByText('KO')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mi cartera' }))
    await screen.findByText('AAPL')
    expect(screen.queryByText('FOO')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'IBEX 35' }))
    expect(screen.getByText(/3 acciones/)).toBeInTheDocument()
    await select(user, 0, 'Sube más de')
    await user.click(probar())
    await waitFor(() => expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(1))
    const body = callsTo('POST', '/api/backtests/runs/')[0].body
    expect(body.symbols).toEqual(['NVDA', 'KO', 'AAPL'])
    expect(body.universes).toEqual(['ibex35'])
  })

  it('polls_progress_then_shows_result', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const polls = [
      runOf(7, { status: 'running', result: null, progress: { done: 120, total: 503, stage: 'descargando' } }),
      runOf(7, { status: 'running', result: null, progress: { done: 0, total: 0, stage: 'calculando' } }),
      runOf(7),
    ]
    const { user } = setup({
      'POST /api/backtests/runs/': () => json(runOf(7, { status: 'running', result: null, progress: { done: 0, total: 503, stage: 'descargando' } }), 201),
      'GET /api/backtests/runs/7/': () => json(polls.shift()),
    })
    await fillMinimal(user)
    await user.click(probar())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(sp(liveStatus().textContent)).toMatch(/Descargando precios 120\/503/)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(liveStatus().textContent).toMatch(/Calculando…/)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    const chart = screen.getByRole('img', { name: /Ventaja frente al azar/ })
    expect(chart.querySelectorAll('g[data-edge-row]')).toHaveLength(3)
    expect(screen.getByRole('table', { name: 'Resumen por plazo' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Casos' })).toBeInTheDocument()
    // la definición de estas ejecuciones simuladas no es la del montaje, y su aviso también es un status
    expect(screen.queryByText(/Calculando|Descargando|Preparando/)).toBeNull()
  })

  it('muestra el progreso del cálculo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({
      'POST /api/backtests/runs/': () => json(runOf(7, { status: 'running', result: null, progress: { done: 0, total: 0, stage: 'descargando' } }), 201),
      'GET /api/backtests/runs/7/': () => json(runOf(7, { status: 'running', result: null, progress: { done: 120, total: 503, stage: 'calculando' } })),
    })
    await fillMinimal(user)
    await user.click(probar())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    const status = liveStatus()
    expect(sp(status.textContent)).toMatch(/Calculando 120 de 503…/)
    const fill = status.querySelector('.bt-bar > span') as HTMLElement
    expect(fill).not.toBeNull()
    expect(parseFloat(fill.style.width)).toBeCloseTo(23.86, 1)
  })

  it('new_run_replaces_old_poll', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let release!: (r: Response) => void
    const late = new Promise<Response>((res) => {
      release = res
    })
    let posts = 0
    const { user } = setup({
      'POST /api/backtests/runs/': () => json(runOf(++posts, { status: 'running', result: null }), 201),
      'GET /api/backtests/runs/1/': () => late,
      'GET /api/backtests/runs/2/': () => json(runOf(2, { result: result({ horizons: [horizon(20, { n: 77 })] }) })),
    })
    await fillMinimal(user)
    await user.click(probar())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(callsTo('GET', '/api/backtests/runs/1/')).toHaveLength(1)
    await user.click(probar())
    expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(2)
    // la respuesta de la primera llega tarde, ya terminada
    await act(async () => {
      release(json(runOf(1, { result: result({ horizons: [horizon(20, { n: 143 })] }) })))
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.queryByRole('table', { name: 'Resumen por plazo' })).toBeNull()
    expect(liveStatus()).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    const summary = screen.getByRole('table', { name: 'Resumen por plazo' })
    expect(within(summary).getByText('77')).toBeInTheDocument()
    expect(within(summary).queryByText('143')).toBeNull()
    expect(callsTo('GET', '/api/backtests/runs/1/')).toHaveLength(1)
  })

  it('stale_after_edit', async () => {
    const { user } = setup({ 'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201) })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await unfold(user)
    const aviso = 'Has cambiado la prueba: el resultado es de la anterior.'
    expect(screen.queryByText(aviso)).toBeNull()
    const pct = document.querySelector('.bt-num') as HTMLInputElement
    const original = pct.value
    await user.clear(pct)
    await user.type(pct, '9')
    expect(screen.getByText(aviso)).toBeInTheDocument()
    expect(document.querySelector('.bt-stale')).not.toBeNull()
    await user.clear(pct)
    await user.type(pct, original)
    expect(screen.queryByText(aviso)).toBeNull()
    expect(document.querySelector('.bt-stale')).toBeNull()
    await user.clear(pct)
    await user.type(pct, '9')
    await user.click(screen.getByRole('button', { name: 'Probar de nuevo' }))
    await waitFor(() => expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(2))
  })

  it('poll_tolerates_three_network_errors', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let fails = 2
    const { user } = setup({
      'POST /api/backtests/runs/': () => json(runOf(3, { status: 'running', result: null }), 201),
      'GET /api/backtests/runs/3/': () => (fails-- > 0 ? Promise.reject(new TypeError('red')) : json(runOf(3))),
    })
    await fillMinimal(user)
    await user.click(probar())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000 + 1000 + 2000 + 10)
    })
    expect(screen.getByRole('table', { name: 'Resumen por plazo' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('poll_gives_up_after_four_network_errors', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({
      'POST /api/backtests/runs/': () => json(runOf(4, { status: 'running', result: null }), 201),
      'GET /api/backtests/runs/4/': () => Promise.reject(new TypeError('sin red')),
    })
    await fillMinimal(user)
    await user.click(probar())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000 + 1000 + 2000 + 4000 + 10)
    })
    expect(screen.getByRole('alert').textContent).toMatch(/sin red/)
    expect(callsTo('GET', '/api/backtests/runs/4/')).toHaveLength(4)
  })

  it('clears_previous_result_on_run', async () => {
    let release!: (r: Response) => void
    const { user } = setup({ 'POST /api/backtests/runs/': () => json(runOf(1), 201) })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    mockApi({ ...base, 'POST /api/backtests/runs/': () => new Promise<Response>((res) => { release = res }) })
    await unfold(user)
    await user.click(screen.getByRole('button', { name: 'Probar' }))
    expect(screen.queryByRole('table', { name: 'Resumen por plazo' })).toBeNull()
    await act(async () => {
      release(json(runOf(2, { status: 'running', result: null }), 201))
    })
  })

  it('run_button_disabled_while_posting', async () => {
    let release!: (r: Response) => void
    const { user } = setup({ 'POST /api/backtests/runs/': () => new Promise<Response>((res) => { release = res }) })
    await fillMinimal(user)
    await user.dblClick(probar())
    expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Probando…' })).toBeDisabled()
    await act(async () => {
      release(json(runOf(1), 201))
    })
    // Terminada la prueba, el constructor se pliega y el botón de desplegarlo queda a mano
    expect(screen.getByRole('button', { name: 'Cambiar condición' })).toBeEnabled()
  })

  it('shows_warnings', async () => {
    const fixed1 = 'Resultado pasado, no promesa. La app no recomienda comprar ni vender.'
    const fixed2 = 'Si pruebas muchas variantes hasta que una salga bien, lo más probable es que hayas encontrado ruido.'
    const index = 'Se usa la composición de hoy del índice: faltan las empresas que salieron, y eso mejora el resultado.'
    const few = 'Pocos casos: el resultado puede ser casualidad.'
    const same = 'No se distingue del azar.'
    const noneOf = [index, few, same]

    const first = await runWith(result())
    expect(screen.getByText(fixed1)).toBeInTheDocument()
    expect(screen.getByText(fixed2)).toBeInTheDocument()
    for (const t of noneOf) expect(screen.queryByText(t)).toBeNull()
    expect(screen.queryByText(/Sin datos de/)).toBeNull()
    first.unmount()

    const second = await runWith(result({ used_universes: ['ibex35'] }))
    expect(screen.getByText(index)).toBeInTheDocument()
    expect(screen.queryByText(few)).toBeNull()
    second.unmount()

    const third = await runWith(result({ horizons: [horizon(20, { n: 12, distinct: false, verdict: 'few' })], symbols_missing: ['ZZZ', 'QQQ'] }))
    expect(screen.getByText(few)).toBeInTheDocument()
    expect(screen.queryByText(same)).toBeNull()
    expect(screen.getByText('Sin datos de: ZZZ, QQQ')).toBeInTheDocument()
    expect(screen.getByText(fixed1)).toBeInTheDocument()
    third.unmount()
  })

  it('shows_no_cases_message', async () => {
    await runWith(result({ horizons: [emptyHorizon(1), emptyHorizon(5), emptyHorizon(20)], by_symbol: [], cases_total: 0, cases: [] }))
    expect(screen.getByText('La condición no se cumplió ninguna vez en el periodo')).toBeInTheDocument()
    const chart = screen.getByRole('img', { name: /Ventaja frente al azar/ })
    expect(chart.querySelectorAll('[data-bar]')).toHaveLength(0)
    expect(screen.queryByRole('table', { name: 'Casos' })).toBeNull()
    expect(screen.queryByText('No se distingue del azar.')).toBeNull()
    expect(screen.queryByText(/Pocos casos/)).toBeNull()
  })

  it('null_data_until_never_paints_1970', async () => {
    await runWith(result({ symbols_ok: 0, data_until: null, horizons: [emptyHorizon(1), emptyHorizon(5), emptyHorizon(20)], by_symbol: [], cases_total: 0, cases: [] }))
    expect(screen.queryByText(/1970/)).toBeNull()
    expect(screen.getByText(/Datos hasta el —/)).toBeInTheDocument()
  })

  it('nulls_render_dash', async () => {
    const nullCase: CaseRow = { symbol: 'MSFT', date: '2026-10-30', price: 410.5, returns: { '1': null, '5': null, '20': null } }
    await runWith(result({
      horizons: [emptyHorizon(1), emptyHorizon(5), emptyHorizon(20)],
      by_symbol: [{ symbol: 'MSFT', n: 1, means: { '1': null, '5': null, '20': null }, random_means: { '1': null, '5': null, '20': null } }],
      cases_total: 1, cases: [nullCase],
    }))
    const row = within(screen.getByRole('table', { name: 'Casos' })).getByText('MSFT').closest('tr')!
    expect(within(row).getAllByText('—')).toHaveLength(3)
    const summaryRow = within(screen.getByRole('table', { name: 'Resumen por plazo' })).getAllByRole('row')[1]
    expect(summaryRow.textContent).toContain('—')
    expect(summaryRow.textContent).not.toMatch(/\b0,0\b|\+0|\b0 %/)
    const by = within(screen.getByRole('table', { name: 'Desglose por acción' })).getAllByRole('row')[1]
    expect(within(by).getAllByText('—').length).toBeGreaterThan(0)
  })

  it('case row passes its symbol button', async () => {
    const { user, onOpenCase } = await runWith(result())
    const row = within(screen.getByRole('table', { name: 'Casos' })).getByText('AAPL').closest('tr')!
    await user.click(within(row).getByRole('button', { name: /AAPL/ }))
    expect(onOpenCase.mock.calls[0][2]).toBe(row.querySelector('button.sym'))
  })

  it('case_row_opens_company', async () => {
    const { user, onOpenCase } = await runWith(result())
    const row = within(screen.getByRole('table', { name: 'Casos' })).getByText('AAPL').closest('tr')!
    await user.click(within(row).getByText(/62,06/))
    expect(onOpenCase).not.toHaveBeenCalled()
    await user.click(within(row).getByRole('button', { name: /AAPL/ }))
    expect(onOpenCase).toHaveBeenCalledWith('AAPL', '2020-03-12', expect.anything())
    expect(onOpenCase).toHaveBeenCalledTimes(1)
  })

  it('table_shows_20_then_100_more', async () => {
    const many: CaseRow[] = Array.from({ length: 250 }, (_, i) => ({
      symbol: 'AAPL', date: `2020-01-${String((i % 28) + 1).padStart(2, '0')}`, price: 100 + i, returns: { '1': 0.01, '5': 0.02, '20': 0.03 },
    }))
    const { user } = await runWith(result({ cases: many, cases_total: 250 }))
    const rows = () => within(screen.getByRole('table', { name: 'Casos' })).getAllByRole('row').length - 1
    expect(rows()).toBe(20)
    await user.click(screen.getByRole('button', { name: 'Ver 100 más (230 restantes)' }))
    expect(rows()).toBe(120)
  })

  it('sorts_cases_by_column', async () => {
    const cases: CaseRow[] = [
      { symbol: 'AAPL', date: '2020-03-12', price: 50, returns: { '1': 0.01, '5': 0.01, '20': 0.01 } },
      { symbol: 'MSFT', date: '2020-03-11', price: 30, returns: { '1': 0.01, '5': 0.01, '20': 0.01 } },
    ]
    const { user } = await runWith(result({ cases, cases_total: 2 }))
    const table = () => screen.getByRole('table', { name: 'Casos' })
    const first = () => within(table()).getAllByRole('row')[1].textContent
    expect(first()).toContain('AAPL')
    await user.click(within(table()).getByRole('button', { name: /Precio/ }))
    expect(first()).toContain('AAPL') // primero de mayor a menor
    await user.click(within(table()).getByRole('button', { name: /Precio/ }))
    expect(first()).toContain('MSFT')
  })

  it('opens_on_collection', async () => {
    setup({ 'GET /api/backtests/saved/': () => json([stored]) })
    expect(await screen.findByRole('button', { name: 'Caídas MSFT' })).toBeInTheDocument()
    expect(newTestButton()).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Probar' })).toBeNull()
  })

  it('«Resultado del» da el día local: 23:30Z en Madrid es el día siguiente', async () => {
    const prev = process.env.TZ
    process.env.TZ = 'Europe/Madrid'
    try {
      const late = { ...full, tested_at: '2026-11-10T23:30:00Z' }
      const { user } = setup({ 'GET /api/backtests/saved/': () => json([late]), 'GET /api/backtests/saved/3/': () => json(late) })
      await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
      await screen.findByRole('table', { name: 'Resumen por plazo' })
      expect(sp(document.body.textContent)).toMatch(/Resultado del 11 nov 2026/)
    } finally {
      if (prev === undefined) delete process.env.TZ
      else process.env.TZ = prev
    }
  })

  it('new_test_opens_empty_investigate', async () => {
    const { user } = setup({ 'GET /api/backtests/saved/': () => json([stored]) })
    await enter(user)
    expect(probar()).toBeDisabled()
    expect(screen.getByRole('button', { name: '← Pruebas guardadas' })).toBeInTheDocument()
    expect(newTestButton()).toBeNull()
    expect(screen.queryByRole('button', { name: /^Quitar [A-Z0-9&]/ })).toBeNull()
  })

  it('open_saved_shows_saved_result', async () => {
    const { user } = setup(withStored())
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(callsTo('GET', '/api/backtests/saved/3/')).toHaveLength(1)
    expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(0)
    expect(sp(document.body.textContent)).toMatch(/Resultado del 5 nov 2026/)
    await unfold(user)
    expect(screen.getByRole('button', { name: 'Quitar MSFT' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Quitar S&P 500' })).toBeInTheDocument()
    expect((screen.getAllByLabelText('Condición')[0] as HTMLSelectElement).value).toBe('rsi')
    expect(screen.getByLabelText('Nombre de la prueba')).toHaveValue('Caídas MSFT')
    expect(screen.queryByText('Has cambiado la prueba: el resultado es de la anterior.')).toBeNull()
  })

  it('back_keeps_investigation', async () => {
    const { user } = setup({
      ...withStored(),
      'POST /api/backtests/runs/': () => json(runOf(1, { status: 'running', result: null }), 201),
    })
    await fillMinimal(user)
    await user.click(probar())
    await waitFor(() => expect(liveStatus()).toBeTruthy())
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    expect(liveStatus().textContent).toMatch(/Hay una prueba calculándose\./)
    await user.click(screen.getByRole('button', { name: 'Ver' }))
    expect(screen.getByRole('button', { name: 'Quitar AAPL' })).toBeInTheDocument()
    expect(liveStatus().textContent).toMatch(/Descargando|Calculando|Preparando/)
  })

  it('back_and_reopen_same_saved_keeps_edits', async () => {
    const { user } = setup(withStored())
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await unfold(user)
    await addSymbol(user, 'AAPL')
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    await user.click(screen.getByRole('button', { name: 'Caídas MSFT' }))
    expect(screen.getByRole('button', { name: 'Quitar AAPL' })).toBeInTheDocument()
    expect(callsTo('GET', '/api/backtests/saved/3/')).toHaveLength(1)
  })

  it('save_new_from_run', async () => {
    let runDefinition: Definition | undefined
    const { user } = setup({
      'POST /api/backtests/runs/': (body) => { runDefinition = body; return json(runOf(1, { definition: body }), 201) },
      // lo guardado es el montaje de la ejecución
      'POST /api/backtests/saved/': (b) => json({ ...full, id: 9, name: b.name, note: b.note, definition: runDefinition }, 201),
    })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.type(screen.getByLabelText('Nombre de la prueba'), 'Mi prueba')
    await user.type(screen.getByLabelText('Tus conclusiones'), 'Mejor en bancos')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(callsTo('POST', '/api/backtests/saved/')).toHaveLength(1))
    expect(callsTo('POST', '/api/backtests/saved/')[0].body).toEqual({ name: 'Mi prueba', run_id: 1, note: 'Mejor en bancos' })
    await screen.findByRole('button', { name: 'Borrar' })
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    expect(screen.getByRole('button', { name: 'Mi prueba' })).toBeInTheDocument()
    // guardada: ya no hay nada que descartar
    const confirm = vi.spyOn(window, 'confirm')
    await user.click(screen.getByRole('button', { name: 'Investigar nueva prueba' }))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('save_error_keeps_form_and_shows_alert', async () => {
    const { user } = setup({
      'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201),
      'POST /api/backtests/saved/': () => json({ error: 'Ya hay una prueba con ese nombre.' }, 400),
    })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.type(screen.getByLabelText('Nombre de la prueba'), 'Repetida')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Ya hay una prueba con ese nombre.')
    expect(screen.getByLabelText('Nombre de la prueba')).toHaveValue('Repetida')
  })

  it('rerun_and_save_changes_sends_run', async () => {
    const { user } = setup({
      ...withStored(),
      'POST /api/backtests/runs/': (body) => json(runOf(5, { definition: body }), 201),
      'PATCH /api/backtests/saved/3/': (b) => json({ ...full, ...b }),
    })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await unfold(user)
    await addSymbol(user, 'AAPL')
    await user.click(probar())
    await waitFor(() => expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(callsTo('PATCH', '/api/backtests/saved/3/')).toHaveLength(1))
    expect(callsTo('PATCH', '/api/backtests/saved/3/')[0].body).toEqual({ name: 'Caídas MSFT', note: '', run_id: 5 })
  })

  it('save_changes_without_new_run_sends_no_run_id', async () => {
    const { user } = setup({
      ...withStored(),
      'PATCH /api/backtests/saved/3/': (b) => json({ ...full, ...b }),
    })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.type(screen.getByLabelText('Tus conclusiones'), 'Nota nueva')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(callsTo('PATCH', '/api/backtests/saved/3/')).toHaveLength(1))
    expect(callsTo('PATCH', '/api/backtests/saved/3/')[0].body).toEqual({ name: 'Caídas MSFT', note: 'Nota nueva' })
  })

  it('new_test_confirms_unsaved', async () => {
    const run = { 'POST /api/backtests/runs/': (body: any) => json(runOf(1, { definition: body }), 201) }
    const first = setup(run)
    await fillMinimal(first.user)
    await first.user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await first.user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await first.user.click(screen.getByRole('button', { name: 'Investigar nueva prueba' }))
    expect(confirm).toHaveBeenCalledWith('¿Descartar la prueba sin guardar?')
    expect(newTestButton()).not.toBeNull() // sigue en la colección
    // la investigación sigue ahí
    confirm.mockReturnValue(true)
    await first.user.click(screen.getByRole('button', { name: 'Investigar nueva prueba' }))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(probar()).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Quitar AAPL' })).toBeNull()
    first.unmount()

    confirm.mockClear()
    const second = setup()
    await enter(second.user)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('open_saved_confirms_unsaved', async () => {
    const { user } = setup({
      ...withStored(),
      'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201),
    })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await user.click(screen.getByRole('button', { name: 'Caídas MSFT' }))
    expect(confirm).toHaveBeenCalledWith('¿Descartar la prueba sin guardar?')
    expect(callsTo('GET', '/api/backtests/saved/3/')).toHaveLength(0)
  })

  it('delete_undo_restores_without_request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({ ...withStored(), 'DELETE /api/backtests/saved/3/': () => new Response(null, { status: 204 }) })
    const openAndDelete = async () => {
      await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
      await screen.findByRole('table', { name: 'Resumen por plazo' })
      await user.click(screen.getByRole('button', { name: 'Borrar' }))
    }
    const open = await screen.findByRole('button', { name: 'Caídas MSFT' })
    const notice = document.querySelector('[role="status"].notice') as HTMLElement
    expect(notice).not.toBeNull()
    expect(notice.textContent).toBe('')
    await user.click(open)
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: 'Borrar' }))
    expect(notice.textContent).toContain('Prueba borrada.')
    expect(newTestButton()).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Caídas MSFT' })).toBeNull()
    expect(screen.getByText('Prueba borrada.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(screen.getByRole('button', { name: 'Caídas MSFT' })).toBeInTheDocument()
    expect(screen.queryByText('Prueba borrada.')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(0)

    await openAndDelete()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4900)
    })
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(1)
    expect(screen.queryByText('Prueba borrada.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Caídas MSFT' })).toBeNull()
  })

  it('delete_notice_waits_while_hovered_or_focused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({ ...withStored(), 'DELETE /api/backtests/saved/3/': () => new Response(null, { status: 204 }) })
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: 'Borrar' }))
    // Con el ratón encima no caduca
    await user.hover(screen.getByText('Prueba borrada.'))
    await advance(8000)
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(0)
    expect(screen.getByText('Prueba borrada.')).toBeInTheDocument()
    // Al salir, el plazo empieza de nuevo
    await user.unhover(screen.getByText('Prueba borrada.'))
    await advance(4900)
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(0)
    await advance(200)
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(1)
  })

  it('delete_notice_waits_while_focused', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({ ...withStored(), 'DELETE /api/backtests/saved/3/': () => new Response(null, { status: 204 }) })
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: 'Borrar' }))
    act(() => screen.getByRole('button', { name: 'Deshacer' }).focus())
    await advance(8000)
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(0)
    act(() => screen.getByRole('button', { name: 'Deshacer' }).blur())
    await advance(5100)
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(1)
  })

  it('delete_failure_restores_with_error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({ ...withStored(), 'DELETE /api/backtests/saved/3/': () => json({ error: 'No se pudo borrar.' }, 500) })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: 'Borrar' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100)
    })
    expect(screen.getByRole('button', { name: 'Caídas MSFT' })).toBeInTheDocument()
    expect(screen.getByRole('alert').textContent).toMatch(/No se pudo borrar\./)
  })

  it('list_failure_shows_error_and_retry', async () => {
    let fail = true
    const { user } = setup({ 'GET /api/backtests/saved/': () => (fail ? json({ error: 'Sin conexión.' }, 500) : json([stored])) })
    expect((await screen.findByRole('alert')).textContent).toMatch(/Sin conexión\./)
    fail = false
    await user.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('button', { name: 'Caídas MSFT' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('open_failure_stays_on_collection_with_error', async () => {
    const { user } = setup({
      'GET /api/backtests/saved/': () => json([stored]),
      'GET /api/backtests/saved/3/': () => json({ error: 'No se pudo abrir.' }, 500),
    })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/No se pudo abrir\./)
    expect(newTestButton()).not.toBeNull()
  })

  it('saved_with_null_dates_is_not_stale', async () => {
    // El servidor guarda la definición tal como llegó: si el montaje la reconstruye con las fechas de hoy escritas,
    // ya no es la misma y saldría el aviso de desactualizado sin haber tocado nada
    const { user } = setup({
      ...withStored(),
      'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201),
    })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(screen.queryByText('Has cambiado la prueba: el resultado es de la anterior.')).toBeNull()
    expect(document.querySelector('.bt-stale')).toBeNull()
    await unfold(user)
    await user.click(probar())
    await waitFor(() => expect(callsTo('POST', '/api/backtests/runs/')).toHaveLength(1))
    expect(callsTo('POST', '/api/backtests/runs/')[0].body).toMatchObject({ start: null, end: null })
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(screen.queryByText('Has cambiado la prueba: el resultado es de la anterior.')).toBeNull()
    expect(document.querySelector('.bt-stale')).toBeNull()
  })

  it('seed_with_universe_and_industry_opens_builder_with_filter_and_no_conditions', async () => {
    const groups = {
      sectors: [{ key: 'financial-services', name: 'Financial Services', count: 14, symbols: ['RF'], industries: [{ key: 'banks-regional', name: 'Banks - Regional', count: 14, symbols: ['RF'] }] }],
      unclassified: [], pending: false,
    }
    setup({ 'GET /api/classification/groups/': () => json(groups) }, { seed: { universes: ['sp500'], industries: ['banks-regional'], nonce: 1 } })
    expect(screen.getByRole('button', { name: 'Quitar S&P 500' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Quitar Banks - Regional' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Quitar [A-Z]{1,5}$/ })).toBeNull()
    expect((screen.getAllByLabelText('Condición')[0] as HTMLSelectElement).value).toBe('')
    expect(probar()).toBeDisabled()
  })

  it('seed_opens_investigate', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    const { user, rerender, onOpenCase } = setup({ 'GET /api/backtests/saved/': () => json([stored]) }, { seed: { symbols: ['AAPL'], nonce: 1 } })
    expect(screen.getByRole('button', { name: 'Quitar AAPL' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    expect(newTestButton()).not.toBeNull()
    rerender(<Backtest onOpenCase={onOpenCase} testId={null} onTestChange={vi.fn()} active seed={{ symbols: ['TSLA'], nonce: 2 }} />)
    expect(screen.getByRole('button', { name: 'Quitar TSLA' })).toBeInTheDocument()
    expect(newTestButton()).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('stale_note_role_status', async () => {
    const { user } = setup({ 'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201) })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await unfold(user)
    const pct = document.querySelector('.bt-num') as HTMLInputElement
    await user.clear(pct)
    await user.type(pct, '9')
    const note = screen.getByText('Has cambiado la prueba: el resultado es de la anterior.')
    expect(note).toHaveAttribute('role', 'status')
  })

  it('seed_resets_builder', async () => {
    const { user, rerender, onOpenCase } = setup({}, { seed: { symbols: ['AAPL'], nonce: 1 } })
    expect(screen.getByText('AAPL')).toBeInTheDocument()
    await addSymbol(user, 'MSFT')
    await select(user, 0, 'Sube más de')
    expect(probar()).toBeEnabled()

    rerender(<Backtest onOpenCase={onOpenCase} testId={null} onTestChange={vi.fn()} active seed={{ symbols: ['TSLA'], nonce: 2 }} />)
    expect(screen.getByText('TSLA')).toBeInTheDocument()
    expect(screen.queryByText('AAPL')).toBeNull()
    expect(screen.queryByText('MSFT')).toBeNull()
    expect((screen.getAllByLabelText('Condición')[0] as HTMLSelectElement).value).toBe('')
    expect(probar()).toBeDisabled()

    // el mismo nonce no vuelve a reiniciar
    await addSymbol(user, 'KO')
    rerender(<Backtest onOpenCase={onOpenCase} testId={null} onTestChange={vi.fn()} active seed={{ symbols: ['TSLA'], nonce: 2 }} />)
    expect(screen.getByText('KO')).toBeInTheDocument()
  })

  it('no_trade_words', async () => {
    const { user } = await runWith(
      result({ used_universes: ['sp500'], symbols_missing: ['ZZZ'], horizons: [horizon(20, { n: 12, distinct: false, verdict: 'few' })] }),
    )
    await unfold(user)
    await user.click(screen.getByText('Cambiar'))
    const text = sp(document.body.textContent).replace('La app no recomienda comprar ni vender', '')
    expect(text).not.toMatch(/comprar|vender|señal|estrategia ganadora|buen momento|mal momento/i)
  })

  it('back_shows_unsaved_finished_run_and_ver_returns', async () => {
    const { user } = setup({ 'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201) })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    expect(liveStatus().textContent).toMatch(/Hay una prueba sin guardar\./)
    await user.click(screen.getByRole('button', { name: 'Ver' }))
    expect(screen.getByRole('table', { name: 'Resumen por plazo' })).toBeInTheDocument()
  })

  it('note_survives_back_and_reopen', async () => {
    const { user } = setup(withStored())
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.type(screen.getByLabelText('Tus conclusiones'), 'Rebota en bancos')
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    await user.click(screen.getByRole('button', { name: 'Caídas MSFT' }))
    expect(screen.getByLabelText('Tus conclusiones')).toHaveValue('Rebota en bancos')
  })

  it('note_or_setup_changes_confirm_on_new_test', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { user } = setup(withStored())
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    await user.click(newTestButton()!)
    expect(confirm).not.toHaveBeenCalled() // sin cambios no pregunta
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    await user.click(screen.getByRole('button', { name: 'Caídas MSFT' }))
    await user.type(screen.getByLabelText('Tus conclusiones'), 'Algo')
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    await user.click(newTestButton()!)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(newTestButton()).not.toBeNull()

    confirm.mockClear()
    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'Caídas MSFT' }))
    await user.clear(screen.getByLabelText('Tus conclusiones'))
    await unfold(user)
    await addSymbol(user, 'AAPL')
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    confirm.mockReturnValue(false)
    await user.click(newTestButton()!)
    expect(confirm).toHaveBeenCalledWith('¿Descartar la prueba sin guardar?')
    expect(newTestButton()).not.toBeNull()
  })

  it('running_confirms_before_discarding_and_polling_continues', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { user } = setup({
      ...withStored(),
      'POST /api/backtests/runs/': () => json(runOf(1, { status: 'running', result: null }), 201),
      'GET /api/backtests/runs/1/': () => json(runOf(1, { status: 'running', result: null })),
    })
    await fillMinimal(user)
    await user.click(probar())
    await waitFor(() => expect(liveStatus()).toBeTruthy())
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    await user.click(newTestButton()!)
    expect(confirm).toHaveBeenCalledWith('¿Descartar la prueba sin guardar?')
    await user.click(screen.getByRole('button', { name: 'Caídas MSFT' }))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(callsTo('GET', '/api/backtests/saved/3/')).toHaveLength(0)
    const before = callsTo('GET', '/api/backtests/runs/1/').length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100)
    })
    expect(callsTo('GET', '/api/backtests/runs/1/').length).toBeGreaterThan(before)
    expect(liveStatus().textContent).toMatch(/Hay una prueba calculándose\./)
  })

  it('pending_delete_sent_on_pagehide_with_keepalive', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({ ...withStored(), 'DELETE /api/backtests/saved/3/': () => new Response(null, { status: 204 }) })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.click(screen.getByRole('button', { name: 'Borrar' }))
    expect(callsTo('DELETE', '/api/backtests/saved/3/')).toHaveLength(0)
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    const del = callsTo('DELETE', '/api/backtests/saved/3/')
    expect(del).toHaveLength(1)
    expect(del[0].keepalive).toBe(true)
  })

  it('failed_rerun_keeps_saved_result_visible', async () => {
    const { user } = setup({
      ...withStored(),
      'POST /api/backtests/runs/': () => json(runOf(1, { status: 'error', result: null, error: 'Se cayó el cálculo.' }), 201),
    })
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await unfold(user)
    await user.click(probar())
    expect(await screen.findByText('Se cayó el cálculo.')).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Resumen por plazo' })).toBeInTheDocument()
  })
})

describe('dirección de la prueba guardada', () => {
  it('#/pruebas/<id> abre la guardada', async () => {
    setup(withStored(), { testId: 3 })
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(callsTo('GET', '/api/backtests/saved/3/')).toHaveLength(1)
    expect(screen.getByLabelText('Nombre de la prueba')).toHaveValue('Caídas MSFT')
  })

  it('id inexistente enseña la colección con el aviso y sustituye la dirección', async () => {
    const { onTestChange } = setup({
      'GET /api/backtests/saved/': () => json([stored]),
      'GET /api/backtests/saved/77/': () => json({ error: 'No existe esa prueba.' }, 404),
    }, { testId: 77 })
    expect((await screen.findByRole('alert')).textContent).toMatch(/No existe esa prueba\./)
    expect(onTestChange).toHaveBeenCalledWith(null, 'replace')
    expect(newTestButton()).not.toBeNull()
    expect(await screen.findByRole('button', { name: 'Caídas MSFT' })).toBeInTheDocument()
  })

  it('abrir una guardada llama a onTestChange(id, push)', async () => {
    const { user, onTestChange } = setup(withStored())
    await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(onTestChange).toHaveBeenCalledTimes(1)
    expect(onTestChange).toHaveBeenCalledWith(3, 'push')
    await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
    expect(onTestChange).toHaveBeenLastCalledWith(null, 'push')
  })

  it('una prueba sin guardar no tiene dirección', async () => {
    const { user, onTestChange } = setup({ 'POST /api/backtests/runs/': (body) => json(runOf(1, { definition: body }), 201) })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(onTestChange).not.toHaveBeenCalled()
  })

  it('guardar como nueva sustituye por el id nuevo', async () => {
    let runDefinition: Definition | undefined
    const { user, onTestChange } = setup({
      'POST /api/backtests/runs/': (body) => { runDefinition = body; return json(runOf(1, { definition: body }), 201) },
      'POST /api/backtests/saved/': (b) => json({ ...full, id: 9, name: b.name, note: b.note, definition: runDefinition }, 201),
    })
    await fillMinimal(user)
    await user.click(probar())
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    await user.type(screen.getByLabelText('Nombre de la prueba'), 'Mi prueba')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onTestChange).toHaveBeenCalledWith(9, 'replace'))
  })

  it('editar la condición de una guardada no cambia la dirección', async () => {
    const { user, onTestChange } = setup(withStored(), { testId: 3 })
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    onTestChange.mockClear()
    await unfold(user)
    await addSymbol(user, 'AAPL')
    await select(user, 0, 'Sube más de')
    expect(onTestChange).not.toHaveBeenCalled()
  })

  describe('constructor plegado con resultado', () => {
    const folded = () => document.querySelector('.bt-folded') as HTMLElement | null
    const builderOpen = () => screen.queryAllByLabelText('Condición').length > 0

    it('con resultado el constructor se pliega en una línea con la condición, los índices, el periodo y «Cambiar condición»', async () => {
      const { user } = setup({ 'POST /api/backtests/runs/': () => json(runOf(1), 201), 'GET /api/classification/groups/': () => json({ sectors: [], unclassified: [], pending: false }) })
      await enter(user)
      await user.click(screen.getByRole('button', { name: 'IBEX 35' }))
      await select(user, 0, 'Sube más de')
      expect(builderOpen()).toBe(true)
      expect(folded()).toBeNull()
      await user.click(probar())
      await screen.findByRole('table', { name: 'Resumen por plazo' })
      expect(builderOpen()).toBe(false)
      const line = sp(folded()?.textContent ?? null)
      expect(line).toContain('Compra ficticia cuando sube más de 5 % en 5 sesiones')
      expect(line).toContain('IBEX 35')
      expect(line).toContain('5 nov 2016 – 4 nov 2026')
      expect(within(folded()!).getByRole('button', { name: 'Cambiar condición' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Probar' })).toBeNull()
    })

    it('«Cambiar condición» lo despliega', async () => {
      const { user } = await runWith(result())
      await user.click(screen.getByRole('button', { name: 'Cambiar condición' }))
      expect(builderOpen()).toBe(true)
      expect(folded()).toBeNull()
      expect(probar()).toBeEnabled()
      // el resultado sigue a la vista
      expect(screen.getByRole('table', { name: 'Resumen por plazo' })).toBeInTheDocument()
    })

    it('al empezar una prueba nueva desde la colección el constructor está desplegado', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      const { user } = await runWith(result())
      expect(folded()).not.toBeNull()
      await user.click(screen.getByRole('button', { name: '← Pruebas guardadas' }))
      await user.click(await screen.findByRole('button', { name: 'Investigar nueva prueba' }))
      expect(builderOpen()).toBe(true)
      expect(folded()).toBeNull()
    })

    it('al empezar una prueba nueva desde una semilla el constructor está desplegado', async () => {
      const { user, rerender, onOpenCase } = await runWith(result())
      expect(folded()).not.toBeNull()
      rerender(<Backtest onOpenCase={onOpenCase} testId={null} onTestChange={vi.fn()} active seed={{ symbols: ['TSLA'], nonce: 7 }} />)
      expect(builderOpen()).toBe(true)
      expect(folded()).toBeNull()
      expect(user).toBeTruthy()
    })

    it('un resultado con error deja el constructor desplegado', async () => {
      const { user } = setup({ 'POST /api/backtests/runs/': () => json(runOf(1, { status: 'error', result: null, error: 'Yahoo no responde.' }), 201) })
      await fillMinimal(user)
      await user.click(probar())
      expect((await screen.findByRole('alert')).textContent).toBe('Yahoo no responde.')
      expect(builderOpen()).toBe(true)
      expect(folded()).toBeNull()
    })

    it('si la repetición falla tras un resultado, el constructor sigue desplegado', async () => {
      let n = 0
      const { user } = setup({ 'POST /api/backtests/runs/': () => json(++n === 1 ? runOf(1) : runOf(2, { status: 'error', result: null, error: 'Sin red.' }), 201) })
      await fillMinimal(user)
      await user.click(probar())
      await screen.findByRole('table', { name: 'Resumen por plazo' })
      await user.click(screen.getByRole('button', { name: 'Cambiar condición' }))
      await user.click(probar())
      expect((await screen.findByText('Sin red.'))).toBeInTheDocument()
      expect(builderOpen()).toBe(true)
      expect(folded()).toBeNull()
    })

    it('una guardada con resultado se abre con el constructor plegado', async () => {
      const { user } = setup(withStored())
      await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
      await screen.findByRole('table', { name: 'Resumen por plazo' })
      expect(builderOpen()).toBe(false)
      expect(sp(folded()?.textContent ?? null)).toContain('S&P 500')
    })

    it('una guardada abierta por dirección también se abre plegada', async () => {
      setup(withStored(), { testId: 3 })
      await screen.findByRole('table', { name: 'Resumen por plazo' })
      expect(builderOpen()).toBe(false)
      expect(folded()).not.toBeNull()
    })

    it('una guardada sin resultado se abre con el constructor desplegado', async () => {
      const { user } = setup({ 'GET /api/backtests/saved/': () => json([stored]), 'GET /api/backtests/saved/3/': () => json({ ...full, result: null }) })
      await user.click(await screen.findByRole('button', { name: 'Caídas MSFT' }))
      expect(await screen.findByRole('button', { name: 'Quitar MSFT' })).toBeInTheDocument()
      expect(builderOpen()).toBe(true)
      expect(folded()).toBeNull()
    })
  })
})

describe('ejemplos en la colección vacía', () => {
  const folded = () => document.querySelector('.bt-folded') as HTMLElement | null
  const builderOpen = () => screen.queryAllByLabelText('Condición').length > 0
  const EX1 = 'Cae más de un 10 % en 5 sesiones · IBEX 35'
  const post = () => ({ 'POST /api/backtests/runs/': () => json(runOf(1), 201), 'GET /api/classification/groups/': () => json({ sectors: [], unclassified: [], pending: false }) })

  it('un ejemplo abre el constructor ya rellenado y lanza la prueba con un clic', async () => {
    const { user, onTestChange } = setup(post())
    await user.click(await screen.findByRole('button', { name: EX1 }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    const posts = callsTo('POST', '/api/backtests/runs/')
    expect(posts).toHaveLength(1)
    expect(posts[0].body.groups).toEqual([[{ type: 'drop_pct', pct: 0.1, sessions: 5 }]])
    expect(posts[0].body.universes).toEqual(['ibex35'])
    expect(posts[0].body.symbols).toEqual([])
    expect(onTestChange).not.toHaveBeenCalledWith(expect.any(Number), expect.anything())
  })

  it('el ejemplo de RSI lleva los dos índices y el de medias lleva direction golden', async () => {
    const first = setup(post())
    await first.user.click(await screen.findByRole('button', { name: 'RSI(14) por debajo de 30 · IBEX 35 y S&P 500' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(callsTo('POST', '/api/backtests/runs/')[0].body.universes).toEqual(['ibex35', 'sp500'])
    expect(callsTo('POST', '/api/backtests/runs/')[0].body.groups).toEqual([[{ type: 'rsi', side: 'below', threshold: 30 }]])
    first.unmount()
    const second = setup(post())
    await second.user.click(await screen.findByRole('button', { name: 'La media de 50 cruza sobre la de 200 · S&P 500' }))
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    const body = callsTo('POST', '/api/backtests/runs/')[0].body
    expect(body.groups).toEqual([[{ type: 'ma_cross', direction: 'golden' }]])
    expect(body.universes).toEqual(['sp500'])
  })

  it('con un ejemplo el constructor empieza desplegado y se pliega al llegar el resultado', async () => {
    let release: (r: Response) => void = () => {}
    const { user } = setup({
      ...post(),
      'POST /api/backtests/runs/': () => new Promise<Response>((res) => { release = res }),
    })
    await user.click(await screen.findByRole('button', { name: EX1 }))
    expect(builderOpen()).toBe(true)
    expect(folded()).toBeNull()
    await act(async () => { release(json(runOf(1), 201)) })
    await screen.findByRole('table', { name: 'Resumen por plazo' })
    expect(builderOpen()).toBe(false)
    expect(folded()).not.toBeNull()
  })
})
