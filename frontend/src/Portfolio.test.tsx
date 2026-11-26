import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Portfolio as PortfolioData } from './api'
import { fmtEur } from './format'
import Portfolio from './Portfolio'

vi.mock('./ClassificationEditor', () => ({ default: () => null }))

const base: PortfolioData = {
  totals: { value: 12663, invested: 11000, contributed: 11000, gain: 1663, gain_pct: 0.1512, complete: true },
  positions: [
    {
      id: 1, name: 'Cartera Mixta', kind: 'FUND', source: 'MANUAL', symbol: '', currency: 'EUR',
      value: 9498, invested: 8000, contributed: 8000, gain: 1498, gain_pct: 0.187, annualized_return: 0.1,
      price_ok: true, closed: false, last_valuation_date: '2026-10-30', first_date: '2025-01-10',
    },
    {
      id: 2, name: 'Fondo Renta Fija', kind: 'FUND', source: 'YAHOO', symbol: '0P0001.F', currency: 'EUR',
      value: 3165, invested: 3000, contributed: 3000, gain: 165, gain_pct: 0.055, annualized_return: 0.05,
      price_ok: true, closed: false, last_valuation_date: null, first_date: '2025-03-01',
    },
  ],
  series: {
    dates: ['2026-10-01', '2026-10-02', '2026-10-03'],
    value: [12000, 12300, 12663],
    invested: [11000, 11000, 11000],
    positions: { '1': [9000, 9200, 9498], '2': [3000, 3100, 3165] },
  },
}

const breakdown = {
  total: 12663,
  pending: false,
  nodes: [
    { id: 'asset:EQUITY', level: 'asset', name: 'Renta variable', value: 12663, weight: 1, contributed: 11000, gain: 1663, gain_pct: 0.1512, children: [], positions: [] },
  ],
}

let calls: { url: string; init?: RequestInit }[]

function mockFetch(data: PortfolioData) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      if (init?.method === 'POST') return new Response('{}', { status: 201 })
      if (String(url) === '/api/portfolio/breakdown/') return new Response(JSON.stringify(breakdown), { status: 200 })
      const detail = /^\/api\/portfolio\/positions\/(\d+)\/$/.exec(String(url))
      if (detail) {
        const row = data.positions.find((p) => p.id === Number(detail[1]))
        return new Response(
          JSON.stringify({ ...row, movements: [], valuations: [], series: { dates: [], value: [], invested: [] }, pe: null, from_52w_high: null }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify(data), { status: 200 })
    }),
  )
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  )
  mockFetch(base)
})

const headlineText = () =>
  Array.from(document.querySelectorAll('.headline-line')).map((l) => (l.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' ')

describe('Mi cartera', () => {
  it('shows_totals_and_rows', async () => {
    render(<Portfolio />)
    expect(await screen.findByText('12.663,00 €')).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Cartera Mixta/ })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Fondo Renta Fija/ })).toBeInTheDocument()
  })

  it('breakdown_sits_between_the_chart_and_the_positions_table', async () => {
    render(<Portfolio />)
    const block = await screen.findByRole('region', { name: 'Reparto' })
    await within(block).findByRole('button', { name: /Renta variable/ })
    const chart = screen.getByRole('img', { name: /evolución/i })
    const table = screen.getByRole('table', { name: 'Posiciones' })
    expect(chart.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(block.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('breakdown_reloads_when_the_portfolio_changes', async () => {
    render(<Portfolio />)
    await screen.findByRole('button', { name: /Renta variable/ })
    const loads = () => calls.filter((c) => c.url === '/api/portfolio/breakdown/').length
    expect(loads()).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Apuntar movimiento' }))
    await userEvent.type(screen.getByLabelText('Importe (€)'), '500')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(loads()).toBe(2))
  })

  it('position_lines_start_hidden_and_toggle', async () => {
    render(<Portfolio />)
    const box = await screen.findByRole('checkbox', { name: 'Cartera Mixta' })
    expect(box).not.toBeChecked()
    const chart = screen.getByRole('img', { name: /evolución/i }).closest('.chart') as HTMLElement
    expect(within(chart).queryByText('Cartera Mixta')).not.toBeInTheDocument()
    await userEvent.click(box)
    expect(box).toBeChecked()
    expect(within(chart).getByText('Cartera Mixta')).toBeInTheDocument()
  })

  it('headline says neither when gain rounds to zero', async () => {
    mockFetch({ ...base, totals: { ...base.totals, gain_pct: 0.0004 } })
    render(<Portfolio />)
    await screen.findByRole('row', { name: /Cartera Mixta/ })
    const text = headlineText()
    expect(text).toContain('y ni gana ni pierde desde que empezaste')
    expect(text).not.toContain('0,0 %')
  })

  it('manual position without contributions shows dash', async () => {
    const manualRow = {
      ...base.positions[0], id: 3, name: 'Piso', value: 1200, invested: 0, contributed: 0, gain: null, gain_pct: null, annualized_return: null,
    }
    mockFetch({ ...base, totals: { ...base.totals, value: 1200 }, positions: [manualRow] })
    render(<Portfolio />)
    const row = await screen.findByRole('row', { name: /Piso/ })
    const cell = within(row).getByTitle('Apunta lo que aportaste para calcular la ganancia')
    expect(cell).toHaveTextContent('—')
    expect(headlineText()).toMatch(/\(sin las posiciones a mano sin aportado\)\.$/)
  })

  it('position rows have no aria-selected', async () => {
    render(<Portfolio />)
    const row = await screen.findByRole('row', { name: /Fondo Renta Fija/ })
    expect(row).not.toHaveAttribute('aria-selected')
    await userEvent.click(row)
    expect(screen.getByRole('row', { name: /Fondo Renta Fija/ })).not.toHaveAttribute('aria-selected')
    expect(within(row).getByRole('button', { name: 'Fondo Renta Fija' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('clicking_row_selects_position', async () => {
    render(<Portfolio />)
    const row = await screen.findByRole('row', { name: /Fondo Renta Fija/ })
    const btn = within(row).getByRole('button', { name: 'Fondo Renta Fija' })
    expect(btn).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(row)
    expect(within(screen.getByRole('row', { name: /Fondo Renta Fija/ })).getByRole('button', { name: 'Fondo Renta Fija' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows_warning_when_a_price_is_missing', async () => {
    mockFetch({ ...base, totals: { ...base.totals, complete: false } })
    render(<Portfolio />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Falta el precio de alguna posición; el total no la incluye.',
    )
  })

  it('empty_state', async () => {
    mockFetch({
      totals: { value: 0, invested: 0, contributed: 0, gain: 0, gain_pct: null, complete: true },
      positions: [],
      series: { dates: [], value: [], invested: [], positions: {} },
    })
    render(<Portfolio />)
    expect(await screen.findByRole('button', { name: 'Añadir posición' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('add_manual_movement_posts_amount', async () => {
    render(<Portfolio />)
    await userEvent.click(await screen.findByRole('button', { name: 'Apuntar movimiento' }))
    await userEvent.type(screen.getByLabelText('Importe (€)'), '500')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    const post = calls.find((c) => c.init?.method === 'POST')
    expect(post?.url).toBe('/api/portfolio/positions/1/movements/')
    expect(JSON.parse(post!.init!.body as string)).toMatchObject({ amount_eur: 500 })
  })

  it('botón Apuntar dividendo abre su formulario', async () => {
    render(<Portfolio />)
    await userEvent.click(await screen.findByRole('button', { name: 'Apuntar dividendo' }))
    expect(screen.getByRole('form', { name: 'Apuntar dividendo' })).toBeInTheDocument()
  })

  it('la cabecera dice cuánto de la ganancia son dividendos', async () => {
    mockFetch({ ...base, totals: { ...base.totals, dividends: 312.4 } })
    const { unmount } = render(<Portfolio />)
    expect(await screen.findByText(/De ellos, 312,40.€ en dividendos/)).toBeInTheDocument()
    unmount()
    mockFetch({ ...base, totals: { ...base.totals, dividends: 0 } })
    const second = render(<Portfolio />)
    await screen.findByRole('button', { name: 'Añadir posición' })
    expect(screen.queryByText(/en dividendos/)).not.toBeInTheDocument()
    second.unmount()
    mockFetch(base)
    render(<Portfolio />)
    await screen.findByRole('button', { name: 'Añadir posición' })
    expect(screen.queryByText(/en dividendos/)).not.toBeInTheDocument()
  })

  it('new_yahoo_stock_is_posted_as_equity', async () => {
    render(<Portfolio />)
    await userEvent.click(await screen.findByRole('button', { name: 'Añadir posición' }))
    await userEvent.type(screen.getByLabelText('Nombre'), 'BBVA')
    await userEvent.selectOptions(screen.getByLabelText('Tipo'), 'Acción')
    await userEvent.selectOptions(screen.getByLabelText('Fuente del valor'), 'Yahoo')
    await userEvent.type(screen.getByLabelText('Símbolo de Yahoo'), 'BBVA.MC')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    const post = calls.find((c) => c.init?.method === 'POST')
    expect(post?.url).toBe('/api/portfolio/positions/')
    expect(JSON.parse(post!.init!.body as string)).toEqual({ name: 'BBVA', kind: 'EQUITY', source: 'YAHOO', symbol: 'BBVA.MC' })
  })

  it('saving_a_movement_reloads_the_open_detail', async () => {
    render(<Portfolio />)
    await userEvent.click(await screen.findByRole('row', { name: /Cartera Mixta/ }))
    await screen.findByRole('region', { name: 'Posición Cartera Mixta' })
    const detailCalls = () => calls.filter((c) => c.url === '/api/portfolio/positions/1/').length
    expect(detailCalls()).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Apuntar movimiento' }))
    await userEvent.type(screen.getByLabelText('Importe (€)'), '500')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(detailCalls()).toBe(2))
  })

  it('movement_price_label_names_the_currency', async () => {
    const usd = { ...base, positions: [base.positions[0], { ...base.positions[1], currency: 'USD' }] }
    mockFetch(usd)
    render(<Portfolio />)
    await userEvent.click(await screen.findByRole('button', { name: 'Apuntar movimiento' }))
    await userEvent.selectOptions(screen.getByLabelText('Posición'), 'Fondo Renta Fija')
    expect(screen.getByLabelText('Precio (USD)')).toBeInTheDocument()
  })

  it('selected_position_series_is_pressed', async () => {
    render(<Portfolio />)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Cartera Mixta' }))
    const chart = screen.getByRole('img', { name: /evolución/i }).closest('.chart') as HTMLElement
    const btn = within(chart).getByRole('button', { name: 'Cartera Mixta' })
    expect(btn).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(btn)
    expect(within(chart).getByRole('button', { name: 'Cartera Mixta' })).toHaveAttribute('aria-pressed', 'true')
  })

  describe('posiciones cerradas', () => {
    const closedRow = (id: number, name: string, gain: number, gainPct: number) => ({
      ...base.positions[1], id, name, value: 0, invested: -gain, contributed: 1000, gain, gain_pct: gainPct,
      annualized_return: 0.08, closed: true,
    })
    const withClosed = (...rows: ReturnType<typeof closedRow>[]) =>
      mockFetch({
        ...base,
        positions: [...base.positions, ...rows],
        series: {
          ...base.series,
          positions: { ...base.series.positions, ...Object.fromEntries(rows.map((r) => [String(r.id), [500, 200, 0]])) },
        },
      })
    const block = () => document.querySelector('details.pf-closed') as HTMLDetailsElement | null

    it('las cerradas van en un bloque plegado «Cerradas (N)» debajo de las vivas', async () => {
      withClosed(closedRow(3, 'Telefónica', 112.4, 0.1124))
      render(<Portfolio />)
      const live = await screen.findByRole('table', { name: 'Posiciones' })
      expect(within(live).queryByText('Telefónica')).not.toBeInTheDocument()
      expect(within(live).getByText('Cartera Mixta')).toBeInTheDocument()
      const details = block()!
      expect(details).not.toBeNull()
      expect(details).not.toHaveAttribute('open')
      expect(details.querySelector('summary')).toHaveTextContent('Cerradas (1)')
      expect(live.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const closed = within(details).getByRole('table', { name: 'Posiciones cerradas', hidden: true })
      const row = within(closed).getByRole('row', { name: /Telefónica/, hidden: true })
      expect(row).toHaveTextContent('+112,40 €')
      expect(row).toHaveTextContent('+11,2 %')
      expect(within(closed).getAllByRole('columnheader', { hidden: true }).map((h) => h.textContent)).toEqual(['Posición', 'Ganancia', 'Fuente'])
    })

    it('sin cerradas no hay bloque', async () => {
      render(<Portfolio />)
      await screen.findByRole('table', { name: 'Posiciones' })
      expect(block()).toBeNull()
      expect(screen.queryByText(/Cerradas \(/)).not.toBeInTheDocument()
    })

    it('todas cerradas: aviso sin tabla de vivas y el bloque plegado', async () => {
      mockFetch({
        ...base,
        positions: [closedRow(3, 'Telefónica', 112.4, 0.1124), closedRow(4, 'Repsol', -20, -0.02)],
        series: { ...base.series, positions: { '3': [500, 200, 0], '4': [500, 200, 0] } },
      })
      render(<Portfolio />)
      expect(await screen.findByText('No tienes posiciones abiertas.')).toBeInTheDocument()
      expect(screen.queryByRole('table', { name: 'Posiciones' })).not.toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Reparto' })).not.toBeInTheDocument()
      expect(calls.some((c) => c.url === '/api/portfolio/breakdown/')).toBe(false)
      expect(block()).not.toHaveAttribute('open')
      expect(block()!.querySelector('summary')).toHaveTextContent('Cerradas (2)')
    })

    it('el bloque se pliega y se despliega con su summary', async () => {
      withClosed(closedRow(3, 'Telefónica', 112.4, 0.1124))
      render(<Portfolio />)
      await screen.findByRole('table', { name: 'Posiciones' })
      await userEvent.click(block()!.querySelector('summary')!)
      expect(block()).toHaveAttribute('open')
      await userEvent.click(block()!.querySelector('summary')!)
      expect(block()).not.toHaveAttribute('open')
    })

    it('elegir una cerrada desde la gráfica despliega el bloque', async () => {
      withClosed(closedRow(3, 'Telefónica', 112.4, 0.1124))
      render(<Portfolio />)
      await userEvent.click(await screen.findByRole('checkbox', { name: 'Telefónica' }))
      const chart = screen.getByRole('img', { name: /evolución/i }).closest('.chart') as HTMLElement
      expect(block()).not.toHaveAttribute('open')
      await userEvent.click(within(chart).getByRole('button', { name: 'Telefónica' }))
      expect(block()).toHaveAttribute('open')
      expect(await screen.findByRole('region', { name: 'Posición Telefónica' })).toBeInTheDocument()
    })
  })

  describe('titular', () => {
    const noGain = (over: Partial<PortfolioData['positions'][number]>) => ({
      ...base.positions[0], id: 3, name: 'Piso', value: 1200, invested: 0, contributed: 0, gain: null, gain_pct: null,
      annualized_return: null, ...over,
    })

    it('titular sin ganancia en ninguna posición no añade «sin las posiciones a mano sin aportado»', async () => {
      const totals = { ...base.totals, value: 1200, gain: 0, gain_pct: null }
      mockFetch({ ...base, totals, positions: [noGain({})] })
      const { unmount } = render(<Portfolio />)
      await screen.findByRole('row', { name: /Piso/ })
      expect(headlineText()).toMatch(/sin ganancia calculada todavía\.$/)
      expect(headlineText()).not.toContain('sin aportado')
      unmount()
      mockFetch({
        ...base,
        totals: { ...totals, complete: false },
        positions: [noGain({}), noGain({ id: 4, name: 'Sin precio', value: null, price_ok: false })],
      })
      render(<Portfolio />)
      await screen.findByRole('row', { name: /Sin precio/ })
      expect(headlineText()).toMatch(/sin ganancia calculada todavía \(sin las posiciones sin precio\)\.$/)
    })
  })

  describe('titular', () => {
    const lines = () => {
      const ls = Array.from(document.querySelectorAll('.headline-line')).map((l) => (l.textContent ?? '').replace(/\s/g, ' ').replace(/ +/g, ' ').trim())
      return ls
    }
    const norm = (t: string) => t.replace(/\s/g, ' ')
    const withTotals = (totals: Partial<PortfolioData['totals']>) => mockFetch({ ...base, totals: { ...base.totals, ...totals } })

    it('portfolio_headline_gain', async () => {
      withTotals({ value: 12345, gain_pct: 0.082, complete: true })
      render(<Portfolio />)
      await screen.findByRole('row', { name: /Cartera Mixta/ })
      expect(lines()).toEqual([norm(`Tu cartera vale ${fmtEur(12345)}`), 'y gana un 8,2 % desde que empezaste.'])
    })

    it('portfolio_headline_loss_abs', async () => {
      withTotals({ gain_pct: -0.032 })
      render(<Portfolio />)
      await screen.findByRole('row', { name: /Cartera Mixta/ })
      expect(lines()[1]).toBe('y pierde un 3,2 % desde que empezaste.')
    })

    it('portfolio_headline_incomplete', async () => {
      withTotals({ complete: false })
      render(<Portfolio />)
      await screen.findByRole('row', { name: /Cartera Mixta/ })
      expect(lines()[1]).toBe('y gana un 15,1 % desde que empezaste (sin las posiciones sin precio).')
    })

    it('portfolio_headline_no_gain', async () => {
      withTotals({ gain_pct: null })
      render(<Portfolio />)
      await screen.findByRole('row', { name: /Cartera Mixta/ })
      expect(lines()[1]).toBe('sin ganancia calculada todavía.')
    })

    it('portfolio_headline_no_value', async () => {
      withTotals({ value: null, complete: false })
      render(<Portfolio />)
      await screen.findByRole('row', { name: /Cartera Mixta/ })
      expect(lines()).toEqual(['Tu cartera aún no tiene valor.', 'Falta el precio de alguna posición.'])
    })

    it('portfolio_headline_empty', async () => {
      mockFetch({
        totals: { value: 0, invested: 0, contributed: 0, gain: 0, gain_pct: null, complete: true },
        positions: [],
        series: { dates: [], value: [], invested: [], positions: {} },
      })
      render(<Portfolio />)
      await screen.findByRole('button', { name: 'Añadir posición' })
      expect(lines()).toEqual(['Aún no tienes posiciones.', 'Añade la primera para empezar.'])
    })

    it('portfolio_heading_name_kept', async () => {
      render(<Portfolio />)
      await screen.findByRole('row', { name: /Cartera Mixta/ })
      expect(screen.getByRole('heading', { name: 'Mi cartera' })).toBeInTheDocument()
    })
  })

  it('unpriced_checkbox_explains_why_it_is_disabled', async () => {
    mockFetch({
      ...base,
      positions: [base.positions[0], { ...base.positions[1], price_ok: false, value: null, gain: null, gain_pct: null }],
      series: { ...base.series, positions: { '1': base.series.positions['1'] } },
    })
    render(<Portfolio />)
    const box = await screen.findByRole('checkbox', { name: 'Fondo Renta Fija' })
    expect(box).toBeDisabled()
    expect(box).toHaveAccessibleDescription(/no tiene precio de Yahoo/)
  })
})

describe('carga fallida de Mi cartera', () => {
  it('portfolio_headline_load_error_shows_section_name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    render(<Portfolio />)
    await screen.findByRole('alert')
    const head = document.querySelector('.headline') as HTMLElement
    expect(head).not.toHaveClass('is-loading')
    expect(head.textContent).toContain('Mi cartera')
    expect(document.querySelectorAll('.headline-line')).toHaveLength(1)
  })
})
