import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Opportunities from './Opportunities'
import { fetchOpportunities } from './api'

vi.mock('./SavedWatch', () => ({
  default: ({ selected, onPick, onGoToTests, active }: { selected: string | null; onPick: (s: string) => void; onGoToTests: () => void; active?: boolean }) => (
    <div data-testid="saved-watch" data-selected={selected ?? ''} data-active={String(active)}>
      <button onClick={() => onPick('ITX.MC')}>pick</button>
      <button onClick={onGoToTests}>go</button>
    </div>
  ),
}))

vi.mock('./api', () => ({
  fetchOpportunities: vi.fn(),
  refreshUniverse: vi.fn(async () => ({})),
  addSymbol: vi.fn(async () => ({})),
}))

const opp = (i: number, extra: Record<string, unknown> = {}) => ({
  symbol: `S${i}.MC`, name: `Valor ${i}`, region: 'EU', kind: 'EQUITY', currency: 'EUR', ok: true, price: 10 + i,
  from_52w_high: -0.2 - i / 100, pe: 12, forward_pe: null, market_cap: null, dividend_yield: null,
  spark_3m: [10, 11, 12, 11, 13],
  reasons: [{ kind: 'drop', value: -0.2 }], in_zone: true,
  ...extra,
})

function mount(n: number, onPick = vi.fn(), scan?: unknown) {
  vi.mocked(fetchOpportunities).mockResolvedValue({ results: Array.from({ length: n }, (_, i) => opp(i)), scan } as never)
  render(<Opportunities watchlist={[]} selected={null} onPick={onPick} onAdded={() => {}} />)
  return onPick
}

const headline = () => Array.from(document.querySelectorAll('.headline-line')).map((l) => l.textContent?.replace(/\s+/g, ' ').trim())
const figure = (label: string) => screen.getByText(label).closest('.day-figure') as HTMLElement

beforeEach(() => {
  localStorage.clear()
  vi.mocked(fetchOpportunities).mockReset()
})

describe('titular y cifras', () => {
  it('headline_counts_results_in_my_list', async () => {
    mount(3)
    await waitFor(() => expect(headline()).toEqual(['3 valores de Mi lista', 'cumplen hoy tus umbrales.']))
  })

  it('headline_names_the_index', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'ibex35' }))
    mount(4)
    await waitFor(() => expect(headline()).toEqual(['4 valores del IBEX 35', 'cumplen hoy tus umbrales.']))
  })

  it('headline_singular', async () => {
    mount(1)
    await waitFor(() => expect(headline()).toEqual(['1 valor de Mi lista', 'cumple hoy tus umbrales.']))
  })

  it('figures_biggest_drop_lowest_pe_and_watched', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({
      results: [opp(0, { pe: 14 }), opp(1, { from_52w_high: -0.4, pe: -3 }), opp(2, { pe: 9 })],
    } as never)
    render(<Opportunities watchlist={[]} watchedCount={3} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await screen.findByText('Mayor caída desde el máximo')
    expect(within(figure('Mayor caída desde el máximo')).getByText(/S1\.MC/)).toHaveTextContent('-40')
    expect(within(figure('PER más bajo')).getByText(/S2\.MC/)).toHaveTextContent('9')
    expect(within(figure('Valores mirados')).getByText('3')).toBeInTheDocument()
  })

  it('figures_always_three_with_dash_when_data_is_missing', async () => {
    // Sin PER positivo y con «Valores mirados» aún sin llegar: siguen las tres cifras
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: [opp(0, { pe: null }), opp(1, { pe: -2 })] } as never)
    render(<Opportunities watchlist={[]} watchedCount={null} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await screen.findByText('Mayor caída desde el máximo')
    expect(document.querySelectorAll('.day-figure')).toHaveLength(3)
    expect(figure('PER más bajo').querySelector('dd')).toHaveTextContent('—')
    expect(figure('Valores mirados').querySelector('dd')).toHaveTextContent('—')
  })

  it('figures_keep_three_when_no_result_has_a_drop', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: [opp(0, { from_52w_high: null, pe: 9 })] } as never)
    render(<Opportunities watchlist={[]} watchedCount={4} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await screen.findByText('PER más bajo')
    expect(document.querySelectorAll('.day-figure')).toHaveLength(3)
    expect(figure('Mayor caída desde el máximo').querySelector('dd')).toHaveTextContent('—')
  })

  it('no_figures_without_results', async () => {
    mount(0)
    await waitFor(() => expect(headline()[0]).toMatch(/Ningún valor/))
    expect(document.querySelector('.day-figures')).toBeNull()
  })

  it('headline_names_the_section_when_the_first_request_fails', async () => {
    vi.mocked(fetchOpportunities).mockRejectedValue(new Error('Sin conexión'))
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Sin conexión')
    expect(headline()).toEqual(['Oportunidades'])
    expect(document.querySelector('.headline.is-loading')).toBeNull()
  })

  it('figure_watched_uses_scan_count_in_an_index', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'sp500' }))
    mount(2, vi.fn(), { running: false, updated_at: '2027-01-01T10:00:00Z', error: '', count: 503 })
    await screen.findByText('Valores mirados')
    expect(within(figure('Valores mirados')).getByText('503')).toBeInTheDocument()
  })
})

describe('tabla de oportunidades', () => {
  it('table_has_one_row_per_result_with_zone_mark_and_spark', async () => {
    mount(5)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(5))
    expect(document.querySelectorAll('.zone-tag')).toHaveLength(5)
    expect(document.querySelectorAll('.track-table tbody .spark')).toHaveLength(5)
    expect(document.querySelector('.opps-bento')).toBeNull()
    expect(document.querySelector('.opp-card')).toBeNull()
  })

  it('table_has_forward_pe_column_between_per_and_div', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({
      results: [opp(0, { pe: 12, forward_pe: 10.4, dividend_yield: 0.03 }), opp(1, { forward_pe: null })],
    } as never)
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(2))
    const heads = Array.from(document.querySelectorAll('.track-table thead th')).map((h) => h.textContent?.trim())
    const i = heads.findIndex((h) => h?.startsWith('PER adel.'))
    expect(i).toBeGreaterThan(-1)
    expect(heads[i - 1]).toMatch(/^PER/)
    expect(heads[i + 1]).toMatch(/^Div\./)
    const cells = (r: number) => Array.from(document.querySelectorAll('.track-table tbody tr')[r].children)
    expect(cells(0)[i].textContent).toBe('10,4')
    expect(cells(0)[i]).toHaveClass('num')
    expect(cells(1)[i].textContent).toBe('–')
  })

  it('zone_hit_marks_the_criterion_cell', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({
      results: [
        opp(0, { from_52w_high: -0.3, pe: 30, reasons: [{ kind: 'drop', value: -0.3 }] }),
        opp(1, { from_52w_high: -0.05, pe: 10, reasons: [{ kind: 'pe', value: 10 }] }),
        opp(2, { from_52w_high: -0.3, pe: 10, reasons: [{ kind: 'drop', value: -0.3 }, { kind: 'pe', value: 10 }] }),
      ],
    } as never)
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(3))
    const hits = Array.from(document.querySelectorAll('.track-table tbody tr')).map((r) => r.querySelectorAll('.zone-hit').length)
    expect(hits).toEqual([1, 1, 2])
  })

  it('row_click_opens_profile_and_no_view_in_chart_title', async () => {
    const onPick = mount(2)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(2))
    expect(document.querySelector('[title="Ver en el gráfico"]')).toBeNull()
    const row = document.querySelectorAll('.track-table tbody tr')[1] as HTMLElement
    await userEvent.click(row.querySelector('.nm')!)
    expect(onPick).toHaveBeenCalledWith('S1.MC', row.querySelector('button.sym'))
  })

  it('show_all_button_counts_table_rows', async () => {
    mount(30)
    const btn = await screen.findByRole('button', { name: 'Mostrar los 30' })
    expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(25)
    await userEvent.click(btn)
    expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(30)
  })

  it('sorting_by_pe_orders_all_rows', async () => {
    const pes = [30, 10, 50, 20, 40]
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: pes.map((pe, i) => opp(i, { pe })) } as never)
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(5))
    await userEvent.click(screen.getByRole('button', { name: /^PER/ }))
    const rows = document.querySelectorAll('.track-table tbody tr')
    expect(Array.from(rows).map((r) => r.querySelector('button.sym')?.textContent)).toEqual(['S1.MC', 'S3.MC', 'S0.MC', 'S4.MC', 'S2.MC'])
  })
})

describe('umbrales', () => {
  it('threshold_fields_refetch_with_new_values', async () => {
    mount(2)
    await waitFor(() => expect(fetchOpportunities).toHaveBeenCalledWith('watchlist', 0.15, 15))
    const drop = screen.getByLabelText('Caída mínima desde el máximo de 52 semanas, en %')
    await userEvent.clear(drop)
    await userEvent.type(drop, '30')
    await waitFor(() => expect(fetchOpportunities).toHaveBeenCalledWith('watchlist', 0.3, 15))
  })

  it('empty_thresholds_ask_for_one', async () => {
    mount(2)
    await userEvent.clear(screen.getByLabelText('Caída mínima desde el máximo de 52 semanas, en %'))
    await userEvent.clear(screen.getByLabelText('PER máximo'))
    expect(await screen.findByText('Escribe al menos un umbral para buscar oportunidades.')).toBeInTheDocument()
  })
})

describe('modo Qué mirar', () => {
  const group = () => screen.getByRole('group', { name: 'Qué mirar' })

  it('mode_group_sits_above_everything_with_criteria_pressed', async () => {
    mount(2)
    await waitFor(() => expect(headline()[0]).toMatch(/valores/))
    expect(within(group()).getByRole('button', { name: 'Caída y PER' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(group()).getByRole('button', { name: 'Pruebas guardadas' })).toHaveAttribute('aria-pressed', 'false')
    expect(group()).toHaveClass('seg')
    expect(group().querySelector('.seg-pill')).not.toBeNull()
    const section = document.querySelector('section.opps')!
    expect(section.firstElementChild).toContainElement(group())
  })

  it('saved_mode_hides_criteria_screen_and_back_keeps_thresholds_and_universe', async () => {
    mount(2)
    await waitFor(() => expect(headline()[0]).toMatch(/valores/))
    await userEvent.click(within(screen.getByRole('group', { name: 'Dónde buscar' })).getByRole('button', { name: 'IBEX 35' }))
    const drop = screen.getByLabelText('Caída mínima desde el máximo de 52 semanas, en %')
    await userEvent.clear(drop)
    await userEvent.type(drop, '33')
    await userEvent.click(within(group()).getByRole('button', { name: 'Pruebas guardadas' }))
    expect(screen.getByTestId('saved-watch')).toBeInTheDocument()
    expect(screen.queryByLabelText('Caída mínima desde el máximo de 52 semanas, en %')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Dónde buscar' })).toBeNull()
    expect(document.querySelector('.headline')).toBeNull()
    expect(document.querySelector('.day-figures')).toBeNull()
    expect(document.querySelector('.track-table')).toBeNull()
    expect(document.querySelector('.opps-rule')).toBeNull()
    await userEvent.click(within(group()).getByRole('button', { name: 'Caída y PER' }))
    expect(screen.queryByTestId('saved-watch')).toBeNull()
    expect(screen.getByLabelText('Caída mínima desde el máximo de 52 semanas, en %')).toHaveValue('33')
    expect(within(screen.getByRole('group', { name: 'Dónde buscar' })).getByRole('button', { name: 'IBEX 35' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('saved_mode_passes_selected_and_pick_and_go_to_tests', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'watchlist', mode: 'saved' }))
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: [] } as never)
    const onPick = vi.fn()
    const onGoToTests = vi.fn()
    render(<Opportunities watchlist={[]} selected="AAA" onPick={onPick} onAdded={() => {}} onGoToTests={onGoToTests} />)
    expect(screen.getByTestId('saved-watch')).toHaveAttribute('data-selected', 'AAA')
    await userEvent.click(screen.getByRole('button', { name: 'pick' }))
    expect(onPick).toHaveBeenCalledWith('ITX.MC')
    await userEvent.click(screen.getByRole('button', { name: 'go' }))
    expect(onGoToTests).toHaveBeenCalledTimes(1)
  })

  it('mode_is_remembered_in_local_storage', async () => {
    mount(1)
    await userEvent.click(within(group()).getByRole('button', { name: 'Pruebas guardadas' }))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('oportunidades')!).mode).toBe('saved'))
    expect(JSON.parse(localStorage.getItem('oportunidades')!)).toMatchObject({ drop: '15', pe: '15', universe: 'watchlist' })
  })

  it('saved_mode_tells_saved_watch_whether_the_tab_is_active', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'watchlist', mode: 'saved' }))
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: [] } as never)
    const props = { watchlist: [], selected: null, onPick: () => {}, onAdded: () => {} }
    const { rerender } = render(<Opportunities {...props} active={false} />)
    expect(screen.getByTestId('saved-watch')).toHaveAttribute('data-active', 'false')
    rerender(<Opportunities {...props} active />)
    expect(screen.getByTestId('saved-watch')).toHaveAttribute('data-active', 'true')
  })

  it('stored_saved_mode_opens_saved', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'watchlist', mode: 'saved' }))
    mount(1)
    expect(screen.getByTestId('saved-watch')).toBeInTheDocument()
    expect(within(group()).getByRole('button', { name: 'Pruebas guardadas' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('unknown_stored_mode_falls_back_to_criteria', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'watchlist', mode: 'raro' }))
    mount(1)
    expect(screen.queryByTestId('saved-watch')).toBeNull()
    expect(within(group()).getByRole('button', { name: 'Caída y PER' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('cumple tus umbrales', () => {
  const NOTE = 'La lista incluye también los que cumplen solo uno de los dos umbrales, sin marca.'

  it('solo marca las filas con in_zone y el titular las cuenta', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({
      results: [opp(0), opp(1, { in_zone: false }), opp(2, { in_zone: false })],
    } as never)
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(3))
    expect(document.querySelectorAll('.zone-tag')).toHaveLength(1)
    expect(headline()).toEqual(['1 valor de Mi lista', 'cumple hoy tus umbrales.'])
  })

  it('sin ninguna fila con in_zone el titular dice Ningún valor', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: [opp(0, { in_zone: false })] } as never)
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await waitFor(() => expect(headline()).toEqual(['Ningún valor de Mi lista', 'cumple hoy tus umbrales.']))
  })

  it('la nota de la lista sale si hay filas sin marca', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: [opp(0), opp(1, { in_zone: false })] } as never)
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    expect(await screen.findByText(NOTE)).toBeInTheDocument()
  })

  it('la nota de la lista no sale si todas llevan la marca', async () => {
    mount(2)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(2))
    expect(screen.queryByText(NOTE)).toBeNull()
  })
})

describe('CR-3: zona según r.reasons', () => {
  it('zone_mark_follows_row_reasons_while_the_threshold_is_typed', async () => {
    vi.mocked(fetchOpportunities).mockResolvedValue({ results: [opp(0, { from_52w_high: -0.2, pe: 12, reasons: [{ kind: 'pe', value: 12 }] })] } as never)
    render(<Opportunities watchlist={[]} selected={null} onPick={() => {}} onAdded={() => {}} />)
    await waitFor(() => expect(document.querySelectorAll('.track-table tbody tr')).toHaveLength(1))
    const drop = screen.getByLabelText('Caída mínima desde el máximo de 52 semanas, en %')
    await userEvent.clear(drop)
    await userEvent.type(drop, '10') // -20 % cumpliría el 10 del campo, pero el servidor aún no lo ha dicho
    expect(screen.getByText('cumple tus umbrales')).toBeInTheDocument()
    const hits = document.querySelectorAll('.track-table tbody .zone-hit')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toHaveTextContent('12')
    expect(hits[0]).not.toHaveClass('down')
  })
})
