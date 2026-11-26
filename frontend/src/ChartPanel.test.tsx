import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { History } from './api'
import type { Analysis } from './analysisApi'
import ChartPanel from './ChartPanel'
import { rangeFor } from './ChartPanel.helpers'
import { dayUtc, fmtMoney } from './format'

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchHistory: vi.fn() }))
import { fetchHistory } from './api'
import type { RangeResponse } from './rangeApi'

vi.mock('./rangeApi', async (orig) => ({ ...(await orig<typeof import('./rangeApi')>()), fetchRange: vi.fn() }))
import { fetchRange, RANGE_RETRY_MS } from './rangeApi'

const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']
const history: History = {
  symbol: 'ABC',
  name: 'Abc SA',
  currency: 'EUR',
  range: '1a',
  benchmark: { symbol: 'IDX', name: 'Índice' },
  benchmarks: [{ symbol: 'IDX', name: 'Índice' }],
  points: dates.map((date, i) => ({
    date,
    open: 10 + i - 0.5,
    high: 10 + i + 1,
    low: 10 + i - 1,
    close: 10 + i,
    ma50: 9,
    ma200: 8,
    rel: 100 + i,
    bench_rel: 100,
    volume: 1000 + i,
    bb_upper: 12,
    bb_mid: 10,
    bb_lower: 8,
    rsi: 50,
    macd: 0.5,
    macd_signal: 0.3,
    macd_hist: 0.2,
  })),
  summary: { return: 0.1, bench_return: 0.05, excess: 0.05 },
} as unknown as History

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  )
  vi.mocked(fetchHistory).mockResolvedValue(history)
  vi.mocked(fetchRange).mockReset()
  vi.mocked(fetchRange).mockResolvedValue({ symbol: 'ABC', status: 'sin_modelo' })
})

const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement

describe('ChartPanel indicadores', () => {
  it('has_10a_range_button', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const group = screen.getByRole('group', { name: 'Periodo' })
    expect(within(group).getByRole('button', { name: '10A' })).toBeInTheDocument()
    await userEvent.click(within(group).getByRole('button', { name: '10A' }))
    expect(fetchHistory).toHaveBeenCalledWith('ABC', '10a', undefined)
  })

  it('has_short_range_buttons', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const group = screen.getByRole('group', { name: 'Periodo' })
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['1D', '1S', '1M', '6M', '1A', '2A', '5A', '10A'])
    await userEvent.click(within(group).getByRole('button', { name: '1D' }))
    expect(fetchHistory).toHaveBeenCalledWith('ABC', '1d', undefined)
  })

  it('intraday_table_lists_every_bar_with_time', async () => {
    const bars = ['2026-11-04T20:55Z', '2026-11-05T14:30Z', '2026-11-05T14:35Z']
    vi.mocked(fetchHistory).mockResolvedValue({ ...history, range: '1d', points: history.points.slice(0, 3).map((p, i) => ({ ...p, date: bars[i] })) })
    render(<ChartPanel symbol="ABC" initialRange="1d" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.getByRole('columnheader', { name: 'Hora' })).toBeInTheDocument()
    expect(screen.getAllByRole('rowheader')).toHaveLength(3)
    expect(screen.getByText(/en la última sesión/)).toBeInTheDocument()
  })

  it('data_table_figure_cells_use_plex_mono_class', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const cells = Array.from(document.querySelectorAll('.data-table tbody td'))
    expect(cells.length).toBeGreaterThan(0)
    // Las celdas de cifras (precio, MM50, indicadores…) llevan .num; la de marcas es texto
    const figureCells = cells.filter((c) => /\d/.test(c.textContent ?? ''))
    expect(figureCells.length).toBeGreaterThan(0)
    for (const c of figureCells) expect(c).toHaveClass('num')
  })

  it('range_for_picks_shortest', () => {
    const today = new Date('2026-11-05T12:00:00Z')
    expect(rangeFor('2026-03-01', today)).toBe('1a')
    expect(rangeFor('2025-03-01', today)).toBe('2a')
    expect(rangeFor('2022-01-01', today)).toBe('5a')
    expect(rangeFor('2018-01-01', today)).toBe('10a')
  })

  it('full_mode_default_toggles', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(box('MM50').checked).toBe(true)
    expect(box('MM200').checked).toBe(true)
    expect(box('Volumen').checked).toBe(true)
    expect(box('RSI').checked).toBe(true)
    expect(box('Bollinger').checked).toBe(false)
    expect(box('MACD').checked).toBe(false)
  })

  it('embedded_mode_only_moving_averages', async () => {
    render(<ChartPanel symbol="ABC" variant="embedded-toggles" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(box('MM50').checked).toBe(true)
    expect(box('MM200').checked).toBe(true)
    expect(box('Volumen').checked).toBe(false)
    expect(box('RSI').checked).toBe(false)
    expect(box('Bollinger').checked).toBe(false)
    expect(box('MACD').checked).toBe(false)
  })

  it('toggling_macd_shows_its_pane', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MACD' })
    expect(screen.queryByRole('img', { name: /^MACD \(/ })).toBeNull()
    await userEvent.click(box('MACD'))
    expect(screen.getByRole('img', { name: /^MACD \(/ })).toBeTruthy()
  })

  it('markers_column_in_data_table', async () => {
    render(<ChartPanel symbol="ABC" markers={[{ date: '2026-10-02', label: 'Entrada', kind: 'entry' }]} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.getByRole('columnheader', { name: 'Marca' })).toBeTruthy()
    expect(screen.getByRole('cell', { name: 'Entrada' })).toBeTruthy()
  })

  it('strict_marker_outside_range_is_not_drawn_and_is_explained', async () => {
    const { container } = render(<ChartPanel symbol="ABC" markers={[{ date: '2005-03-12', label: 'Compra ficticia', kind: 'entry', strict: true }]} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(container.querySelector('[data-marker]')).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Marca' })).toBeNull()
    expect(screen.getByText('La compra ficticia del 12 mar 2005 queda fuera del rango de la gráfica.')).toBeInTheDocument()
  })

  it('marker_note_hidden_after_manual_range', async () => {
    render(<ChartPanel symbol="ABC" markers={[{ date: '2005-03-12', label: 'Compra ficticia', kind: 'entry', strict: true }]} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.getByText(/queda fuera del rango/)).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('group', { name: 'Periodo' })).getByRole('button', { name: '5A' }))
    expect(screen.queryByText(/queda fuera del rango/)).toBeNull()
  })

  it('rangePicked se reinicia al cambiar de caso', async () => {
    const { rerender } = render(<ChartPanel symbol="ABC" markers={[{ date: '2026-10-02', label: 'Entrada', kind: 'entry' }]} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(within(screen.getByRole('group', { name: 'Periodo' })).getByRole('button', { name: '5A' }))
    rerender(<ChartPanel symbol="ABC" markers={[{ date: '2005-03-12', label: 'Compra ficticia', kind: 'entry', strict: true }]} />)
    expect(await screen.findByText(/queda fuera del rango/)).toBeInTheDocument()
  })

  it('rangePicked no se reinicia con marcas iguales en un array nuevo', async () => {
    const mk = () => [{ date: '2005-03-12', label: 'Compra ficticia', kind: 'entry' as const, strict: true }]
    const { rerender } = render(<ChartPanel symbol="ABC" markers={mk()} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(within(screen.getByRole('group', { name: 'Periodo' })).getByRole('button', { name: '5A' }))
    rerender(<ChartPanel symbol="ABC" markers={mk()} />)
    expect(screen.queryByText(/queda fuera del rango/)).toBeNull()
  })

  it('strict_marker_inside_range_is_drawn_without_note', async () => {
    const { container } = render(<ChartPanel symbol="ABC" markers={[{ date: '2026-10-02', label: 'Compra ficticia', kind: 'entry', strict: true }]} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(container.querySelector('[data-marker="Compra ficticia"]')).not.toBeNull()
    expect(screen.queryByText(/queda fuera del rango/)).toBeNull()
  })

  it('table_has_indicator_columns_when_panes_on', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.getByRole('columnheader', { name: 'Volumen' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'RSI' })).toBeTruthy()
    expect(screen.queryByRole('columnheader', { name: 'MACD' })).toBeNull()
    await userEvent.click(box('MACD'))
    expect(screen.getByRole('columnheader', { name: 'MACD' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Señal' })).toBeTruthy()
  })

  it('marker_on_weekend_goes_to_next_session_month', async () => {
    const weekend = { ...history, points: [history.points[0], history.points[1]].map((p, i) => ({ ...p, date: ['2026-05-29', '2026-06-01'][i] })) } as History
    vi.mocked(fetchHistory).mockResolvedValue(weekend)
    render(<ChartPanel symbol="ABC" markers={[{ date: '2026-05-31', label: 'Entrada', kind: 'entry' }]} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const cell = screen.getByRole('cell', { name: 'Entrada' })
    const row = cell.closest('tr')!
    expect(within(row).getByRole('rowheader').textContent).toMatch(/jun/)
  })

  it('price_label_lists_only_active_overlays', async () => {
    vi.mocked(fetchHistory).mockResolvedValue({ ...history, symbol: 'IBE.MC' })
    render(<ChartPanel symbol="IBE.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(box('MM200'))
    await userEvent.click(box('Bollinger'))
    expect(screen.getByRole('img', { name: 'Precio de IBE.MC con media de 50 sesiones y bandas de Bollinger' })).toBeTruthy()
  })

  it('full_variant_has_no_duplicate_heading', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  })

  it('bench_mode_hides_indicator_toggles', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'RSI' })
    await userEvent.click(screen.getByRole('button', { name: 'Contra índice' }))
    expect(screen.queryByRole('checkbox', { name: 'RSI' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'MM50' })).toBeNull()
    expect(screen.queryByRole('img', { name: /^RSI de 14/ })).toBeNull()
    expect(within(document.body).queryByRole('img', { name: 'Volumen negociado por sesión' })).toBeNull()
  })
})

describe('ChartPanel pares en carga', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('con peers_loading vuelve a pedir el histórico hasta que los pares estén', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const loading = { ...history, summary: { ...history.summary, peers_loading: true } } as History
    vi.mocked(fetchHistory).mockReset()
    vi.mocked(fetchHistory).mockResolvedValueOnce(loading).mockResolvedValue(history)
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(fetchHistory).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100)
    })
    expect(fetchHistory).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(fetchHistory).toHaveBeenCalledTimes(2)
  })
})

const analysis: Analysis = {
  symbol: 'BBVA.MC',
  currency: 'EUR',
  as_of: '2026-10-04',
  benchmark: { symbol: '^IBEX', name: 'IBEX 35' },
  summary: {
    price: 13, momentum_12_1: 0.18, last_month: -0.02, ma200: 8.6, dist_ma200: 0.07, high_52w: 13, dist_high_52w: 0,
    volatility: 0.24, volatility_pct: 0.3, volatility_level: 'baja', atr_pct: 0.021, drawdown: 0, max_drawdown: -0.38,
    max_drawdown_date: '2020-03-16', days_below_high: 0, beta: 1.2, rel_strength_12m: 0.05, rel_volume: 2.3, ath: null, ath_date: null, history_from: null,
  },
  zones: [{ id: 'z1', role: 'support', low: 10.5, high: 11, touches: 3, strength: 1, last_touch: '2026-03-12', flipped: false, broken_at: null, extreme: null, distance_atr: 1.4 }],
  price_zone: null,
  patterns: [],
  gaps: [],
}

function stubFetch(res: () => Response) {
  const f = vi.fn(async () => res())
  vi.stubGlobal('fetch', f)
  return f
}
const ok = () => new Response(JSON.stringify(analysis), { status: 200 })
const bbva = { ...history, symbol: 'BBVA.MC' } as History

describe('ChartPanel análisis', () => {
  // Desmontar antes de quitar los stubs: los efectos tardíos de la gráfica usan ResizeObserver
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('analyze_button_only_in_full_price_mode', async () => {
    const { unmount } = render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.getByRole('button', { name: 'Analizar' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Contra índice' }))
    expect(screen.queryByRole('button', { name: 'Analizar' })).toBeNull()
    unmount()
    render(<ChartPanel symbol="ABC" variant="embedded-toggles" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.queryByRole('button', { name: 'Analizar' })).toBeNull()
  })

  it('analyze_switches_to_candles_and_shows_panel', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    const f = stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(container.querySelector('[data-candle]')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    expect(await screen.findByText(/Describe la gráfica, no predice el precio\./)).toBeTruthy()
    expect(f).toHaveBeenCalledWith('/api/analysis/BBVA.MC/', expect.anything())
    expect(container.querySelectorAll('[data-candle]').length).toBe(4)
    await userEvent.click(screen.getByRole('button', { name: 'Quitar análisis' }))
    expect(container.querySelector('[data-candle]')).toBeNull()
    expect(screen.queryByText(/Describe la gráfica/)).toBeNull()
  })

  it('summary_panel_goes_after_chart_not_beside', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const before = (container.querySelector('.analysis-main') as HTMLElement).className
    const layoutBefore = (container.querySelector('.analysis-layout') as HTMLElement).className
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    const main = container.querySelector('.analysis-main') as HTMLElement
    const panel = screen.getByLabelText('Resumen del análisis')
    expect(main.contains(panel)).toBe(false)
    expect(main.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(main.className).toBe(before)
    // El ancho de la gráfica no depende del análisis: el contenedor no pasa a dos columnas
    expect((container.querySelector('.analysis-layout') as HTMLElement).className).toBe(layoutBefore)
  })

  it('zone_titles_share_wording_with_panel', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    const data = {
      ...analysis,
      zones: [{ ...analysis.zones[0], touches: 1, last_touch: '2024-03-12', flipped: true, extreme: 'min' as const }],
      price_zone: { id: 'zp' as const, low: 10.6, high: 10.9, touches: 0, extreme: 'max' as const },
    }
    stubFetch(() => new Response(JSON.stringify(data), { status: 200 }))
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    const title = (id: string) => container.querySelector(`[data-overlay="${id}"] title`)?.textContent
    expect(title('z1')).toBe('Soporte, 1 toque, último toque mar. 2024, mínimo de 10 años, antes resistencia')
    expect(title('zp')).toBe('Zona del precio, máximo de 10 años')
  })

  it('price_zone_title_counts_touches', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    const data = { ...analysis, price_zone: { id: 'zp' as const, low: 10.6, high: 10.9, touches: 2, extreme: null } }
    stubFetch(() => new Response(JSON.stringify(data), { status: 200 }))
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(container.querySelector('[data-overlay="zp"] title')?.textContent).toBe('Zona del precio, 2 toques')
  })

  it('analysis_resets_on_symbol_change', async () => {
    vi.mocked(fetchHistory).mockImplementation(async (s) => ({ ...history, symbol: s }) as History)
    stubFetch(ok)
    const { container, rerender } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(container.querySelector('[data-overlay]')).not.toBeNull()
    rerender(<ChartPanel symbol="SAN.MC" />)
    expect(container.querySelector('[data-overlay]')).toBeNull()
    expect(screen.queryByText(/Describe la gráfica/)).toBeNull()
    expect(await screen.findByRole('button', { name: 'Analizar' })).toBeTruthy()
  })

  it('analysis_error_restores_line_and_retries', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    const f = stubFetch(() => new Response(JSON.stringify({ error: 'Fallo de Yahoo.' }), { status: 500 }))
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    expect((await screen.findByText(/No se ha podido cargar el análisis/)).textContent).toMatch(/Fallo de Yahoo/)
    expect(container.querySelector('[data-candle]')).toBeNull()
    expect(screen.getByRole('img', { name: /^Precio de BBVA\.MC/ })).toBeTruthy()
    const btn = screen.getByRole('button', { name: 'Analizar' })
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    f.mockImplementation(() => new Promise<Response>(() => {}))
    await userEvent.click(btn)
    expect(await screen.findByText('Calculando el análisis…')).toBeTruthy()
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('analysis_error_cleared_on_symbol_change', async () => {
    vi.mocked(fetchHistory).mockImplementation(async (s) => ({ ...history, symbol: s }) as History)
    stubFetch(() => new Response(JSON.stringify({ error: 'Fallo de Yahoo.' }), { status: 500 }))
    const { rerender } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/No se ha podido cargar el análisis/)
    rerender(<ChartPanel symbol="SAN.MC" />)
    expect(screen.queryByText(/No se ha podido cargar el análisis/)).toBeNull()
    rerender(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('button', { name: 'Analizar' })
    expect(screen.queryByText(/No se ha podido cargar el análisis/)).toBeNull()
  })

  it('analysis_error_in_bench_view_does_not_reappear', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    let respond!: (r: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { respond = r })))
    render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await userEvent.click(screen.getByRole('button', { name: 'Contra índice' }))
    await act(async () => {
      respond(new Response(JSON.stringify({ error: 'Fallo de Yahoo.' }), { status: 500 }))
    })
    await userEvent.click(screen.getByRole('button', { name: 'Precio y medias' }))
    expect(screen.queryByText(/No se ha podido cargar el análisis/)).toBeNull()
    const btn = screen.getByRole('button', { name: 'Analizar' })
    expect(btn.getAttribute('aria-pressed')).toBe('false')
  })

  it('reenable_reuses_loaded_analysis', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    const f = stubFetch(ok)
    render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    await userEvent.click(screen.getByRole('button', { name: 'Quitar análisis' }))
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    expect(screen.queryByText('Calculando el análisis…')).toBeNull()
    expect(await screen.findByText(/Describe la gráfica/)).toBeTruthy()
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('analyze_button_shows_spinner_while_loading', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    let resolve!: (r: Response) => void
    const f = vi.fn(() => new Promise<Response>((r) => { resolve = r }))
    vi.stubGlobal('fetch', f)
    render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.getByRole('button', { name: 'Analizar' }).querySelector('.an-spinner')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    const btn = screen.getByRole('button', { name: 'Quitar análisis' })
    expect(btn.querySelector('.an-spinner')).not.toBeNull()
    expect(btn.getAttribute('aria-busy')).toBe('true')
    resolve(ok())
    await screen.findByText(/Describe la gráfica/)
    expect(screen.getByRole('button', { name: 'Quitar análisis' }).querySelector('.an-spinner')).toBeNull()
  })

  it('range_change_keeps_grouping_of_shown_data', async () => {
    const days = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13']
    const one = {
      ...bbva,
      range: '1a',
      points: days.map((date, i) => ({ ...history.points[0], date, open: 10 + i, high: 12 + i, low: 9 + i, close: 11 + i })),
    } as History
    vi.mocked(fetchHistory).mockImplementation((_s, r) => (r === '1a' ? Promise.resolve(one) : new Promise<History>(() => {})))
    stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(container.querySelectorAll('[data-candle]').length).toBe(7)
    await userEvent.click(screen.getByRole('button', { name: '5A' }))
    expect(container.querySelectorAll('[data-candle]').length).toBe(7)
  })

  it('weekly_candles_in_long_ranges', async () => {
    const days = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-19', '2026-10-20']
    const long = {
      ...bbva,
      range: '5a',
      points: days.map((date, i) => ({ ...history.points[0], date, open: 10 + i, high: 12 + i, low: 9 + i, close: 11 + i })),
    } as History
    vi.mocked(fetchHistory).mockResolvedValue(long)
    stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" initialRange="5a" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(container.querySelectorAll('[data-candle]').length).toBe(3)
  })

  it('monthly_candles_in_10a', async () => {
    const days = ['2026-08-05', '2026-08-06', '2026-08-20', '2026-09-01', '2026-09-15', '2026-10-05', '2026-10-06']
    const long = {
      ...bbva,
      range: '10a',
      points: days.map((date, i) => ({ ...history.points[0], date, open: 10 + i, high: 12 + i, low: 9 + i, close: 11 + i })),
    } as History
    vi.mocked(fetchHistory).mockResolvedValue(long)
    stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" initialRange="10a" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(container.querySelectorAll('[data-candle]').length).toBe(3)
  })

  it('both_sided_pattern_levels_are_not_labelled_annulment', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    const rect = { id: 'p1', type: 'rectangle', label: 'Rectángulo', start: '2026-10-01', end: '2026-10-03', low: 10, high: 13, status: 'sin confirmar', confirm: 13, invalidate: 10 }
    stubFetch(() => new Response(JSON.stringify({ ...analysis, patterns: [rect] }), { status: 200 }))
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    const low = container.querySelector('[data-badge="p1:invalidate"]')!
    expect(low.querySelector('text')!.textContent).not.toMatch(/Anul/)
    expect(low.querySelector('text')!.textContent).toBe('Rupt. inf. 10,00')
    expect(container.querySelector('[data-badge="p1:confirm"] text')!.textContent).toBe('Rupt. sup. 13,00')
  })

  it('analysis_overlays_badges', async () => {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    const zones = [
      analysis.zones[0],
      { ...analysis.zones[0], id: 'z2', role: 'resistance' as const, low: 12, high: 12.5, strength: 0.5 },
    ]
    const dbl = { id: 'p1', type: 'double_bottom', label: 'Doble suelo', start: '2026-10-01', end: '2026-10-03', low: 10, high: 12, status: 'confirmado', confirm: 12.4, invalidate: 9.8 }
    stubFetch(() => new Response(JSON.stringify({ ...analysis, zones, patterns: [dbl] }), { status: 200 }))
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    const texts = [...container.querySelectorAll('svg[aria-label^="Precio de"] text')].map((t) => t.textContent ?? '')
    expect(texts.some((t) => /^S\d 1\d,\d\d/.test(t))).toBe(true)
    expect(texts.some((t) => /^R\d 1\d,\d\d/.test(t))).toBe(true)
    expect(texts.some((t) => /^Conf\. 12,40/.test(t))).toBe(true)
    expect(texts).toContain('1')
    expect(texts.some((t) => /^Precio /.test(t))).toBe(true)
  })

  it('indicator_panes_share_the_widened_right_margin', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        cb: ResizeObserverCallback
        constructor(cb: ResizeObserverCallback) {
          this.cb = cb
        }
        observe() {
          this.cb([{ contentRect: { width: 400 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        disconnect() {}
        unobserve() {}
      },
    )
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    // Zona por encima de la escala: su insignia «12.345,67 ↑» es más ancha que el margen básico (56 px)
    const zones = [{ ...analysis.zones[0], id: 'zfar', role: 'resistance' as const, low: 12345.67, high: 12400 }]
    stubFetch(() => new Response(JSON.stringify({ ...analysis, zones }), { status: 200 }))
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    const badge = container.querySelector('[data-badge="zfar"] text')!
    expect(badge.textContent).toBe('12.345,67 ↑')
    const hit = container.querySelector('svg[aria-label^="Precio de"] rect.hit')!
    const chartRight = Number(hit.getAttribute('x')) + Number(hit.getAttribute('width'))
    expect(chartRight).toBeLessThan(400 - 56)
    const panes = container.querySelectorAll('.indicator-pane')
    expect(panes.length).toBeGreaterThan(0)
    for (const pane of panes) {
      const grid = pane.querySelector('line.grid, line.baseline')!
      expect(Number(grid.getAttribute('x2'))).toBeCloseTo(chartRight, 5)
    }
  })

  it('falls_back_to_close_line_without_ohlc', async () => {
    const bare = { ...bbva, points: bbva.points.map((p) => ({ ...p, open: null, high: null, low: null })) } as unknown as History
    vi.mocked(fetchHistory).mockResolvedValue(bare)
    stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(container.querySelector('[data-candle]')).toBeNull()
    expect(container.querySelector('svg[aria-label^="Precio de"] path[stroke="var(--series-1)"]')).not.toBeNull()
  })

  it('weekly_candle_uses_first_non_null_open', async () => {
    const days = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-12', '2026-10-13']
    const long = {
      ...bbva,
      range: '5a',
      points: days.map((date, i) => ({ ...history.points[0], date, open: i === 0 ? null : 10 + i, high: 12 + i, low: 9 + i, close: 11 + i })),
    } as unknown as History
    vi.mocked(fetchHistory).mockResolvedValue(long)
    stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" initialRange="5a" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(container.querySelectorAll('[data-candle]').length).toBe(2)
  })
})

describe('ChartPanel leyenda con velas', () => {
  // Desmontar antes de quitar los stubs: los efectos tardíos de la gráfica usan ResizeObserver
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const legend = (c: HTMLElement) => Array.from(c.querySelectorAll('.legend li')).map((li) => li.textContent)

  async function analyzed(h: History, range?: '5a') {
    vi.mocked(fetchHistory).mockResolvedValue(h)
    stubFetch(ok)
    const r = render(<ChartPanel symbol="BBVA.MC" initialRange={range} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    return r
  }

  it('legend_names_daily_candles', async () => {
    const { container } = await analyzed(bbva)
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(legend(container)).toContain('Velas diarias')
    expect(legend(container)).not.toContain('Precio')
  })

  it('legend_names_weekly_candles', async () => {
    const { container } = await analyzed({ ...bbva, range: '5a' } as History, '5a')
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(legend(container)).toContain('Velas semanales')
    expect(legend(container)).not.toContain('Precio')
  })

  it('legend_says_price_without_ohlc', async () => {
    const bare = { ...bbva, points: bbva.points.map((p) => ({ ...p, open: null, high: null, low: null })) } as unknown as History
    const { container } = await analyzed(bare)
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(legend(container)).toContain('Precio')
    expect(container.querySelector('[data-candle]')).toBeNull()
  })

  it('legend_says_price_when_analysis_off', async () => {
    const { container } = await analyzed(bbva)
    expect(legend(container)).toContain('Precio')
    expect(legend(container)).not.toContain('Velas diarias')
  })
})


describe('ChartPanel cambio de valor', () => {
  it('keeps_previous_chart_dimmed_until_new_symbol_loads', async () => {
    let resolve!: (h: History) => void
    vi.mocked(fetchHistory).mockImplementation(async (s) =>
      s === 'ABC' ? history : new Promise<History>((r) => { resolve = r }),
    )
    const { container, rerender } = render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const path = container.querySelector('svg path')
    rerender(<ChartPanel symbol="XYZ" />)
    // Sin esqueleto: la gráfica anterior sigue, atenuada
    expect(container.querySelector('.chart-skeleton')).toBeNull()
    expect(container.querySelector('.chart-area.is-loading')).not.toBeNull()
    await act(async () => resolve({ ...history, symbol: 'XYZ' }))
    expect(container.querySelector('.chart-area.is-loading')).toBeNull()
    // Mismo SVG: se actualiza en sitio, sin volver a montar la gráfica
    expect(container.querySelector('svg path')).toBe(path)
  })
})

describe('ChartPanel contra su sector o industria', () => {
  const groupBenchmarks = [
    { symbol: 'IDX', name: 'Índice' },
    { symbol: 'group:sector', name: 'Sector: Utilities' },
    { symbol: 'group:industry', name: 'Industria: Utilities - Regulated Electric' },
  ]
  const withGroups = (extra: Partial<History> = {}) => ({ ...history, benchmarks: groupBenchmarks, ...extra }) as History
  const industry = (summaryExtra = {}) =>
    withGroups({
      benchmark: groupBenchmarks[2],
      points: history.points.map((p, i) => ({ ...p, bench_rel: 100 + i, bench_low: 99 + i, bench_high: 101 + i })),
      summary: { return: 0.12, bench_return: 0.05, excess: 0.07, rank: { better_than: 14, of: 22 }, peers_count: 22, few_peers: false, ...summaryExtra },
    })

  it('offers_sector_and_industry_and_draws_dashed_band_with_rank_sentence', async () => {
    vi.mocked(fetchHistory).mockImplementation(async (_s, _r, b) => (b === 'group:industry' ? industry() : withGroups()))
    const { container } = render(<ChartPanel symbol="IBE.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const select = screen.getByRole('combobox', { name: 'Índice de referencia' })
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Índice', 'Sector: Utilities', 'Industria: Utilities - Regulated Electric'])
    await userEvent.click(screen.getByRole('button', { name: 'Contra índice' }))
    await userEvent.selectOptions(select, 'group:industry')
    expect(fetchHistory).toHaveBeenLastCalledWith('IBE.MC', '1a', 'group:industry', undefined)
    const summary = await screen.findByText(/mejor que 14 de 22/)
    expect(summary.textContent).toMatch(/12,0\s?%/)
    expect(summary.textContent).toMatch(/media del grupo/)
    expect(container.querySelector('[data-band="bench"]')).not.toBeNull()
    expect(container.querySelector('path[stroke-dasharray]')).not.toBeNull()
  })

  it('peers_selector_only_for_spanish_stocks_with_group', async () => {
    vi.mocked(fetchHistory).mockImplementation(async (s, _r, b) => ({ ...(b === 'group:industry' ? industry() : withGroups()), symbol: s }) as History)
    render(<ChartPanel symbol="IBE.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.queryByRole('combobox', { name: 'Empresas del grupo' })).toBeNull()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Índice de referencia' }), 'group:industry')
    const peers = await screen.findByRole('combobox', { name: 'Empresas del grupo' })
    expect(within(peers).getAllByRole('option').map((o) => o.textContent)).toEqual(['Solo IBEX 35', 'IBEX 35 + S&P 500'])
    await userEvent.selectOptions(peers, 'both')
    expect(fetchHistory).toHaveBeenLastCalledWith('IBE.MC', '1a', 'group:industry', 'both')
  })

  it('cambiar las empresas del grupo marca la gráfica como cargando', async () => {
    let resolve!: (h: History) => void
    vi.mocked(fetchHistory).mockImplementation((s, _r, b, p) =>
      p === 'both' ? new Promise<History>((r) => { resolve = r }) : Promise.resolve({ ...(b === 'group:industry' ? industry() : withGroups()), symbol: s } as History),
    )
    const { container } = render(<ChartPanel symbol="IBE.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Índice de referencia' }), 'group:industry')
    const peers = await screen.findByRole('combobox', { name: 'Empresas del grupo' })
    await waitFor(() => expect(container.querySelector('.chart-area.is-loading')).toBeNull())
    await userEvent.selectOptions(peers, 'both')
    expect(container.querySelector('.chart-area.is-loading')).not.toBeNull()
    await act(async () => resolve({ ...industry(), symbol: 'IBE.MC' }))
    expect(container.querySelector('.chart-area.is-loading')).toBeNull()
  })

  it('no_peers_selector_for_us_stock', async () => {
    vi.mocked(fetchHistory).mockImplementation(async (s) => ({ ...industry(), symbol: s }) as History)
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Índice de referencia' }), 'group:industry')
    await screen.findByText(/mejor que 14 de 22/)
    expect(screen.queryByRole('combobox', { name: 'Empresas del grupo' })).toBeNull()
  })

  it('few_peers_warning', async () => {
    vi.mocked(fetchHistory).mockImplementation(async () => industry({ few_peers: true }))
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Contra índice' }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Índice de referencia' }), 'group:industry')
    expect(await screen.findByText('Pocas empresas en el grupo: la franja dice poco.')).toBeInTheDocument()
  })

  it('intraday_ranges_drop_group_options', async () => {
    vi.mocked(fetchHistory).mockImplementation(async (_s, r) => (r === '1d' ? ({ ...history, range: '1d' } as History) : industry()))
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Índice de referencia' }), 'group:industry')
    await screen.findByText(/mejor que 14 de 22/)
    await userEvent.click(within(screen.getByRole('group', { name: 'Periodo' })).getByRole('button', { name: '1D' }))
    expect(fetchHistory).toHaveBeenLastCalledWith('ABC', '1d', undefined)
    const select = await screen.findByRole('combobox', { name: 'Índice de referencia' })
    expect(within(select).getAllByRole('option')).toHaveLength(1)
  })
})

describe('ChartPanel rango esperado', () => {
  // 20 días laborables desde el jueves 2026-11-05 (la sesión 6 es el jueves 12)
  const fanDates: string[] = []
  for (let d = new Date('2026-11-05T00:00:00Z'); fanDates.length < 20; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) fanDates.push(d.toISOString().slice(0, 10))
  }
  const last = history.points[history.points.length - 1].close
  const okRange = (extra: Partial<RangeResponse> = {}): RangeResponse => ({
    symbol: 'ABC',
    status: 'ok',
    as_of: '2026-10-04',
    last_close: last,
    extrapolated: false,
    earnings: null,
    horizons: [1, 5, 20].map((h) => ({ h, q10: last * (1 - 0.01 * h), q25: last * (1 - 0.005 * h), q50: last, q75: last * (1 + 0.005 * h), q90: last * (1 + 0.01 * h) })),
    fan: fanDates.map((date, i) => ({ date, step: i + 1, q10: last * (1 - 0.01 * (i + 1)), q25: last * (1 - 0.005 * (i + 1)), q50: last, q75: last * (1 + 0.005 * (i + 1)), q90: last * (1 + 0.01 * (i + 1)) })),
    model: { trained: '2026-10-01', coverage80: 0.79, coverage50: 0.5 },
    ...extra,
  })
  const legendTexts = (c: HTMLElement) => Array.from(c.querySelectorAll('.legend li')).map((li) => li.textContent)

  it('pinta abanico con status ok', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange())
    const { container } = render(<ChartPanel symbol="ABC" />)
    await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    expect(legendTexts(container)).toEqual(expect.arrayContaining(['Rango 80 %', 'Rango 50 %']))
    expect(container.querySelectorAll('[data-band]')).toHaveLength(2)
    // La gráfica se alarga 20 posiciones: al enfocarla, el último punto es la última fecha del abanico
    fireEvent.focus(container.querySelector('rect.hit')!)
    expect(container.querySelector('.tip-date')!.textContent).toContain('2 dic')
  })

  it('el tooltip del abanico da el rango de mañana, una semana y un mes', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange())
    const { container } = render(<ChartPanel symbol="ABC" />)
    await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    fireEvent.focus(container.querySelector('rect.hit')!)
    const tip = container.querySelector('.tooltip')!.textContent!
    expect(tip).toContain('Mañana')
    expect(tip).toContain('1 semana')
    expect(tip).toContain('1 mes')
    expect(tip).toMatch(/−1,0 % a \+1,0 %/)
    expect(tip).not.toMatch(/subirá|bajará/)
  })

  it('sin modelo no pinta abanico', async () => {
    const { container } = render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await waitFor(() => expect(fetchRange).toHaveBeenCalled())
    expect(await screen.findByText('Rango esperado: todavía no hay modelo; se entrena con la tarea nocturna.')).toBeInTheDocument()
    expect(legendTexts(container)).not.toContain('Rango 80 %')
    expect(container.querySelector('[data-band]')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/error|No se ha podido/i)).toBeNull()
  })

  it('nota de precios sin ajustar en vista diaria', async () => {
    const nota = 'Precios sin ajustar por dividendos, como en Investing. La rentabilidad del periodo sí los incluye.'
    const first = render(<ChartPanel symbol="ABC" />)
    expect(await first.findByText(nota)).toHaveClass('chart-note')
    first.unmount()
    vi.mocked(fetchHistory).mockResolvedValue({ ...history, range: '1d' } as History)
    render(<ChartPanel symbol="ABC" initialRange="1d" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.queryByText(nota)).toBeNull()
  })

  it('la nota de precios sin ajustar no sale en la vista contra el índice', async () => {
    const nota = 'Precios sin ajustar por dividendos, como en Investing. La rentabilidad del periodo sí los incluye.'
    render(<ChartPanel symbol="ABC" />)
    expect(await screen.findByText(nota)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Contra índice' }))
    expect(screen.queryByText(nota)).toBeNull()
  })

  it('intradía no pide rango', async () => {
    vi.mocked(fetchHistory).mockResolvedValue({ ...history, range: '1d' } as History)
    render(<ChartPanel symbol="ABC" initialRange="1d" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(fetchRange).not.toHaveBeenCalled()
  })

  it('marca de resultados', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange({ earnings: { date: '2026-11-12', session: 6 } }))
    const { container } = render(<ChartPanel symbol="ABC" />)
    expect(await screen.findByText('R · resultados jue 12')).toBeInTheDocument()
    expect(container.querySelector('[data-marker="R · resultados jue 12"] line.marker-event')).not.toBeNull()
  })

  it('con as_of anterior al último punto no repite fechas y arranca en el último cierre', async () => {
    // El abanico llega con fechas desde el 4 oct, que ya es el último punto de la gráfica; su last_close no coincide con el de la gráfica
    const stale: string[] = []
    for (let d = new Date('2026-10-04T00:00:00Z'); stale.length < 20; d.setUTCDate(d.getUTCDate() + 1)) {
      if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) stale.push(d.toISOString().slice(0, 10))
    }
    stale.unshift('2026-10-04')
    const base = okRange()
    vi.mocked(fetchRange).mockResolvedValue({
      ...base,
      as_of: '2026-10-02',
      last_close: 99,
      fan: stale.slice(0, 20).map((date, i) => ({ date, step: i + 1, q10: 98, q25: 98.5, q50: 99, q75: 99.5, q90: 100 })),
    })
    const { container } = render(<ChartPanel symbol="ABC" />)
    await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    const hit = container.querySelector('rect.hit')!
    fireEvent.focus(hit)
    const seen: string[] = []
    const rows: string[] = []
    for (let i = 0; i < 23; i++) {
      seen.push(container.querySelector('.tip-date')!.textContent!)
      rows.push(container.querySelector('.tooltip')!.textContent!)
      fireEvent.keyDown(hit, { key: 'ArrowLeft' })
    }
    // 4 puntos de la gráfica + 19 del abanico (el del 4 oct se descarta): ningún día repetido
    const unique = seen.filter((d, i) => seen.indexOf(d) === i)
    expect(unique.length).toBe(23)
    // En el último punto de la gráfica (13 de cierre) el abanico nace del cierre de la gráfica, no del last_close de la respuesta
    const lastChart = rows[19]
    expect(lastChart).toMatch(/13/)
    expect(lastChart).not.toMatch(/99/)
  })

  it('la R va en la sesión del abanico con la fecha real del anuncio', async () => {
    const x = async (extra: Partial<RangeResponse>) => {
      vi.mocked(fetchRange).mockResolvedValue(okRange(extra))
      const r = render(<ChartPanel symbol="ABC" />)
      const el = await waitFor(() => {
        const found = r.container.querySelector('[data-marker^="R ·"]')
        expect(found).not.toBeNull()
        return found!
      })
      const out = { label: el.getAttribute('data-marker'), x: el.querySelector('line')!.getAttribute('x1') }
      r.unmount()
      return out
    }
    // La sesión 6 del abanico es el jueves 12; el anuncio es el miércoles 11 tras el cierre
    const mismoDia = await x({ earnings: { date: '2026-11-12', session: 6 } })
    const otroDia = await x({ earnings: { date: '2026-11-11', session: 6 } })
    expect(otroDia.label).toBe('R · resultados mié 11')
    expect(otroDia.x).toBe(mismoDia.x)
  })

  it('con la gráfica agrupada no pinta abanico ni la R', async () => {
    const weekly = { ...bbva, range: '5a' } as History
    vi.mocked(fetchHistory).mockResolvedValue(weekly)
    vi.mocked(fetchRange).mockResolvedValue(okRange({ symbol: 'BBVA.MC', earnings: { date: '2026-11-12', session: 6 } }))
    stubFetch(ok)
    const { container } = render(<ChartPanel symbol="BBVA.MC" initialRange="5a" />)
    await screen.findByText('El rango esperado solo se pinta en la gráfica diaria (hasta 1 año).')
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    expect(legendTexts(container)).toContain('Velas semanales')
    expect(legendTexts(container)).not.toContain('Rango 80 %')
    expect(container.querySelector('[data-band]')).toBeNull()
    expect(container.querySelector('[data-marker^="R ·"]')).toBeNull()
    vi.unstubAllGlobals()
  })

  it('nota de extrapolado', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange({ extrapolated: true }))
    render(<ChartPanel symbol="ABC" />)
    expect(await screen.findByText('extrapolado: este valor no está entre los que entrenan el modelo')).toBeInTheDocument()
  })

  it('nota del dividendo previsto en el abanico', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange({ dividend: { date: '2026-11-20', amount: 0.7 } }))
    const { container } = render(<ChartPanel symbol="ABC" />)
    await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    const expected = `Incluye el dividendo previsto del ${dayUtc('2026-11-20')} (${fmtMoney(0.7, 'EUR')}), estimado con el último pagado.`.replace(/\s/g, ' ')
    expect(screen.getByText(expected)).toHaveClass('chart-note')
  })

  it('sin dividendo no hay nota de dividendo', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange({ dividend: null }))
    const { container } = render(<ChartPanel symbol="ABC" />)
    await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    expect(screen.queryByText(/dividendo previsto/)).toBeNull()
  })

  it('conmutador oculta el abanico', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange({ earnings: { date: '2026-11-12', session: 6 } }))
    const { container } = render(<ChartPanel symbol="ABC" />)
    await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    expect(box('Rango esperado').checked).toBe(true)
    await userEvent.click(box('Rango esperado'))
    expect(legendTexts(container)).not.toContain('Rango 80 %')
    expect(container.querySelector('[data-band]')).toBeNull()
    expect(screen.queryByText('R · resultados jue 12')).toBeNull()
  })

  it('un fondo no pide rango', async () => {
    render(<ChartPanel symbol="ABC" kind="MUTUALFUND" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(fetchRange).not.toHaveBeenCalled()
  })

  it('el abanico no pinta la mediana', async () => {
    vi.mocked(fetchRange).mockResolvedValue(okRange())
    const { container } = render(<ChartPanel symbol="ABC" />)
    await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    expect(legendTexts(container)).toContain('Rango 50 %')
    expect(legendTexts(container)).not.toContain('Mediana')
    expect(container.querySelector('[data-series="range-median"]')).toBeNull()
    expect(container.innerHTML).not.toContain('range-median')
  })

  describe('nota de estado', () => {
    const NOTE_TRAINING = 'Rango esperado: el modelo se está entrenando (tarda unos minutos). Aparecerá solo.'
    afterEach(() => {
      cleanup()
      vi.useRealTimers()
    })

    it('entrenando enseña la nota y vuelve a pedir', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.mocked(fetchRange).mockResolvedValueOnce({ symbol: 'ABC', status: 'entrenando' }).mockResolvedValue(okRange())
      const { container } = render(<ChartPanel symbol="ABC" />)
      expect(await screen.findByText(NOTE_TRAINING)).toBeInTheDocument()
      expect(RANGE_RETRY_MS).toBe(30_000)
      expect(fetchRange).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RANGE_RETRY_MS + 100)
      })
      expect(fetchRange).toHaveBeenCalledTimes(2)
      await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
      expect(screen.queryByText(NOTE_TRAINING)).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RANGE_RETRY_MS * 2)
      })
      expect(fetchRange).toHaveBeenCalledTimes(2)
    })

    const NOTE_NO_MODEL = 'Rango esperado: todavía no hay modelo; se entrena con la tarea nocturna.'

    it('sin modelo enseña su nota', async () => {
      render(<ChartPanel symbol="ABC" />)
      expect(await screen.findByText(NOTE_NO_MODEL)).toBeInTheDocument()
    })

    it('sin modelo dice que se entrena por la noche y no vuelve a pedir', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      render(<ChartPanel symbol="ABC" />)
      expect(await screen.findByText(NOTE_NO_MODEL)).toHaveClass('chart-note')
      expect(fetchRange).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RANGE_RETRY_MS * 2)
      })
      expect(fetchRange).toHaveBeenCalledTimes(1)
    })

    it('entrenando vuelve a pedir', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.mocked(fetchRange).mockResolvedValueOnce({ symbol: 'ABC', status: 'entrenando' }).mockResolvedValue(okRange())
      const { container } = render(<ChartPanel symbol="ABC" />)
      expect(await screen.findByText(NOTE_TRAINING)).toBeInTheDocument()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RANGE_RETRY_MS + 100)
      })
      expect(fetchRange).toHaveBeenCalledTimes(2)
      await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
    })

    it('datos atrasados', async () => {
      vi.mocked(fetchRange).mockResolvedValue({ symbol: 'ABC', status: 'datos_atrasados', as_of: '2026-11-04' })
      const { container } = render(<ChartPanel symbol="ABC" />)
      const note = await screen.findByText(`Rango esperado: los datos de los demás valores son del ${dayUtc('2026-11-04')}; falta la actualización nocturna.`)
      expect(note).toHaveClass('chart-note')
      expect(legendTexts(container)).not.toContain('Rango 80 %')
      expect(container.querySelector('[data-band]')).toBeNull()
    })

    it('abanico con una sesión de desfase', async () => {
      const nota = `Rango esperado calculado con el cierre del ${dayUtc('2026-10-04')}: los demás valores se actualizan por la noche.`
      vi.mocked(fetchRange).mockResolvedValue(okRange({ behind: 1 }))
      const { container } = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
      expect(screen.getByText(nota)).toHaveClass('chart-note')
      cleanup()
      vi.mocked(fetchRange).mockResolvedValue(okRange({ behind: 0 }))
      const second = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(second.container)).toContain('Rango 80 %'))
      expect(screen.queryByText(nota)).toBeNull()
      cleanup()
      vi.mocked(fetchRange).mockResolvedValue(okRange())
      const third = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(third.container)).toContain('Rango 80 %'))
      expect(screen.queryByText(nota)).toBeNull()
    })

    it('modelo sin renovar', async () => {
      const nota = `Rango esperado: el modelo es del ${dayUtc('2026-10-01')} y la tarea nocturna no lo ha renovado.`
      vi.mocked(fetchRange).mockResolvedValue(okRange({ model: { trained: '2026-10-01', coverage80: 0.79, coverage50: 0.5, stale: true } }))
      const { container } = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
      expect(screen.getByText(nota)).toHaveClass('chart-note')
      cleanup()
      vi.mocked(fetchRange).mockResolvedValue(okRange({ model: { trained: '2026-10-01', coverage80: 0.79, coverage50: 0.5, stale: false } }))
      const second = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(second.container)).toContain('Rango 80 %'))
      expect(screen.queryByText(nota)).toBeNull()
    })

    it('nota del entrenamiento con series viejas', async () => {
      const model = { trained: '2026-11-10', coverage80: 0.79, coverage50: 0.5, stale: false }
      vi.mocked(fetchRange).mockResolvedValue(okRange({ model: { ...model, stale_inputs: 37 } }))
      const { container } = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
      expect(screen.getByText('Rango esperado: el modelo se entrenó con precios sin actualizar de 37 valores.')).toHaveClass('chart-note')
      cleanup()
      vi.mocked(fetchRange).mockResolvedValue(okRange({ model: { ...model, stale_inputs: 1 } }))
      const second = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(second.container)).toContain('Rango 80 %'))
      expect(screen.getByText('Rango esperado: el modelo se entrenó con precios sin actualizar de 1 valor.')).toHaveClass('chart-note')
    })

    it('sin stale_inputs no hay nota del entrenamiento', async () => {
      const model = { trained: '2026-11-10', coverage80: 0.79, coverage50: 0.5, stale: false }
      vi.mocked(fetchRange).mockResolvedValue(okRange({ model: { ...model, stale_inputs: 0 } }))
      const { container } = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(container)).toContain('Rango 80 %'))
      expect(screen.queryByText(/se entrenó con precios sin actualizar/)).toBeNull()
      cleanup()
      vi.mocked(fetchRange).mockResolvedValue(okRange({ model }))
      const second = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(legendTexts(second.container)).toContain('Rango 80 %'))
      expect(screen.queryByText(/se entrenó con precios sin actualizar/)).toBeNull()
    })

    it('la nota del rango se anuncia desde una región que ya estaba montada y vacía', async () => {
      let answer: (r: RangeResponse) => void = () => {}
      vi.mocked(fetchRange).mockImplementation(() => new Promise<RangeResponse>((resolve) => { answer = resolve }))
      const { container } = render(<ChartPanel symbol="ABC" />)
      await screen.findByText('Ver los datos en tabla')
      await waitFor(() => expect(fetchRange).toHaveBeenCalled())
      const before = Array.from(container.querySelectorAll('[role="status"]'))
      await act(async () => {
        answer({ symbol: 'ABC', status: 'sin_modelo' })
      })
      const region = (await screen.findByText(NOTE_NO_MODEL)).closest('[role="status"]')
      expect(region).not.toBeNull()
      expect(before).toContain(region)
    })

    it('al cambiar de valor deja de volver a pedir', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.mocked(fetchHistory).mockImplementation(async (s) => ({ ...history, symbol: s }) as History)
      vi.mocked(fetchRange).mockResolvedValue({ symbol: 'ABC', status: 'entrenando' })
      const { rerender, unmount } = render(<ChartPanel symbol="ABC" />)
      await screen.findByText(NOTE_TRAINING)
      expect(fetchRange).toHaveBeenCalledTimes(1)
      vi.mocked(fetchRange).mockImplementation(() => new Promise<RangeResponse>(() => {}))
      rerender(<ChartPanel symbol="XYZ" />)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
      })
      expect(vi.mocked(fetchRange).mock.calls.filter(([s]) => s === 'ABC')).toHaveLength(1)
      unmount()
      vi.mocked(fetchRange).mockClear()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
      })
      expect(fetchRange).not.toHaveBeenCalled()
    })

    it('al desmontar con la nota de entrenando no vuelve a pedir', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.mocked(fetchRange).mockResolvedValue({ symbol: 'ABC', status: 'entrenando' })
      const { unmount } = render(<ChartPanel symbol="ABC" />)
      await screen.findByText(NOTE_TRAINING)
      unmount()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
      })
      expect(fetchRange).toHaveBeenCalledTimes(1)
    })

    it('calidad insuficiente, sin datos y fallo dicen su motivo', async () => {
      const casos: [() => void, string][] = [
        [() => vi.mocked(fetchRange).mockResolvedValue({ symbol: 'ABC', status: 'calidad_insuficiente' }), 'Rango esperado: el último modelo no pasó el control de calidad y no se pinta.'],
        [() => vi.mocked(fetchRange).mockResolvedValue({ symbol: 'ABC', status: 'sin_datos' }), 'Rango esperado: este valor no tiene historia suficiente.'],
        [() => vi.mocked(fetchRange).mockRejectedValue(new Error('boom')), 'Rango esperado: no se pudo calcular ahora.'],
      ]
      for (const [prepare, text] of casos) {
        cleanup()
        prepare()
        render(<ChartPanel symbol="ABC" />)
        expect(await screen.findByText(text)).toBeInTheDocument()
      }
    })

    it('un fallo de la petición no vuelve a pedir solo', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.mocked(fetchRange).mockRejectedValue(new Error('boom'))
      render(<ChartPanel symbol="ABC" />)
      await screen.findByText('Rango esperado: no se pudo calcular ahora.')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(RANGE_RETRY_MS * 2)
      })
      expect(fetchRange).toHaveBeenCalledTimes(1)
    })

    it('en la gráfica semanal dice que solo se pinta en la diaria', async () => {
      vi.mocked(fetchHistory).mockResolvedValue({ ...history, range: '5a' } as History)
      vi.mocked(fetchRange).mockResolvedValue(okRange())
      const { container } = render(<ChartPanel symbol="ABC" initialRange="5a" />)
      expect(await screen.findByText('El rango esperado solo se pinta en la gráfica diaria (hasta 1 año).')).toBeInTheDocument()
      expect(container.querySelector('[data-band]')).toBeNull()
      expect(legendTexts(container)).not.toContain('Rango 80 %')
    })

    it('sin marcar el conmutador no hay nota', async () => {
      render(<ChartPanel symbol="ABC" />)
      await screen.findByText('Rango esperado: todavía no hay modelo; se entrena con la tarea nocturna.')
      await userEvent.click(box('Rango esperado'))
      expect(screen.queryByText(/^Rango esperado:/)).toBeNull()
    })

    it('en intradía no hay nota', async () => {
      vi.mocked(fetchHistory).mockResolvedValue({ ...history, range: '1d' } as History)
      render(<ChartPanel symbol="ABC" initialRange="1d" />)
      await screen.findByRole('checkbox', { name: 'MM50' })
      expect(screen.queryByText(/^Rango esperado:/)).toBeNull()
      expect(screen.queryByText(/solo se pinta en la gráfica diaria/)).toBeNull()
    })

    it('mientras no llega la primera respuesta no hay nota', async () => {
      vi.mocked(fetchRange).mockImplementation(() => new Promise<RangeResponse>(() => {}))
      render(<ChartPanel symbol="ABC" />)
      await screen.findByRole('checkbox', { name: 'MM50' })
      await waitFor(() => expect(fetchRange).toHaveBeenCalled())
      expect(screen.queryByText(/^Rango esperado:/)).toBeNull()
    })
  })
})

describe('ChartPanel niveles cercanos', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const zone = (id: string, role: 'support' | 'resistance', low: number, high: number, strength = 1) => ({ ...analysis.zones[0], id, role, low, high, strength })
  // Precio 13: las dos de soporte y resistencia más lejanas (por encima y por debajo de la escala) quedan a más del 50 %
  const far = [zone('zs1', 'support', 2, 3, 1), zone('zs2', 'support', 3, 4, 2), zone('zr1', 'resistance', 30, 31, 1), zone('zr2', 'resistance', 40, 41, 3)]
  // Dentro de la escala: una cercana (17 %) y una lejos (35 %)
  const mixed = [zone('znear', 'support', 10.5, 11), zone('zfar', 'support', 8.2, 8.6)]

  async function open(zones: unknown[], extra: Record<string, unknown> = {}) {
    vi.mocked(fetchHistory).mockResolvedValue(bbva)
    stubFetch(() => new Response(JSON.stringify({ ...analysis, zones, ...extra }), { status: 200 }))
    const view = render(<ChartPanel symbol="BBVA.MC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
    await screen.findByText(/Describe la gráfica/)
    return view
  }
  const overlayIds = (c: HTMLElement) => [...c.querySelectorAll('svg[aria-label^="Precio de"] [data-overlay]')].map((g) => g.getAttribute('data-overlay'))

  it('todas las zonas lejos: solo la más fuerte de cada lado y el botón con N', async () => {
    const { container } = await open(far)
    const badges = [...container.querySelectorAll('svg[aria-label^="Precio de"] [data-badge]')].map((b) => [b.getAttribute('data-badge'), b.querySelector('text')!.textContent])
    expect(badges.filter(([id]) => String(id).startsWith('z'))).toEqual(expect.arrayContaining([['zr2', expect.stringMatching(/↑$/)], ['zs2', expect.stringMatching(/↓$/)]]))
    expect(badges.filter(([id]) => String(id).startsWith('z'))).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Ver todos los niveles (2)' })).toBeInTheDocument()
  })

  it('«Ver todos los niveles» pinta todas y pasa a «Solo los cercanos»', async () => {
    const { container } = await open(mixed)
    expect(overlayIds(container)).toEqual(['znear'])
    await userEvent.click(screen.getByRole('button', { name: 'Ver todos los niveles (1)' }))
    expect(overlayIds(container)).toEqual(['znear', 'zfar'])
    await userEvent.click(screen.getByRole('button', { name: 'Solo los cercanos' }))
    expect(overlayIds(container)).toEqual(['znear'])
    expect(screen.getByRole('button', { name: 'Ver todos los niveles (1)' })).toBeInTheDocument()
  })

  it('la elección no se guarda', async () => {
    const first = await open(mixed)
    await userEvent.click(screen.getByRole('button', { name: 'Ver todos los niveles (1)' }))
    expect(overlayIds(first.container)).toContain('zfar')
    first.unmount()
    const second = await open(mixed)
    expect(overlayIds(second.container)).toEqual(['znear'])
    expect(screen.getByRole('button', { name: 'Ver todos los niveles (1)' })).toBeInTheDocument()
  })

  it('sin zonas ocultas no hay botón', async () => {
    await open([zone('znear', 'support', 10.5, 11)])
    expect(screen.queryByRole('button', { name: /Ver todos los niveles|Solo los cercanos/ })).toBeNull()
  })

  it('confirmaciones, anulaciones, medias y precio salen siempre', async () => {
    const dbl = { id: 'p1', type: 'double_bottom', label: 'Doble suelo', start: '2026-10-01', end: '2026-10-03', low: 10, high: 12, status: 'confirmado', confirm: 12.4, invalidate: 9.8 }
    const { container } = await open(far, { patterns: [dbl] })
    const texts = [...container.querySelectorAll('svg[aria-label^="Precio de"] text')].map((t) => t.textContent ?? '')
    expect(texts.some((t) => /^Conf\. 12,40/.test(t))).toBe(true)
    expect(texts.some((t) => /^Anul\. 9,80/.test(t))).toBe(true)
    expect(texts.some((t) => /^Precio /.test(t))).toBe(true)
    expect(texts).toContain('M50')
    expect(texts).toContain('M200')
  })

  it('la lista de niveles del panel sigue con todos y su numeración', async () => {
    const { container } = await open(far)
    const panel = container.querySelector('.analysis-panel')!
    const badges = [...panel.querySelectorAll('.an-list .an-badge')].map((b) => b.textContent)
    expect(badges.sort()).toEqual(['R1', 'R2', 'S1', 'S2'])
  })
})

describe('ChartPanel avisos y rótulos', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })
  const NOTA = 'Sin conexión con Yahoo: precios guardados hasta el 4 de noviembre.'

  it('con offline la gráfica pinta la nota «Sin conexión con Yahoo: precios guardados hasta el 4 de noviembre.»', async () => {
    vi.mocked(fetchHistory).mockResolvedValue({ ...history, offline: true, stored_until: '2026-11-04' } as History)
    render(<ChartPanel symbol="ABC" />)
    expect(await screen.findByText(NOTA)).toHaveClass('chart-note')
  })

  it('sin offline no hay nota', async () => {
    render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    expect(screen.queryByText(/Sin conexión con Yahoo/)).toBeNull()
  })

  it('en 2A, 5A y 10A la línea de estado dice que el rango solo se pinta en la diaria hasta 1 año y ninguna otra nota dice lo contrario', async () => {
    const LINEA = 'El rango esperado solo se pinta en la gráfica diaria (hasta 1 año).'
    for (const range of ['2a', '5a', '10a'] as const) {
      cleanup()
      vi.mocked(fetchHistory).mockResolvedValue({ ...history, range } as History)
      const { container } = render(<ChartPanel symbol="ABC" initialRange={range} />)
      expect(await screen.findByText(LINEA)).toBeInTheDocument()
      const notas = [...container.querySelectorAll('.chart-note, .legend-note')].map((n) => n.textContent ?? '')
      expect(notas.filter((t) => /rango esperado/i.test(t))).toEqual([LINEA])
      // Ni la leyenda ni un title dicen que el rango se pinte en estos periodos
      expect([...container.querySelectorAll('[title]')].map((e) => e.getAttribute('title')).filter((t) => /rango/i.test(t ?? ''))).toEqual([])
    }
  })

  it('las medias dicen «Media 50 sesiones» y «Media 200 sesiones» en semanal y mensual', async () => {
    for (const [range, velas] of [['5a', 'semanal'], ['10a', 'mensual']] as const) {
      cleanup()
      vi.mocked(fetchHistory).mockResolvedValue({ ...bbva, range } as History)
      stubFetch(ok)
      const { container } = render(<ChartPanel symbol="BBVA.MC" initialRange={range} />)
      await screen.findByRole('checkbox', { name: 'MM50' })
      await userEvent.click(screen.getByRole('button', { name: 'Analizar' }))
      await screen.findByText(/Describe la gráfica/)
      const leyenda = [...container.querySelectorAll('.legend li')].map((li) => li.textContent)
      expect(leyenda, velas).toEqual(expect.arrayContaining(['Media 50 sesiones', 'Media 200 sesiones']))
    }
  })

  it('en diaria las medias siguen siendo «Media 50» y «Media 200»', async () => {
    const { container } = render(<ChartPanel symbol="ABC" />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const leyenda = [...container.querySelectorAll('.legend li')].map((li) => li.textContent)
    expect(leyenda).toEqual(expect.arrayContaining(['Media 50', 'Media 200']))
  })

  it('el RSI intradía dice «de 14 velas» y el diario «de 14 sesiones»', async () => {
    vi.mocked(fetchHistory).mockResolvedValue({ ...history, range: '1d' } as History)
    render(<ChartPanel symbol="ABC" initialRange="1d" />)
    expect(await screen.findByRole('img', { name: /^RSI de 14 velas,/ })).toBeInTheDocument()
    cleanup()
    vi.mocked(fetchHistory).mockResolvedValue(history)
    render(<ChartPanel symbol="ABC" />)
    expect(await screen.findByRole('img', { name: /^RSI de 14 sesiones,/ })).toBeInTheDocument()
  })

  describe('con el rango esperado', () => {
    const fanDates = ['2026-11-10', '2026-11-11', '2026-11-12']
    const last = history.points[history.points.length - 1].close
    const okRange = (extra: Partial<RangeResponse> = {}): RangeResponse => ({
      symbol: 'ABC',
      status: 'ok',
      as_of: '2026-10-04',
      last_close: last,
      extrapolated: false,
      earnings: null,
      horizons: [1, 5, 20].map((h) => ({ h, q10: last * (1 - 0.01 * h), q25: last * (1 - 0.005 * h), q50: last, q75: last * (1 + 0.005 * h), q90: last * (1 + 0.01 * h) })),
      fan: fanDates.map((date, i) => ({ date, step: i + 1, q10: last * 0.99, q25: last * 0.995, q50: last, q75: last * 1.005, q90: last * 1.01 })),
      model: { trained: '2026-10-01', coverage80: 0.79, coverage50: 0.5 },
      ...extra,
    })

    it('las notas de desfase y de modelo sin renovar están en una región role="status"', async () => {
      vi.mocked(fetchRange).mockResolvedValue(okRange({ behind: 1, model: { trained: '2026-10-01', coverage80: 0.79, coverage50: 0.5, stale: true } }))
      render(<ChartPanel symbol="ABC" />)
      const desfase = await screen.findByText(/Rango esperado calculado con el cierre del/)
      const renovar = screen.getByText(/la tarea nocturna no lo ha renovado/)
      expect(desfase.closest('[role="status"]')).not.toBeNull()
      expect(renovar.closest('[role="status"]')).toBe(desfase.closest('[role="status"]'))
    })

    it('con behind = 1 el tooltip del primer día del abanico dice la fecha «mar 10 nov» y no «Mañana»', async () => {
      vi.mocked(fetchRange).mockResolvedValue(okRange({ behind: 1 }))
      const { container } = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(container.querySelector('[data-band]')).not.toBeNull())
      fireEvent.focus(container.querySelector('rect.hit')!)
      const tip = container.querySelector('.tooltip')!.textContent!
      expect(tip).toContain('mar 10 nov')
      expect(tip).not.toContain('Mañana')
    })

    it('con behind = 0 el tooltip sigue diciendo «Mañana»', async () => {
      vi.mocked(fetchRange).mockResolvedValue(okRange({ behind: 0 }))
      const { container } = render(<ChartPanel symbol="ABC" />)
      await waitFor(() => expect(container.querySelector('[data-band]')).not.toBeNull())
      fireEvent.focus(container.querySelector('rect.hit')!)
      expect(container.querySelector('.tooltip')!.textContent).toContain('Mañana')
    })
  })
})
