import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SavedWatch from './SavedWatch'
import { listSaved, updateSaved, type Saved, type SavedSummary } from './backtestApi'
import type { Holds, Verdict } from './verdictText'
import { staleNote } from './staleNote'
import { fetchWatch, startWatch, type WatchMatch, type WatchTest } from './watchApi'

vi.mock('./backtestApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./backtestApi')>()),
  listSaved: vi.fn(),
  updateSaved: vi.fn(),
}))
vi.mock('./watchApi', () => ({ fetchWatch: vi.fn(), startWatch: vi.fn() }))

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').replace(/ /g, ' ').trim()

const Y = new Date().getFullYear()
const iso = (m: number, d: number, y = Y) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`


// Lo que el servidor pone en el resumen; aquí solo para armar los datos de las pruebas, el cliente no lo calcula
const serverVerdict = (h: { n: number; blocks?: number | null; edge: number | null; distinct: boolean }): Verdict =>
  h.n < 30 ? 'few' : h.blocks != null && h.blocks < 20 ? 'few_periods' : h.distinct && h.edge != null && h.edge > 0 ? 'wins' : h.distinct && h.edge != null && h.edge < 0 ? 'loses' : 'same'
const serverHolds = (edge: number | null, ho?: { n: number; edge: number | null } | null): Holds =>
  !ho || ho.n < 30 || ho.edge == null || !edge ? 'unknown' : ho.edge !== 0 && ho.edge > 0 === edge > 0 ? 'yes' : 'no'
const summary = (over: Partial<SavedSummary> = {}): SavedSummary => {
  const s = {
    days: 20, n: 412, edge: 0.014, edge_low: 0.005, edge_high: 0.023, distinct: true, cases_total: 900,
    start: '2016-11-07', end: '2026-11-06', used_universes: ['ibex35'], ...over,
  }
  return { verdict: serverVerdict(s), holds: serverHolds(s.edge, s.holdout), ...s, ...over }
}

const make = (id: number, name: string, over: Partial<Saved> = {}): Saved => ({
  id, name, note: '', tested_at: '2026-11-06T10:00:00Z', updated_at: '2026-11-06T10:00:00Z', watched: false,
  definition: { symbols: [], universes: ['ibex35'], start: null, end: null, horizons: [20], cost: 0.002, cooldown: 5, groups: [[{ type: 'rsi', side: 'below', threshold: 30 }]] },
  summary: summary(), ...over,
})

const match = (symbol: string, since: string, over: Partial<WatchMatch> = {}): WatchMatch => ({
  symbol, name: `Nombre ${symbol}`, since, price: 44.18, currency: 'EUR', change_1d: -0.012, from_52w_high: -0.214, spark_3m: [45.1, 44.9, 44.2], ...over,
})

const done = (id: number, matches: WatchMatch[], over: Partial<WatchTest> = {}): WatchTest => ({
  id, status: 'done', progress: { done: 35, total: 35 }, error: '', data_until: iso(11, 7), live: false, downloaded_at: null, matches, ...over,
})

const running = (id: number): WatchTest => ({
  id, status: 'running', progress: { done: 120, total: 503 }, error: '', data_until: null, live: false, downloaded_at: null, matches: [],
})

// Lista de la que parten casi todos los tests: dos vigiladas que ganan, una sin vigilar que no se distingue, una que pierde y una sin probar
const ibex = make(3, 'Gana IBEX', { watched: true })
const sp = make(8, 'Gana SP', { watched: true, summary: summary({ n: 1873, edge: 0.009, edge_low: 0.003, edge_high: 0.015, used_universes: ['sp500'] }) })
const same = make(5, 'Igual SMA', { summary: summary({ distinct: false, edge: 0.003, edge_low: -0.004, edge_high: 0.01 }) })
const loses = make(6, 'Pierde MACD', { summary: summary({ edge: -0.009, edge_low: -0.015, edge_high: -0.003 }) })
const untested = make(9, 'Antigua', { tested_at: null, summary: null })
const everything = [untested, loses, same, sp, ibex]

const ibexDone = done(3, [match('ITX.MC', iso(11, 4)), match('TEF.MC', iso(11, 7), { name: 'Telefónica' })])
const spDone = done(8, [match('NKE', iso(11, 2)), match('ITX.MC', iso(10, 30))])

function mount(saved: Saved[], tests: WatchTest[], props: Partial<Parameters<typeof SavedWatch>[0]> = {}) {
  vi.mocked(listSaved).mockResolvedValue(saved)
  vi.mocked(startWatch).mockResolvedValue({ tests })
  vi.mocked(fetchWatch).mockResolvedValue({ tests })
  const onPick = vi.fn()
  const onGoToTests = vi.fn()
  render(<SavedWatch selected={null} onPick={onPick} onGoToTests={onGoToTests} {...props} />)
  return { onPick, onGoToTests }
}

const headline = () => Array.from(document.querySelectorAll('.headline-line')).map((l) => norm(l.textContent))
const figure = (label: string) => norm((screen.getByText(label).closest('.day-figure') as HTMLElement).querySelector('dd')?.textContent)
const table = () => screen.getByRole('table')
const rowText = (el: HTMLElement) => norm(el.textContent)

beforeEach(() => {
  vi.mocked(listSaved).mockReset()
  vi.mocked(updateSaved).mockReset()
  vi.mocked(startWatch).mockReset()
  vi.mocked(fetchWatch).mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('SavedWatch: pruebas con error y orden', () => {
  const three = [ibex, sp, make(11, 'Tercera', { watched: true })]

  it('headline_does_not_count_a_failed_test_as_not_met', async () => {
    mount([...three, same], [ibexDone, done(8, []), { ...running(11), status: 'error', error: 'Yahoo no responde' }])
    await waitFor(() => expect(headline()[0]).toBe('2 acciones cumplen hoy 1 de tus pruebas'))
    expect(headline()[1]).toMatch(/^1 prueba vigilada no se cumple en ninguna\./)
    expect(headline()[1]).toMatch(/1 no se pudo comprobar/)
  })

  it('headline_does_not_say_none_matches_when_all_failed', async () => {
    mount(everything, [{ ...running(3), status: 'error' }, { ...running(8), status: 'error' }])
    await waitFor(() => expect(headline()[0]).toBe('No se han podido comprobar tus pruebas'))
    expect(headline()[1]).toMatch(/2/)
    expect(document.body.textContent).not.toMatch(/Ninguna acción cumple hoy tus pruebas/)
  })

  it('unchecking_the_first_watched_keeps_it_in_place_until_the_list_is_loaded_again', async () => {
    vi.mocked(updateSaved).mockResolvedValue({} as never)
    mount(everything, [ibexDone, spDone])
    const names = () => screen.getAllByRole('checkbox').map((c) => c.closest('label')!.querySelector('.watch-pick-name')!.firstChild!.textContent)
    await screen.findAllByRole('checkbox')
    const before = names()
    expect(before[0]).toBe('Gana IBEX')
    await userEvent.click(screen.getByRole('checkbox', { name: /Gana IBEX/ }))
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(2))
    expect(names()).toEqual(before)
  })
})

describe('SavedWatch: vuelta a la pestaña', () => {
  it('does_nothing_while_inactive', async () => {
    mount(everything, [ibexDone, spDone], { active: false })
    expect(listSaved).not.toHaveBeenCalled()
    expect(startWatch).not.toHaveBeenCalled()
  })

  it('reloads_when_active_goes_from_false_to_true', async () => {
    vi.mocked(listSaved).mockResolvedValue(everything)
    vi.mocked(startWatch).mockResolvedValue({ tests: [ibexDone, spDone] })
    vi.mocked(fetchWatch).mockResolvedValue({ tests: [ibexDone, spDone] })
    const props = { selected: null, onPick: () => {}, onGoToTests: () => {} }
    const { rerender } = render(<SavedWatch {...props} active />)
    await screen.findByText('NKE')
    expect(listSaved).toHaveBeenCalledTimes(1)
    expect(startWatch).toHaveBeenCalledTimes(1)
    rerender(<SavedWatch {...props} active={false} />)
    expect(listSaved).toHaveBeenCalledTimes(1)
    rerender(<SavedWatch {...props} active />)
    await waitFor(() => expect(listSaved).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(2))
  })
})

describe('SavedWatch: titular y cifras', () => {
  it('calls_list_saved_and_start_watch_on_mount', async () => {
    mount(everything, [ibexDone, spDone])
    await waitFor(() => expect(headline()).not.toEqual([]))
    expect(listSaved).toHaveBeenCalledTimes(1)
    expect(startWatch).toHaveBeenCalledTimes(1)
  })

  it('headline_counts_stocks_and_tests_plural', async () => {
    mount(everything, [ibexDone, spDone])
    await waitFor(() => expect(headline()).toEqual(['3 acciones cumplen hoy 2 de tus pruebas', 'Todas tus pruebas vigiladas tienen alguna.']))
  })

  it('headline_singular', async () => {
    mount([make(3, 'Gana IBEX', { watched: true })], [done(3, [match('ITX.MC', iso(11, 4))])])
    await waitFor(() => expect(headline()).toEqual(['1 acción cumple hoy 1 de tus pruebas', 'Todas tus pruebas vigiladas tienen alguna.']))
  })

  it('headline_says_how_many_watched_tests_match_nothing', async () => {
    mount(everything, [ibexDone, done(8, [])])
    await waitFor(() => expect(headline()).toEqual(['2 acciones cumplen hoy 1 de tus pruebas', '1 prueba vigilada no se cumple en ninguna.']))
  })

  it('headline_with_no_hits_at_all', async () => {
    mount(everything, [done(3, []), done(8, [])])
    await waitFor(() => expect(headline()).toEqual(['Ninguna acción cumple hoy tus pruebas', 'Vigilas 2 pruebas.']))
  })

  it('headline_waits_while_a_test_is_running', async () => {
    mount(everything, [ibexDone, running(8)])
    await screen.findByText('Pruebas vigiladas')
    expect(document.querySelector('.headline.is-loading')).not.toBeNull()
  })

  it('headline_when_nothing_is_watched', async () => {
    mount([same, loses], [])
    await waitFor(() => expect(headline()).toEqual(['No vigilas ninguna prueba', 'Marca alguna en la lista.']))
  })

  it('headline_when_nothing_is_saved_links_to_tests', async () => {
    const { onGoToTests } = mount([], [])
    await waitFor(() => expect(headline()).toEqual(['Aún no hay pruebas guardadas', 'Guárdalas en Pruebas para vigilarlas aquí.']))
    await userEvent.click(screen.getByRole('button', { name: /Pruebas/ }))
    expect(onGoToTests).toHaveBeenCalledTimes(1)
  })

  it('four_figures_with_most_tests_and_data_date', async () => {
    mount(everything, [ibexDone, spDone])
    await screen.findByText('Pruebas vigiladas')
    expect(Array.from(document.querySelectorAll('.day-figure dt')).map((e) => e.textContent)).toEqual(['Pruebas vigiladas', 'Acciones que cumplen alguna', 'Cumple más pruebas', 'Datos hasta'])
    await waitFor(() => expect(figure('Cumple más pruebas')).toBe('ITX.MC (2)'))
    expect(figure('Pruebas vigiladas')).toBe('2')
    expect(figure('Acciones que cumplen alguna')).toBe('3')
    expect(figure('Datos hasta')).toBe('7 nov')
  })

  it('data_date_with_other_year_carries_the_year', async () => {
    mount([ibex], [done(3, [], { data_until: iso(11, 7, Y - 1) })])
    await waitFor(() => expect(figure('Datos hasta')).toBe(`7 nov ${Y - 1}`))
  })

  it('data_date_of_a_live_session_has_the_time', async () => {
    const at = new Date(Y, 10, 8, 16, 5).toISOString()
    mount([ibex], [done(3, [match('ITX.MC', iso(11, 4))], { data_until: iso(11, 8), live: true, downloaded_at: at })])
    await waitFor(() => expect(figure('Datos hasta')).toBe('8 nov, 16:05 (sesión en curso)'))
  })

  it('figures_without_data_show_an_em_dash', async () => {
    mount([same], [])
    await screen.findByText('Pruebas vigiladas')
    expect(figure('Acciones que cumplen alguna')).toBe('—')
    expect(figure('Cumple más pruebas')).toBe('—')
    expect(figure('Datos hasta')).toBe('—')
  })
})

describe('SavedWatch: lista de pruebas', () => {
  const names = () => Array.from(document.querySelectorAll('.watch-pick-name')).map((e) => e.firstChild?.textContent)

  it('orders_watched_first_then_by_verdict_then_by_name', async () => {
    mount([...everything, make(11, 'Aaa gana', { watched: true })], [ibexDone, spDone, done(11, [])])
    await screen.findAllByRole('checkbox')
    expect(names()).toEqual(['Aaa gana', 'Gana IBEX', 'Gana SP', 'Igual SMA', 'Pierde MACD', 'Antigua'])
  })

  it('shows_counts_and_the_dash_for_the_unwatched', async () => {
    mount(everything, [ibexDone, spDone])
    await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBe(5))
    await waitFor(() => expect(document.querySelector('.watch-count')?.textContent).toBe('2'))
    const counts = Array.from(document.querySelectorAll('.watch-count')).map((e) => e.textContent)
    expect(counts).toEqual(['2', '2', '—', '—', '—'])
  })

  it('a_running_test_shows_ellipsis_labelled_comprobando', async () => {
    mount(everything, [ibexDone, running(8)])
    const el = await screen.findByLabelText('Comprobando')
    expect(el).toHaveTextContent('…')
  })

  it('a_test_that_does_not_beat_chance_is_muted', async () => {
    mount([ibex, same], [ibexDone])
    const box = await screen.findByRole('checkbox', { name: /Igual SMA/ })
    expect(box.closest('.watch-pick')).toHaveClass('muted')
    expect(screen.getByRole('checkbox', { name: /Gana IBEX/ }).closest('.watch-pick')).not.toHaveClass('muted')
  })

  it('shows_stocks_verdict_edge_and_cases', async () => {
    mount([ibex], [ibexDone])
    const box = await screen.findByRole('checkbox', { name: /Gana IBEX/ })
    expect(norm(box.closest('.watch-pick')?.querySelector('small')?.textContent)).toBe('IBEX 35 · Gana al azar · +1,4 p. ± 0,9 · 412 casos')
  })

  it('an_untested_test_says_sin_probar_and_does_not_break', async () => {
    mount([untested], [])
    const box = await screen.findByRole('checkbox', { name: /Antigua/ })
    expect(norm(box.closest('.watch-pick')?.querySelector('small')?.textContent)).toContain('Sin probar')
  })

  it('unchecking_patches_and_then_starts_a_new_check', async () => {
    vi.mocked(updateSaved).mockResolvedValue({ ...ibex, watched: false } as never)
    mount(everything, [ibexDone, spDone])
    const box = await screen.findByRole('checkbox', { name: /Gana IBEX/ })
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(1))
    await userEvent.click(box)
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(2))
    expect(updateSaved).toHaveBeenCalledWith(3, { watched: false })
    expect(vi.mocked(updateSaved).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(startWatch).mock.invocationCallOrder[1])
  })

  it('two_quick_changes_only_count_the_check_of_the_second', async () => {
    // El primer PATCH tarda: la segunda casilla se cambia antes de que acabe
    let release: () => void = () => {}
    vi.mocked(updateSaved).mockImplementationOnce(() => new Promise((r) => { release = () => r({} as never) })).mockResolvedValue({} as never)
    mount(everything, [ibexDone, spDone])
    await screen.findByRole('checkbox', { name: /Gana IBEX/ })
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(1))
    await userEvent.click(screen.getByRole('checkbox', { name: /Gana IBEX/ }))
    await userEvent.click(screen.getByRole('checkbox', { name: /Gana SP/ }))
    release()
    await waitFor(() => expect(updateSaved).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(2))
    expect(startWatch).toHaveBeenCalledTimes(2)
  })

  it('a_failed_patch_puts_the_checkbox_back_and_says_so', async () => {
    vi.mocked(updateSaved).mockRejectedValue(new Error('No se pudo guardar'))
    mount(everything, [ibexDone, spDone])
    const box = await screen.findByRole('checkbox', { name: /Gana IBEX/ })
    await userEvent.click(box)
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo guardar')
    await waitFor(() => expect(box).toBeChecked())
  })

  it('has_the_list_note', async () => {
    mount(everything, [ibexDone, spDone])
    expect(await screen.findByText('El número es cuántas acciones la cumplen hoy. Las que no ganan al azar salen en gris.')).toBeInTheDocument()
  })
})

describe('SavedWatch: tabla por prueba', () => {
  it('has_a_group_row_per_watched_test_with_its_evidence', async () => {
    mount(everything, [ibexDone, spDone])
    await screen.findByText('NKE')
    const groups = Array.from(table().querySelectorAll('tr.watch-group')).map((r) => rowText(r as HTMLElement))
    expect(groups).toEqual(['Gana IBEX IBEX 35 · +1,4 p. ± 0,9 · 412 casos', 'Gana SP S&P 500 · +0,9 p. ± 0,6 · 1873 casos'])
  })

  it('lists_the_stocks_of_each_test_most_recent_since_first', async () => {
    mount(everything, [ibexDone, spDone])
    await screen.findByText('NKE')
    const trs = Array.from(table().querySelectorAll('tbody tr')) as HTMLElement[]
    const syms = trs.map((r) => r.querySelector('button.sym')?.textContent ?? 'grupo')
    // Gana IBEX: TEF (7 nov) antes que ITX (4 nov); Gana SP: NKE (2 nov) antes que ITX (30 oct)
    expect(syms).toEqual(['grupo', 'TEF.MC', 'ITX.MC', 'grupo', 'NKE', 'ITX.MC'])
    expect(rowText(trs[1])).toContain('7 nov')
    expect(rowText(trs[2])).toContain('4 nov')
  })

  it('shows_price_day_distance_to_high_and_a_sparkline', async () => {
    mount([ibex], [done(3, [match('ITX.MC', iso(11, 4))])])
    const row = (await screen.findByText('ITX.MC')).closest('tr') as HTMLElement
    expect(rowText(row)).toContain('44,18')
    expect(rowText(row)).toContain('-1,2')
    expect(rowText(row)).toContain('-21,4')
    expect(row.querySelector('svg.spark')).not.toBeNull()
  })

  it('a_test_without_hits_says_so', async () => {
    mount(everything, [ibexDone, done(8, [])])
    expect(await screen.findByText('Ninguna acción la cumple hoy.')).toBeInTheDocument()
  })

  it('a_running_test_shows_its_progress', async () => {
    mount(everything, [ibexDone, running(8)])
    expect(await screen.findByText('Comprobando… 120 de 503')).toBeInTheDocument()
  })

  it('a_failed_test_shows_the_reason_and_retry_restarts_the_check', async () => {
    mount(everything, [ibexDone, { ...running(8), status: 'error', error: 'Yahoo no responde' }])
    expect(await screen.findByText('Yahoo no responde')).toBeInTheDocument()
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(1))
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(2))
  })

  it('clicking_a_row_picks_its_symbol_and_there_is_no_add_button', async () => {
    const { onPick } = mount([ibex], [done(3, [match('ITX.MC', iso(11, 4))])])
    await userEvent.click((await screen.findByText('ITX.MC')).closest('tr') as HTMLElement)
    expect(onPick).toHaveBeenCalledWith('ITX.MC', expect.anything())
    expect(screen.queryByRole('button', { name: /Añadir/ })).toBeNull()
  })

  it('marks_the_selected_symbol', async () => {
    mount([ibex], [done(3, [match('ITX.MC', iso(11, 4))])], { selected: 'ITX.MC' })
    expect(((await screen.findByText('ITX.MC')).closest('tr') as HTMLElement)).toHaveClass('selected')
  })

  it('has_the_table_note', async () => {
    mount(everything, [ibexDone, spDone])
    expect(await screen.findByText('La ventaja de cada prueba es su media histórica frente a días al azar, no una previsión para la acción. En los índices se usa su composición de hoy.')).toBeInTheDocument()
  })

  it('never_says_comprar_or_senal', async () => {
    mount(everything, [ibexDone, spDone])
    await screen.findByText('NKE')
    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/comprar/i)
    expect(text).not.toMatch(/señal/i)
  })
})

describe('SavedWatch: sondeo', () => {
  it('polls_every_3_seconds_while_a_test_is_running_and_stops_when_all_are_done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.mocked(listSaved).mockResolvedValue(everything)
    vi.mocked(startWatch).mockResolvedValue({ tests: [ibexDone, running(8)] })
    vi.mocked(fetchWatch).mockResolvedValueOnce({ tests: [ibexDone, running(8)] }).mockResolvedValue({ tests: [ibexDone, spDone] })
    render(<SavedWatch selected={null} onPick={() => {}} onGoToTests={() => {}} />)
    await screen.findByText('Comprobando… 120 de 503')
    expect(fetchWatch).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(fetchWatch).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
    expect(fetchWatch).toHaveBeenCalledTimes(2)
    await within(table()).findByText('NKE')
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(fetchWatch).toHaveBeenCalledTimes(2)
  })

  it('atenúa según watched del servidor, que ya aplica holds', async () => {
    // Las dos «ganan»; solo la que el servidor da por vigilada va sin atenuar
    const notWatched = make(21, 'Gana pero no se mantuvo', { watched: false, summary: summary({ verdict: 'wins', holds: 'no' }) })
    const watched = make(22, 'Vigilada', { watched: true, summary: summary({ verdict: 'wins', holds: 'yes' }) })
    mount([notWatched, watched], [done(22, [])])
    const a = await screen.findByRole('checkbox', { name: /Gana pero no se mantuvo/ })
    expect(a.closest('.watch-pick')).toHaveClass('muted')
    expect(screen.getByRole('checkbox', { name: /Vigilada/ }).closest('.watch-pick')).not.toHaveClass('muted')
  })
})

describe('SavedWatch: aviso de precios sin actualizar', () => {
  it('aviso de precios sin actualizar con la unión de las pruebas', async () => {
    mount([ibex, sp], [
      done(3, [], { symbols_stale: ['SAN.MC'] }),
      done(8, [], { symbols_stale: ['SAN.MC', '^IBEX'] }),
    ])
    await screen.findByText('Tus pruebas')
    const text = staleNote(['SAN.MC', '^IBEX']) as string
    expect(screen.getAllByText(text)).toHaveLength(1)
  })

  it('sin series viejas no hay aviso', async () => {
    mount([ibex, sp], [done(3, [], { symbols_stale: [] }), done(8, [])])
    await screen.findByText('Tus pruebas')
    expect(screen.queryByText(/Precios sin actualizar/)).toBeNull()
  })
})
