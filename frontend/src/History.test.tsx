import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Trip, TradesResponse } from './api'
import { fmtEurSigned, fmtPctD } from './format'
import History from './History'
import { rangeFor } from './History.helpers'

// Intl pone espacios duros; el DOM de las pruebas los normaliza a espacios normales
const sp = (s: string) => s.replace(/\u00a0/g, ' ')

const trip: Trip = {
  position_id: 3, name: 'Iberdrola', symbol: 'IBE.MC', currency: 'EUR',
  status: 'closed', sell_id: 12, units: 30,
  entry: { date: '2027-01-12', price: 11.2, dist_ma200: -0.06, from_high: -0.18, pe: 14.1 },
  exit: { date: '2027-06-03', price: 12.9, dist_ma200: 0.09, from_high: -0.02, pe: 17.0 },
  days: 142, cost_eur: 336, proceeds_eur: 387, gain_eur: 51, gain_pct: 0.1518, annualized: 0.437,
}

const base: TradesResponse = {
  trips: [trip],
  summary: { closed: 1, open: 0, sells: 1, comparable: false, win_rate: 1, realized_eur: 51, unrealized_eur: 0 },
  patterns: [],
  excluded: [],
  price_errors: [],
}

let urls: string[]

function mockTrades(data: TradesResponse) {
  urls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url)
      urls.push(u)
      if (u.startsWith('/api/history/')) {
        return new Response(
          JSON.stringify({
            symbol: 'IBE.MC', name: 'Iberdrola', currency: 'EUR', range: '5a',
            benchmark: { symbol: '^IBEX', name: 'IBEX 35' }, benchmarks: [{ symbol: '^IBEX', name: 'IBEX 35' }],
            points: [
              { date: '2027-01-11', close: 11, ma50: 10, ma200: 9, rel: 100, bench_rel: 100 },
              { date: '2027-01-12', close: 11.2, ma50: 10, ma200: 9, rel: 101, bench_rel: 100 },
              { date: '2027-06-03', close: 12.9, ma50: 11, ma200: 10, rel: 115, bench_rel: 101 },
              { date: '2027-06-04', close: 13, ma50: 11, ma200: 10, rel: 116, bench_rel: 101 },
            ],
            summary: { return: 0.1, bench_return: 0.01, excess: 0.09 },
          }),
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
  mockTrades(base)
})

const open = (over: Partial<Trip> = {}): Trip => ({
  ...trip, name: 'Telefónica', symbol: 'TEF.MC', status: 'open', sell_id: null, gain_pct: -0.05, gain_eur: -10, ...over,
})

describe('Histórico', () => {
  it('shows_empty_state_with_link', async () => {
    mockTrades({ ...base, trips: [], summary: { ...base.summary, closed: 0, sells: 0, win_rate: null } })
    const go = vi.fn()
    render(<History onGoPortfolio={go} />)
    expect(await screen.findByText('El Histórico se llena con las compras y ventas que apuntes en Mi cartera.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ir a Mi cartera' }))
    expect(go).toHaveBeenCalled()
  })

  it('resumen con dividendos', async () => {
    mockTrades({ ...base, summary: { ...base.summary, dividends_eur: 312.4 } })
    const { unmount } = render(<History onGoPortfolio={() => {}} />)
    expect(await screen.findByText(/Dividendos cobrados: 312,40.€/)).toBeInTheDocument()
    unmount()
    mockTrades({ ...base, summary: { ...base.summary, dividends_eur: 0 } })
    const second = render(<History onGoPortfolio={() => {}} />)
    await screen.findByText('Iberdrola')
    expect(screen.queryByText(/Dividendos cobrados/)).not.toBeInTheDocument()
    second.unmount()
    mockTrades(base)
    render(<History onGoPortfolio={() => {}} />)
    await screen.findByText('Iberdrola')
    expect(screen.queryByText(/Dividendos cobrados/)).not.toBeInTheDocument()
  })

  it('renders_entry_to_exit_metrics', async () => {
    render(<History onGoPortfolio={() => {}} />)
    const row = (await screen.findByText('Iberdrola')).closest('tr')!
    expect(row).toHaveTextContent(sp(`${fmtPctD(-0.06)} → ${fmtPctD(0.09)}`))
    expect(row).toHaveTextContent('14,1 → 17,0')
    expect(row).toHaveTextContent('142')
  })

  it('shows_dash_for_missing_metrics', async () => {
    mockTrades({ ...base, trips: [{ ...trip, entry: { ...trip.entry, pe: null } }] })
    render(<History onGoPortfolio={() => {}} />)
    const row = (await screen.findByText('Iberdrola')).closest('tr')!
    expect(within(row).getByText('— → 17,0')).toBeInTheDocument()
  })

  it('filter_closed_and_open', async () => {
    mockTrades({ ...base, trips: [open(), trip] })
    render(<History onGoPortfolio={() => {}} />)
    await screen.findByText('Iberdrola')
    await userEvent.click(screen.getByRole('button', { name: 'Cerradas' }))
    expect(screen.getByText('Iberdrola')).toBeInTheDocument()
    expect(screen.queryByText('Telefónica')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Abiertas' }))
    expect(screen.queryByText('Iberdrola')).not.toBeInTheDocument()
    const row = screen.getByText('Telefónica').closest('tr')!
    expect(within(row).getByText('abierta')).toBeInTheDocument()
  })

  it('sorts_by_gain', async () => {
    mockTrades({ ...base, trips: [open({ name: 'Bajo', gain_pct: -0.05 }), open({ name: 'Alto', gain_pct: 0.3 }), open({ name: 'Medio', gain_pct: 0.1 })] })
    render(<History onGoPortfolio={() => {}} />)
    await screen.findByText('Alto')
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.textContent?.match(/Alto|Medio|Bajo/)?.[0])
    expect(names()).toEqual(['Bajo', 'Alto', 'Medio'])
    await userEvent.click(screen.getByRole('button', { name: /Ganancia/ }))
    expect(names()).toEqual(['Alto', 'Medio', 'Bajo'])
    await userEvent.click(screen.getByRole('button', { name: /Ganancia/ }))
    expect(names()).toEqual(['Bajo', 'Medio', 'Alto'])
  })

  it('sorts_nulls_last_in_both_directions', async () => {
    mockTrades({
      ...base,
      trips: [open({ name: 'Bajo', annualized: -0.1 }), open({ name: 'Nulo', annualized: null }), open({ name: 'Alto', annualized: 0.5 }), open({ name: 'Nulo2', annualized: null })],
    })
    render(<History onGoPortfolio={() => {}} />)
    await screen.findByText('Alto')
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.textContent?.match(/Alto|Bajo|Nulo2|Nulo/)?.[0])
    await userEvent.click(screen.getByRole('button', { name: /Anual/ }))
    expect(names()).toEqual(['Alto', 'Bajo', 'Nulo', 'Nulo2'])
    await userEvent.click(screen.getByRole('button', { name: /Anual/ }))
    expect(names()).toEqual(['Bajo', 'Alto', 'Nulo', 'Nulo2'])
  })

  it('pattern_sentence_with_weak_suffix', async () => {
    mockTrades({
      ...base,
      patterns: [{ dimension: 'dist_ma200', better: 'below', better_avg: 0.112, better_n: 4, worse_avg: 0.029, worse_n: 5, weak: true }],
    })
    render(<History onGoPortfolio={() => {}} />)
    expect(
      await screen.findByText(
        sp(`Entrar por debajo de la MM200 te fue mejor: ${fmtPctD(0.112)} de media (4 ventas) frente a ${fmtPctD(0.029)} (5 ventas) (pocas ventas: tómalo como pista).`),
      ),
    ).toBeInTheDocument()
  })

  it('box_states_without_patterns', async () => {
    mockTrades({ ...base, summary: { ...base.summary, sells: 2 } })
    const { unmount } = render(<History onGoPortfolio={() => {}} />)
    expect(await screen.findByText('Llevas 2 ventas: necesito al menos 3 en cada grupo para comparar.')).toBeInTheDocument()
    unmount()
    mockTrades({ ...base, summary: { ...base.summary, sells: 7, comparable: true } })
    render(<History onGoPortfolio={() => {}} />)
    expect(await screen.findByText('Con tus 7 ventas aún no veo diferencias claras.')).toBeInTheDocument()
  })

  it('patterns_box_uses_comparable_flag', async () => {
    mockTrades({ ...base, summary: { ...base.summary, sells: 7, comparable: false } })
    render(<History onGoPortfolio={() => {}} />)
    expect(await screen.findByText('Llevas 7 ventas: necesito al menos 3 en cada grupo para comparar.')).toBeInTheDocument()
  })

  it('patterns_box_is_a_region', async () => {
    render(<History onGoPortfolio={() => {}} />)
    expect(await screen.findByRole('region', { name: 'Patrones' })).toBeInTheDocument()
  })

  it('shows_units_per_trip', async () => {
    mockTrades({ ...base, trips: [{ ...trip, units: 12.5 }] })
    render(<History onGoPortfolio={() => {}} />)
    const row = (await screen.findByText('Iberdrola')).closest('tr')!
    expect(within(row).getByText('12,5 part.')).toBeInTheDocument()
  })

  it('sort_by_dist_ma200_uses_entry', async () => {
    const at = (name: string, entry: number, exit: number) =>
      open({ name, entry: { ...trip.entry, dist_ma200: entry }, exit: { ...trip.exit, dist_ma200: exit } })
    mockTrades({ ...base, trips: [at('Uno', 0.1, -0.5), at('Dos', -0.2, 0.4), at('Tres', 0.3, 0)] })
    render(<History onGoPortfolio={() => {}} />)
    await screen.findByText('Uno')
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.textContent?.match(/Uno|Dos|Tres/)?.[0])
    await userEvent.click(screen.getByRole('button', { name: /Dist\. MM200/ }))
    expect(names()).toEqual(['Tres', 'Uno', 'Dos'])
  })

  it('lists_excluded_manual_positions', async () => {
    mockTrades({ ...base, excluded: ['Cartera Mixta'] })
    render(<History onGoPortfolio={() => {}} />)
    expect(await screen.findByText('No entran las posiciones a mano: Cartera Mixta.')).toBeInTheDocument()
  })

  it('open_trip_has_ver_ficha_link', async () => {
    mockTrades({ ...base, trips: [open()] })
    const onOpen = vi.fn()
    render(<History onGoPortfolio={() => {}} onOpenCompany={onOpen} />)
    await userEvent.click((await screen.findByText('Telefónica')).closest('tr')!)
    await userEvent.click(await screen.findByRole('button', { name: 'Ver ficha' }))
    expect(onOpen).toHaveBeenCalledWith('TEF.MC', expect.anything())
  })

  it('ver ficha passes its button', async () => {
    mockTrades({ ...base, trips: [open()] })
    const onOpen = vi.fn()
    render(<History onGoPortfolio={() => {}} onOpenCompany={onOpen} />)
    await userEvent.click((await screen.findByText('Telefónica')).closest('tr')!)
    const btn = await screen.findByRole('button', { name: 'Ver ficha' })
    await userEvent.click(btn)
    expect(onOpen.mock.calls[0][1]).toBe(btn)
  })

  it('range_for_entry_on_month_boundary', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2027-09-15T12:00:00'))
      expect(rangeFor('2027-03-15')).toBe('6m')
      expect(rangeFor('2027-03-14')).toBe('1a')
      expect(rangeFor('2026-09-15')).toBe('1a')
      expect(rangeFor('2026-09-14')).toBe('2a')
      expect(rangeFor('2025-09-15')).toBe('2a')
      expect(rangeFor('2025-09-14')).toBe('5a')
    } finally {
      vi.useRealTimers()
    }
  })

  it('row_click_opens_chart_with_markers', async () => {
    const { container } = render(<History onGoPortfolio={() => {}} />)
    await userEvent.click((await screen.findByText('Iberdrola')).closest('tr')!)
    expect(await screen.findByRole('region', { name: 'Gráfica de IBE.MC' })).toBeInTheDocument()
    expect(urls.some((u) => u.startsWith('/api/history/IBE.MC/'))).toBe(true)
    expect(await vi.waitFor(() => {
      const m = container.querySelector('[data-marker="Entrada"]')
      if (!m) throw new Error('sin marca')
      return m
    })).toBeTruthy()
    await userEvent.click(screen.getByText('Iberdrola').closest('tr')!)
    expect(screen.queryByRole('region', { name: 'Gráfica de IBE.MC' })).not.toBeInTheDocument()
  })
  describe('titular', () => {
    const lines = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('.headline-line')).map((l) => sp(l.textContent ?? '').replace(/\s+/g, ' ').trim())
    const withSummary = (over: Partial<TradesResponse['summary']>) => mockTrades({ ...base, summary: { ...base.summary, ...over } })

    it('history_headline_closed', async () => {
      withSummary({ closed: 4, realized_eur: 1250.5 })
      const { container } = render(<History onGoPortfolio={() => {}} />)
      await screen.findByText('Iberdrola')
      expect(lines(container)).toEqual(['Cuatro operaciones cerradas,', sp(`con ${fmtEurSigned(1250.5)} de resultado.`)])
    })

    it('history_headline_one', async () => {
      withSummary({ closed: 1 })
      const { container } = render(<History onGoPortfolio={() => {}} />)
      await screen.findByText('Iberdrola')
      expect(lines(container)[0]).toBe('Una operación cerrada,')
    })

    it('history_headline_many', async () => {
      withSummary({ closed: 12 })
      const { container } = render(<History onGoPortfolio={() => {}} />)
      await screen.findByText('Iberdrola')
      expect(lines(container)[0]).toBe('12 operaciones cerradas,')
    })

    it('history_headline_none_open', async () => {
      withSummary({ closed: 0, open: 3 })
      const { container } = render(<History onGoPortfolio={() => {}} />)
      await screen.findByText('Iberdrola')
      expect(lines(container)).toEqual(['Aún no has cerrado ninguna operación.', 'Tres siguen abiertas.'])
    })

    it('history_headline_nothing', async () => {
      withSummary({ closed: 0, open: 0 })
      const { container } = render(<History onGoPortfolio={() => {}} />)
      await screen.findByText('Iberdrola')
      expect(lines(container)).toEqual(['Aún no has cerrado ninguna operación.', 'Nada abierto todavía.'])
    })
  })
})

describe('carga fallida del Histórico', () => {
  it('history_headline_load_error_shows_section_name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    render(<History onGoPortfolio={() => {}} />)
    await screen.findByRole('alert')
    const head = document.querySelector('.headline') as HTMLElement
    expect(head).not.toHaveClass('is-loading')
    expect(head.textContent).toContain('Histórico')
    expect(document.querySelectorAll('.headline-line')).toHaveLength(1)
  })
})
