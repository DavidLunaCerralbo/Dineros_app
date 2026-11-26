import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { History } from './api'
import type { Company } from './companyApi'
import CompanyProfile from './CompanyProfile'

vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), fetchHistory: vi.fn(), addSymbol: vi.fn() }))
vi.mock('./companyApi', () => ({ fetchCompany: vi.fn() }))
vi.mock('./ClassificationEditor', () => ({ default: ({ classKey }: { classKey: string }) => <div data-testid="classification-editor">{classKey}</div> }))
import { addSymbol, fetchHistory } from './api'
import { fetchCompany } from './companyApi'

const EXTRA = { open: null, high: null, low: null, volume: null, bb_upper: null, bb_mid: null, bb_lower: null, rsi: null, macd: null, macd_signal: null, macd_hist: null }
const history: History = {
  symbol: 'IBE.MC', name: 'Iberdrola', currency: 'EUR', range: '1a',
  benchmark: { symbol: '^IBEX', name: 'IBEX 35' }, benchmarks: [{ symbol: '^IBEX', name: 'IBEX 35' }],
  points: [
    { date: '2026-10-01', close: 10, ma50: 9, ma200: 8, rel: 100, bench_rel: 100, ...EXTRA },
    { date: '2026-10-02', close: 11, ma50: 9.5, ma200: 8.5, rel: 110, bench_rel: 101, ...EXTRA },
  ],
  summary: { return: 0.1, bench_return: 0.01, excess: 0.09 },
}

const company: Company = {
  symbol: 'IBE.MC', name: 'Iberdrola', kind: 'EQUITY', currency: 'EUR', financial_currency: null, price: 14.5, change_pct: 0.012,
  sector: 'Utilities', industry: 'Utilities - Regulated Electric', country: 'España', in_watchlist: false, in_portfolio: false,
  fundamentals: {
    market_cap: 90e9, pe: 17.2, forward_pe: 15.1, eps: 0.84, revenue: 44e9, profit_margin: 0.13,
    debt_to_equity: 120.5, roe: 0.095, beta: 0.6, high_52w: 15.2, low_52w: 11.3,
  },
  dividends: {
    yield: 0.041, payout: 0.7, last_amount: 0.2, last_ex_date: '2026-07-01',
    by_year: [{ year: 2025, total: 0.6, partial: false }, { year: 2026, total: 0.3, partial: true }],
  },
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  vi.mocked(fetchHistory).mockResolvedValue(history)
  vi.mocked(fetchCompany).mockResolvedValue(company)
  vi.mocked(addSymbol).mockReset()
  vi.mocked(addSymbol).mockResolvedValue(undefined)
})

describe('CompanyProfile', () => {
  it('test_maximo_52_semanas_explica_su_origen', async () => {
    const { unmount } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    const label = await screen.findByText('Máx. 52 sem.')
    expect(label).toHaveAttribute('title', 'Mayor cierre de las últimas 252 sesiones; es el mismo de Seguimiento y del análisis.')
    unmount()
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, fundamentals: { ...company.fundamentals, high_52w: null } })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    expect((await screen.findByText('Máx. 52 sem.')).nextElementSibling).toHaveTextContent('—')
  })

  it('renders_header_fundamentals_and_dividends', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    expect(await screen.findByRole('heading', { name: 'Iberdrola' })).toBeInTheDocument()
    expect(screen.getByText('PER')).toBeInTheDocument()
    expect(screen.getByText('17,2')).toBeInTheDocument()
    expect(screen.getAllByText(/4,1\s%/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Utilities · Utilities - Regulated Electric/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Clasificación' })).not.toBeInTheDocument()
  })

  it('shows_classification_block_for_etf_and_fund_only', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, kind: 'ETF', symbol: 'VWCE.DE' })
    const { unmount } = render(<CompanyProfile symbol="VWCE.DE" onBack={() => {}} backLabel="Seguimiento" />)
    expect(await screen.findByRole('heading', { name: 'Clasificación' })).toBeInTheDocument()
    expect(screen.getByTestId('classification-editor')).toHaveTextContent('VWCE.DE')
    unmount()
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, kind: 'MUTUALFUND', symbol: '0P0000XYZ.F' })
    render(<CompanyProfile symbol="0P0000XYZ.F" onBack={() => {}} backLabel="Seguimiento" />)
    expect(await screen.findByRole('heading', { name: 'Clasificación' })).toBeInTheDocument()
  })

  it('la columna derecha agrupa Fundamentales y Dividendos y no la gráfica', async () => {
    const { container } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    const side = container.querySelector('.profile-side') as HTMLElement
    expect(side).not.toBeNull()
    expect(within(side).getByRole('heading', { name: 'Fundamentales' })).toBeInTheDocument()
    expect(within(side).getByRole('heading', { name: 'Dividendos' })).toBeInTheDocument()
    expect(within(side).queryByRole('region', { name: /Gráfica de/ })).toBeNull()
    expect(screen.getByRole('region', { name: 'Gráfica de IBE.MC' })).toBeInTheDocument()
  })

  it('en un ETF, Clasificación va en la columna derecha', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, kind: 'ETF', symbol: 'VWCE.DE' })
    const { container } = render(<CompanyProfile symbol="VWCE.DE" onBack={() => {}} backLabel="Seguimiento" />)
    const h = await screen.findByRole('heading', { name: 'Clasificación' })
    expect(container.querySelector('.profile-side')).toContainElement(h)
  })

  it('en una acción no hay Clasificación', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.queryByRole('heading', { name: 'Clasificación' })).toBeNull()
  })

  it('shows_dash_and_no_dividend_for_fund', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      ...company,
      fundamentals: Object.fromEntries(Object.keys(company.fundamentals).map((k) => [k, null])) as Company['fundamentals'],
      dividends: { yield: null, payout: null, last_amount: null, last_ex_date: null, by_year: [] },
    })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(11)
    expect(screen.getByText('No reparte dividendo')).toBeInTheDocument()
  })

  it('shows_error_for_unknown_symbol', async () => {
    vi.mocked(fetchCompany).mockRejectedValue(new Error('No se encuentra el símbolo XXXX en Yahoo Finance.'))
    render(<CompanyProfile symbol="XXXX" onBack={() => {}} backLabel="Seguimiento" />)
    expect(await screen.findByText('No se encuentra el símbolo XXXX en Yahoo Finance.')).toBeInTheDocument()
  })

  it('back button calls onBack', async () => {
    const onBack = vi.fn()
    render(<CompanyProfile symbol="IBE.MC" onBack={onBack} backLabel="Novedades" />)
    const btn = await screen.findByRole('button', { name: 'Regresar a Novedades' })
    expect(btn).toHaveTextContent('← Regresar a Novedades')
    await userEvent.click(btn)
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('no close button', async () => {
    const { unmount } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.queryByRole('button', { name: 'Cerrar' })).toBeNull()
    unmount()
    vi.mocked(fetchCompany).mockRejectedValue(new Error('No se encuentra el símbolo XXXX en Yahoo Finance.'))
    render(<CompanyProfile symbol="XXXX" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('alert')
    expect(screen.queryByRole('button', { name: 'Cerrar' })).toBeNull()
  })

  it('back button comes first', async () => {
    const { unmount } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    const h2 = await screen.findByRole('heading', { name: 'Iberdrola' })
    const back = screen.getByRole('button', { name: 'Regresar a Seguimiento' })
    expect(back.compareDocumentPosition(h2) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    unmount()
    vi.mocked(fetchCompany).mockRejectedValue(new Error('fallo'))
    render(<CompanyProfile symbol="XXXX" onBack={() => {}} backLabel="Seguimiento" />)
    const alert = await screen.findByRole('alert')
    const back2 = screen.getByRole('button', { name: 'Regresar a Seguimiento' })
    expect(back2.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('error state has back button', async () => {
    vi.mocked(fetchCompany).mockRejectedValue(new Error('fallo'))
    const onBack = vi.fn()
    render(<CompanyProfile symbol="XXXX" onBack={onBack} backLabel="Seguimiento" />)
    await screen.findByRole('alert')
    await userEvent.click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('follow_button_adds_to_watchlist', async () => {
    const onFollowed = vi.fn()
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" onFollowed={onFollowed} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Seguir' }))
    expect(addSymbol).toHaveBeenCalledWith('IBE.MC')
    expect(await screen.findByText('En seguimiento')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Seguir' })).not.toBeInTheDocument()
    expect(onFollowed).toHaveBeenCalled()
  })

  it('shows_in_portfolio_badge', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, in_watchlist: true, in_portfolio: true })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    expect(await screen.findByText('En cartera')).toBeInTheDocument()
    expect(screen.getByText('En seguimiento')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Seguir' })).not.toBeInTheDocument()
  })

  it('partial_year_labelled_en_curso', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByLabelText(/2026.*\(en curso\)/)).toBeInTheDocument()
    expect(screen.getByLabelText(/2025/)).not.toHaveAccessibleName(/en curso/)
  })

  it('amounts_carry_the_currency_code', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      ...company, symbol: 'SHOP.TO', currency: 'CAD', price: 190,
      fundamentals: { ...company.fundamentals, market_cap: 3.4e12, revenue: 4e9, high_52w: 200, low_52w: 100 },
    })
    const { container } = render(<CompanyProfile symbol="SHOP.TO" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    const value = (k: string) => screen.getByText(k).nextElementSibling!.textContent!
    for (const k of ['Capitalización', 'Ingresos', 'BPA', 'Máx. 52 sem.', 'Mín. 52 sem.', 'Último dividendo']) {
      expect(value(k)).toMatch(/CAD/)
    }
    expect(container.querySelector('.panel-summary')!.textContent).toMatch(/190,00\s*CAD/)
    expect(container.textContent).not.toMatch(/\$/)
  })

  it('absent_amounts_stay_dash_without_currency', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      ...company, fundamentals: { ...company.fundamentals, market_cap: null, revenue: null },
    })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByText('Capitalización').nextElementSibling).toHaveTextContent(/^—$/)
    expect(screen.getByText('Ingresos').nextElementSibling).toHaveTextContent(/^—$/)
  })

  it('header_without_currency_has_no_dollar', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, currency: null })
    const { container } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(container.querySelector('.panel-summary')!.textContent).not.toMatch(/\$/)
  })

  it('follow_in_flight_does_not_leak_to_next_symbol', async () => {
    let resolve!: () => void
    vi.mocked(addSymbol).mockReturnValue(new Promise<undefined>((r) => { resolve = () => r(undefined) }))
    const onFollowed = vi.fn()
    const other = { ...company, symbol: 'SAN.MC', name: 'Santander' }
    vi.mocked(fetchCompany).mockImplementation(async (s: string) => (s === 'SAN.MC' ? other : company))
    const { rerender } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" onFollowed={onFollowed} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Seguir' }))
    rerender(<CompanyProfile symbol="SAN.MC" onBack={() => {}} backLabel="Seguimiento" onFollowed={onFollowed} />)
    await screen.findByRole('heading', { name: 'Santander' })
    await act(async () => { resolve() })
    expect(screen.getByRole('button', { name: 'Seguir' })).toBeInTheDocument()
    expect(screen.queryByText('En seguimiento')).not.toBeInTheDocument()
    expect(screen.queryByText('Añadiendo…')).not.toBeInTheDocument()
    expect(onFollowed).toHaveBeenCalledTimes(1)
  })

  it('eps_uses_financial_currency', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, currency: 'USD', financial_currency: 'TWD' })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByText('BPA').nextElementSibling).toHaveTextContent(/TWD/)
    expect(screen.getByText('Máx. 52 sem.').nextElementSibling).toHaveTextContent(/USD/)
  })

  it('gap_year_shows_sin_pago', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      ...company,
      dividends: { ...company.dividends, by_year: [
        { year: 2024, total: 0.5, partial: false }, { year: 2025, total: 0, partial: false }, { year: 2026, total: 0.3, partial: true },
      ] },
    })
    const { container } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getAllByText('sin pago')).toHaveLength(1)
    expect(container.querySelectorAll('.div-bars rect')).toHaveLength(2)
  })

  it('bars_show_amounts', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      ...company,
      dividends: { ...company.dividends, by_year: [{ year: 2025, total: 0.2345, partial: false }] },
    })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByText('0,23')).toBeInTheDocument()
  })

  it('dividend bar amounts use fmtAmount', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      ...company,
      dividends: { ...company.dividends, by_year: [{ year: 2025, total: 1250, partial: false }] },
    })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByText('1.250,00')).toBeInTheDocument()
  })

  it('partial_year_visible_text_en_curso', async () => {
    const { container } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    const vis = Array.from(container.querySelectorAll('.div-bars text')).filter((t) => t.textContent === 'en curso')
    expect(vis).toHaveLength(1)
  })

  it('test_button_calls_onTest', async () => {
    const onTest = vi.fn()
    const { rerender } = render(<CompanyProfile symbol="AAPL" onBack={() => {}} backLabel="Seguimiento" onTest={onTest} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Probar con esta acción' }))
    expect(onTest).toHaveBeenCalledWith('AAPL')
    rerender(<CompanyProfile symbol="AAPL" onBack={() => {}} backLabel="Seguimiento" />)
    expect(screen.queryByRole('button', { name: 'Probar con esta acción' })).not.toBeInTheDocument()
  })

  it('Comparar esta acción llama a onCompare con el símbolo', async () => {
    const onCompare = vi.fn()
    const { rerender } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" onCompare={onCompare} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Comparar esta acción' }))
    expect(onCompare).toHaveBeenCalledWith('IBE.MC')
    rerender(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    expect(screen.queryByRole('button', { name: 'Comparar esta acción' })).not.toBeInTheDocument()
  })

  it('marker_opens_range_and_marks', async () => {
    vi.mocked(fetchHistory).mockResolvedValue({ ...history, points: history.points.map((pt, i) => ({ ...pt, date: ['2018-02-01', '2018-04-01'][i] })) })
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" marker={{ date: '2018-03-01', label: 'Compra ficticia' }} />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByRole('button', { name: '10A' })).toHaveAttribute('aria-pressed', 'true')
    expect((await screen.findAllByText('Compra ficticia')).length).toBeGreaterThan(0)
  })

  it('stale_refetch_ignored_after_symbol_change', async () => {
    let resolveStale!: (c: Company) => void
    const other = { ...company, symbol: 'SAN.MC', name: 'Santander' }
    let aCalls = 0
    vi.mocked(fetchCompany).mockImplementation((s: string) => {
      if (s === 'SAN.MC') return Promise.resolve(other)
      aCalls += 1
      return aCalls === 1 ? Promise.resolve(company) : new Promise<Company>((r) => { resolveStale = r })
    })
    const { rerender } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" reloadKey={0} />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    rerender(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" reloadKey={1} />)
    rerender(<CompanyProfile symbol="SAN.MC" onBack={() => {}} backLabel="Seguimiento" reloadKey={1} />)
    await screen.findByRole('heading', { name: 'Santander' })
    await act(async () => { resolveStale(company) })
    expect(screen.getByRole('heading', { name: 'Santander' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Iberdrola' })).not.toBeInTheDocument()
  })

  it('no_following_flash_after_remove', async () => {
    vi.mocked(fetchCompany).mockResolvedValue({ ...company, in_watchlist: true })
    const { rerender } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" reloadKey={0} />)
    expect(await screen.findByText('En seguimiento')).toBeInTheDocument()
    rerender(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" reloadKey={0} removed />)
    expect(screen.getByRole('button', { name: 'Seguir' })).toBeInTheDocument()
    // El borrado se envía: ya no está pendiente y el refetch aún no ha vuelto
    let reject!: (e: Error) => void
    vi.mocked(fetchCompany).mockReturnValue(new Promise<Company>((_, r) => { reject = r }))
    rerender(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" reloadKey={1} removed={false} />)
    expect(screen.queryByText('En seguimiento')).not.toBeInTheDocument()
    await act(async () => { reject(new Error('fallo')) })
    expect(screen.queryByText('En seguimiento')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Seguir' })).toBeInTheDocument()
  })

  it('loading_is_announced', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    expect(screen.getByRole('status')).toHaveTextContent(/Cargando/)
    await screen.findByRole('heading', { name: 'Iberdrola' })
  })

  it('loading_title_is_a_heading_and_status_is_separate', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    const heading = screen.getByRole('heading', { name: /Cargando/ })
    const status = screen.getByRole('status')
    expect(heading).not.toContainElement(status)
    expect(status).not.toContainElement(heading)
    await screen.findByRole('heading', { name: 'Iberdrola' })
  })

  describe('dividend_bars_scroll_region', () => {
    const sizes = (scroll: number, client: number) => {
      vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scroll)
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(client)
    }
    afterEach(() => vi.restoreAllMocks())

    it('dividend chart is a scroll region only when it overflows', async () => {
      sizes(300, 300)
      const first = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
      await screen.findByRole('heading', { name: 'Iberdrola' })
      expect(first.container.querySelector('.div-bars-scroll')).not.toHaveAttribute('role')
      expect(first.container.querySelector('.div-bars-scroll')).not.toHaveAttribute('tabindex')
      first.unmount()
      vi.restoreAllMocks()
      sizes(600, 300)
      const second = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
      await screen.findByRole('heading', { name: 'Iberdrola' })
      const el = second.container.querySelector('.div-bars-scroll')!
      expect(el).toHaveAttribute('role', 'region')
      expect(el).toHaveAttribute('tabindex', '0')
      expect(el).toHaveAttribute('aria-label', 'Gráfica de dividendo por año, desplazable')
    })

    it('has_no_tabindex_when_it_does_not_overflow', async () => {
      sizes(300, 300)
      const { container } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
      await screen.findByRole('heading', { name: 'Iberdrola' })
      expect(container.querySelector('.div-bars-scroll')).not.toHaveAttribute('tabindex')
    })

    it('is_focusable_when_it_overflows', async () => {
      sizes(600, 300)
      const { container } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
      await screen.findByRole('heading', { name: 'Iberdrola' })
      expect(container.querySelector('.div-bars-scroll')).toHaveAttribute('tabindex', '0')
    })
  })

  it('profile_takes_focus_on_open', async () => {
    const { container, rerender } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    const ficha = container.querySelector('#ficha-empresa')!
    expect(ficha).toHaveAttribute('tabindex', '-1')
    expect(ficha).toHaveFocus()
    await screen.findByRole('heading', { name: 'Iberdrola' })
    ;(document.activeElement as HTMLElement).blur()
    rerender(<CompanyProfile symbol="SAN.MC" onBack={() => {}} backLabel="Seguimiento" />)
    expect(container.querySelector('#ficha-empresa')).toHaveFocus()
    await screen.findByRole('heading', { name: 'Iberdrola' })
  })

  it('profile_keeps_focus_when_load_fails', async () => {
    vi.mocked(fetchCompany).mockRejectedValue(new Error('Sin conexión'))
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('alert')
    expect(document.activeElement).toBe(document.getElementById('ficha-empresa'))
    expect(document.activeElement).toHaveTextContent('Sin conexión')
  })
})

describe('CompanyProfile cambio de valor', () => {
  it('keeps_previous_fundamentals_dimmed_until_new_profile_loads', async () => {
    let resolve!: (c: Company) => void
    vi.mocked(fetchCompany).mockImplementation(async (s) =>
      s === 'IBE.MC' ? company : new Promise<Company>((r) => { resolve = r }),
    )
    const { container, rerender } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    rerender(<CompanyProfile symbol="SAN.MC" onBack={() => {}} backLabel="Seguimiento" />)
    expect(screen.getByRole('heading', { name: 'Cargando SAN.MC…' })).toBeInTheDocument()
    expect(container.querySelector('.profile-side.is-loading')).not.toBeNull()
    await act(async () => resolve({ ...company, symbol: 'SAN.MC', name: 'Santander' }))
    expect(screen.getByRole('heading', { name: 'Santander' })).toBeInTheDocument()
    expect(container.querySelector('.profile-side.is-loading')).toBeNull()
  })

  it('con la ficha anterior cargando, la columna derecha se atenúa', async () => {
    let resolve!: (c: Company) => void
    vi.mocked(fetchCompany).mockImplementation(async (s) =>
      s === 'IBE.MC' ? company : new Promise<Company>((r) => { resolve = r }),
    )
    const { container, rerender } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(container.querySelector('.profile-side')).not.toHaveAttribute('aria-hidden')
    rerender(<CompanyProfile symbol="SAN.MC" onBack={() => {}} backLabel="Seguimiento" />)
    const side = container.querySelector('.profile-side')
    expect(side).toHaveClass('is-loading')
    expect(side).toHaveAttribute('aria-hidden', 'true')
    await act(async () => resolve({ ...company, symbol: 'SAN.MC', name: 'Santander' }))
  })

  it('shows_zone_mark_and_boxed_figures_when_in_zone', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" zone={{ reasons: ['drop', 'pe'], drop: -0.22, pe: 9.5, inZone: true }} />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByText('cumple tus umbrales')).toBeInTheDocument()
    expect(screen.getByText(/[-−]22,0\s%/)).toHaveClass('zone-hit')
    expect(screen.getByText('9,5')).toHaveClass('zone-hit')
  })

  it('con un solo motivo la cifra sale recuadrada sin marca', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" zone={{ reasons: ['pe'], drop: -0.02, pe: 11.8, inZone: false }} />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.queryByText('cumple tus umbrales')).toBeNull()
    expect(screen.getByText('11,8')).toHaveClass('zone-hit')
  })

  it('con un solo umbral y un motivo la cabecera lleva la marca', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" zone={{ reasons: ['drop'], drop: -0.22, pe: 23.6, inZone: true }} />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.getByText('cumple tus umbrales')).toBeInTheDocument()
    expect(screen.queryByText('23,6')).toBeNull()
  })

  it('shows_no_zone_mark_without_zone', async () => {
    const { container } = render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.queryByText('cumple tus umbrales')).toBeNull()
    expect(container.querySelector('.profile-head .zone-hit')).toBeNull()
  })

  it('shows_no_zone_mark_with_no_reasons', async () => {
    render(<CompanyProfile symbol="IBE.MC" onBack={() => {}} backLabel="Seguimiento" zone={{ reasons: [], drop: -0.02, pe: 30, inZone: false }} />)
    await screen.findByRole('heading', { name: 'Iberdrola' })
    expect(screen.queryByText('cumple tus umbrales')).toBeNull()
  })
})
