import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { rangeFor } from './ChartPanel.helpers'
import { fetchCompany, type Company } from './companyApi'
import { searchSymbols } from './symbolsApi'

vi.mock('./companyApi', () => ({
  fetchCompany: vi.fn(async (symbol: string) => ({
    symbol, name: `Empresa ${symbol}`, kind: 'EQUITY', currency: 'EUR', price: 10, change_pct: 0.01,
    sector: null, country: null, in_watchlist: true, in_portfolio: false,
    fundamentals: { market_cap: null, pe: null, forward_pe: null, eps: null, revenue: null, profit_margin: null, debt_to_equity: null, roe: null, beta: null, high_52w: null, low_52w: null },
    dividends: { yield: null, payout: null, last_amount: null, last_ex_date: null, by_year: [] },
  })),
}))

vi.mock('./symbolsApi', () => ({
  // por defecto, cualquier texto tiene un resultado exacto: el símbolo escrito
  searchSymbols: vi.fn(async (q: string) => [
    { symbol: q.trim().toUpperCase(), name: `Empresa ${q}`, exchange: 'Test', type: 'EQUITY', in_watchlist: false, in_portfolio: false },
  ]),
  clearSymbolsCache: vi.fn(),
}))

const proto = Element.prototype as { scrollIntoView?: unknown }

const ROW = { symbol: 'IBE.MC', name: 'Iberdrola', region: 'EU', kind: 'EQUITY', currency: 'EUR', ok: true, price: 14.5, pe: 17, forward_pe: null, market_cap: null, dividend_yield: null }

const scrollTo = vi.fn()
const setScrollY = (y: number) => Object.defineProperty(window, 'scrollY', { value: y, configurable: true, writable: true })

beforeEach(() => {
  localStorage.clear()
  scrollTo.mockClear()
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo
  setScrollY(0)
  // La dirección y el historial de jsdom duran todo el fichero: cada test arranca sin dirección
  window.history.replaceState(null, '', '/')
  // jsdom no implementa scrollIntoView
  proto.scrollIntoView = vi.fn()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (String(url).includes('/api/metrics/')) return new Response('[]', { status: 200 })
      if (String(url).includes('/api/trades/')) {
        const empty = { trips: [], summary: { closed: 0, open: 0, sells: 0, win_rate: null, realized_eur: 0, unrealized_eur: 0 }, patterns: [], excluded: [], price_errors: [] }
        return new Response(JSON.stringify(empty), { status: 200 })
      }
      if (String(url).includes('/api/funds/')) return new Response('[]', { status: 200 })
      if (String(url).includes('/api/movers/')) {
        return new Response(JSON.stringify({ universe: 'sp500', scan: { running: false, updated_at: null, error: null, count: 0 }, results: [] }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    }),
  )
})

describe('pestañas', () => {
  it('shows_tracking_tab_by_default', async () => {
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Seguimiento' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Mi cartera' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('switches_to_portfolio_tab', async () => {
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Mi cartera' }))
    expect(screen.getByRole('heading', { name: 'Mi cartera' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('keeps_both_tabs_mounted_after_first_visit', async () => {
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Mi cartera' }))
    await userEvent.click(screen.getByRole('button', { name: 'Seguimiento' }))
    await userEvent.click(screen.getByRole('button', { name: 'Mi cartera' }))
    await screen.findByRole('heading', { name: 'Mi cartera' })
    const fetch = vi.mocked(globalThis.fetch)
    const count = (path: string) => fetch.mock.calls.filter(([u]) => String(u).includes(path)).length
    expect(count('/api/metrics/')).toBe(1)
    expect(count('/api/portfolio/')).toBe(1)
  })

  it('has_history_tab', async () => {
    render(<App />)
    const buttons = (await screen.findAllByRole('button')).map((b) => b.textContent)
    expect(buttons.indexOf('Histórico')).toBe(buttons.indexOf('Mi cartera') + 1)
    const fetch = vi.mocked(globalThis.fetch)
    const count = () => fetch.mock.calls.filter(([u]) => String(u).includes('/api/trades/')).length
    expect(count()).toBe(0)
    await userEvent.click(screen.getByRole('button', { name: 'Histórico' }))
    await vi.waitFor(() => expect(count()).toBe(1))
    await userEvent.click(screen.getByRole('button', { name: 'Seguimiento' }))
    await userEvent.click(screen.getByRole('button', { name: 'Histórico' }))
    await vi.waitFor(() => expect(count()).toBe(2))
  })

  it('funds_tab_opens', async () => {
    render(<App />)
    const buttons = (await screen.findAllByRole('button')).map((b) => b.textContent)
    expect(buttons.indexOf('Fondos')).toBe(buttons.indexOf('Histórico') + 1)
    await userEvent.click(screen.getByRole('button', { name: 'Fondos' }))
    expect(screen.getByRole('button', { name: 'Fondos' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('heading', { name: 'Añadir fondo' })).toBeInTheDocument()
  })
})

describe('Oportunidades en pruebas guardadas', () => {
  it('asks_again_for_saved_tests_and_the_check_when_coming_back_to_the_tab', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'watchlist', mode: 'saved' }))
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/backtests/saved/')) return new Response('[]', { status: 200 })
      if (u.includes('/api/backtests/watch/')) return new Response(JSON.stringify({ tests: [] }), { status: 200 })
      return base(url, init)
    })
    const count = (path: string) => vi.mocked(globalThis.fetch).mock.calls.filter(([u]) => String(u).includes(path)).length
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Oportunidades' }))
    await waitFor(() => expect(count('/api/backtests/watch/')).toBe(1))
    expect(count('/api/backtests/saved/')).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Seguimiento' }))
    expect(count('/api/backtests/watch/')).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Oportunidades' }))
    await waitFor(() => expect(count('/api/backtests/watch/')).toBe(2))
    expect(count('/api/backtests/saved/')).toBe(2)
  })
})

describe('ficha de empresa', () => {
  function withRow() {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      String(url).includes('/api/metrics/') ? new Response(JSON.stringify([ROW]), { status: 200 }) : base(url, init),
    )
  }

  it('profile_starts_closed', async () => {
    withRow()
    render(<App />)
    await screen.findByText('Iberdrola')
    expect(screen.queryByRole('button', { name: 'Cerrar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Empresa IBE.MC/ })).not.toBeInTheDocument()
  })

  it('clicking_row_opens_profile_and_close_hides_it', async () => {
    withRow()
    render(<App />)
    await userEvent.click(await screen.findByText('Iberdrola'))
    expect(await screen.findByRole('heading', { name: 'Empresa IBE.MC' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(screen.queryByRole('heading', { name: 'Empresa IBE.MC' })).not.toBeInTheDocument()
  })

  it('closing_profile_returns_focus_to_opener', async () => {
    withRow()
    render(<App />)
    const opener = await screen.findByRole('button', { name: 'IBE.MC' })
    await userEvent.click(opener)
    await screen.findByRole('heading', { name: 'Empresa IBE.MC' })
    await userEvent.click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(opener).toHaveFocus()
  })

  it('closing_profile_opened_from_view_button_focuses_input', async () => {
    render(<App />)
    await userEvent.type(await screen.findByLabelText('Símbolo', { selector: '#sym' }), 'SAN.MC')
    await userEvent.click(screen.getByRole('button', { name: 'Ver ficha' }))
    await screen.findByRole('heading', { name: 'Empresa SAN.MC' })
    await userEvent.click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(document.activeElement).toBe(document.getElementById('sym'))
  })

  it('view_symbol_button_is_secondary', async () => {
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Ver ficha' })).toHaveClass('secondary')
  })

  it('search_opens_profile_without_adding', async () => {
    render(<App />)
    await userEvent.type(await screen.findByLabelText('Símbolo', { selector: '#sym' }), 'SAN.MC')
    await userEvent.click(screen.getByRole('button', { name: 'Ver ficha' }))
    expect(await screen.findByRole('heading', { name: 'Empresa SAN.MC' })).toBeInTheDocument()
    const posts = vi.mocked(globalThis.fetch).mock.calls.filter(([, i]) => i?.method === 'POST')
    expect(posts).toHaveLength(0)
  })

  it('search_uppercases_and_trims_the_symbol', async () => {
    render(<App />)
    await userEvent.type(await screen.findByLabelText('Símbolo', { selector: '#sym' }), ' san.mc ')
    await userEvent.click(screen.getByRole('button', { name: 'Ver ficha' }))
    expect(await screen.findByRole('heading', { name: 'Empresa SAN.MC' })).toBeInTheDocument()
    expect(fetchCompany).toHaveBeenLastCalledWith('SAN.MC')
  })
})

describe('titular de Seguimiento', () => {
  const rowN = (i: number) => ({ ...ROW, symbol: `S${i}.MC`, name: `Valor ${i}` })
  const opp = (i: number) => ({ ...rowN(i), from_52w_high: -0.2, reasons: [{ kind: 'drop', value: -0.2 }], in_zone: true })

  function setup(opts: { total: number; zone?: number; fail?: boolean; partial?: number }) {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/metrics/')) return new Response(JSON.stringify(Array.from({ length: opts.total }, (_, i) => rowN(i))), { status: 200 })
      if (u.includes('/api/opportunities/')) {
        if (opts.fail && u.includes('universe=watchlist')) return new Response('boom', { status: 500 })
        const n = u.includes('universe=watchlist') ? (opts.zone ?? 0) : 1
        const extra = u.includes('universe=watchlist') ? Array.from({ length: opts.partial ?? 0 }, (_, i) => ({ ...opp(i + 50), in_zone: false })) : []
        return new Response(JSON.stringify({ results: [...Array.from({ length: n }, (_, i) => opp(i)), ...extra] }), { status: 200 })
      }
      return base(url, init)
    })
  }

  const lines = () => Array.from(Array.from(document.querySelectorAll('h1')).find((h) => h.textContent === 'Mi lista')?.parentElement?.querySelectorAll('.headline-line') ?? []).map((l) => l.textContent?.replace(/\s+/g, ' ').trim())

  it('tracking_headline_counts_watchlist', async () => {
    setup({ total: 8, zone: 3 })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Tres de tus ocho valores', 'cumplen hoy tus umbrales.']))
  })

  it('tracking_headline_one', async () => {
    setup({ total: 8, zone: 1 })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Uno de tus ocho valores', 'cumple hoy tus umbrales.']))
  })

  it('tracking_headline_none', async () => {
    setup({ total: 8, zone: 0 })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Ninguno de tus ocho valores', 'cumple hoy tus umbrales.']))
  })

  it('tracking_headline_counts_only_in_zone', async () => {
    setup({ total: 8, zone: 1, partial: 4 })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Uno de tus ocho valores', 'cumple hoy tus umbrales.']))
  })

  it('tracking_headline_error', async () => {
    setup({ total: 8, fail: true })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Tus ocho valores', 'no se pudo calcular quién cumple tus umbrales.']))
  })

  it('tracking_headline_loading', async () => {
    setup({ total: 8, zone: 3 })
    render(<App />)
    await screen.findByText('Valor 0')
    expect(document.body.textContent).not.toMatch(/tus umbrales/)
    await waitFor(() => expect(lines()[1]).toMatch(/tus umbrales/))
  })

  it('tracking_headline_ignores_universe', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'ibex35' }))
    setup({ total: 8, zone: 3 })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Tres de tus ocho valores', 'cumplen hoy tus umbrales.']))
    const urls = vi.mocked(globalThis.fetch).mock.calls.map(([u]) => String(u))
    expect(urls.some((u) => u.includes('/api/opportunities/') && u.includes('universe=watchlist'))).toBe(true)
  })
})

describe('carga fallida de Seguimiento', () => {
  it('tracking_headline_load_error_shows_section_name', async () => {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/api/metrics/')) return new Response('boom', { status: 500 })
      return base(url, init)
    })
    render(<App />)
    await screen.findAllByRole('alert')
    const head = document.querySelector('.headline') as HTMLElement
    expect(head).not.toHaveClass('is-loading')
    expect(head.textContent).toContain('Mi lista')
    expect(document.querySelectorAll('.headline-line')).toHaveLength(1)
  })
})

describe('menores de App', () => {
  const rowN = (i: number) => ({ ...ROW, symbol: `S${i}.MC`, name: `Valor ${i}` })
  const lines = () => Array.from(Array.from(document.querySelectorAll('h1')).find((h) => h.textContent === 'Mi lista')?.parentElement?.querySelectorAll('.headline-line') ?? []).map((l) => l.textContent?.replace(/\s+/g, ' ').trim())

  it('headline count not stale after threshold change', async () => {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    let hold = false
    let release: () => void = () => {}
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/metrics/')) return new Response(JSON.stringify([rowN(0), rowN(1), rowN(2)]), { status: 200 })
      if (u.includes('/api/opportunities/')) {
        if (hold) await new Promise<void>((r) => { release = r })
        return new Response(JSON.stringify({ results: [rowN(0), rowN(1)].map((r) => ({ ...r, from_52w_high: -0.2, reasons: [], in_zone: true })) }), { status: 200 })
      }
      return base(url, init)
    })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Dos de tus tres valores', 'cumplen hoy tus umbrales.']))
    await userEvent.click(screen.getByRole('button', { name: 'Oportunidades' }))
    hold = true
    const input = screen.getByLabelText('Caída mínima desde el máximo de 52 semanas, en %')
    await userEvent.clear(input)
    await userEvent.type(input, '30')
    await new Promise((r) => setTimeout(r, 500))
    expect(document.body.textContent).not.toMatch(/tus umbrales/)
    hold = false
    release()
    await waitFor(() => expect(lines()[1]).toMatch(/tus umbrales/))
  })

  it('funds tab keeps marks after opening a profile', async () => {
    const fund = (id: number, name: string) => ({
      id, symbol: `F${id}`, isin: '', name, group: 'Renta fija', currency: 'EUR', ter: null, ter_source: null,
      return_1y: 0.05, return_3y: 0.02, return_5y: 0.03, volatility_3y: 0.04, max_drawdown_5y: -0.1, first_date: '2015-01-02',
    })
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      String(url).includes('/api/funds/') && !init?.method ? new Response(JSON.stringify([fund(1, 'Fondo Uno'), fund(2, 'Fondo Dos')]), { status: 200 }) : base(url, init),
    )
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Fondos' }))
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Comparar Fondo Uno' }))
    expect(screen.getByRole('checkbox', { name: 'Comparar Fondo Uno' })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Fondo Uno' }))
    await screen.findByRole('heading', { name: 'Empresa F1' })
    await userEvent.click(screen.getByRole('button', { name: 'Fondos' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Comparar Fondo Uno' })).toBeChecked())
  })

  it('Comparar (2) de Fondos lleva a la pestaña Comparar con esas dos píldoras', async () => {
    const fund = (id: number, name: string) => ({
      id, symbol: `F${id}`, isin: '', name, group: 'Renta fija', currency: 'EUR', ter: null, ter_source: null,
      return_1y: 0.05, return_3y: 0.02, return_5y: 0.03, volatility_3y: 0.04, max_drawdown_5y: -0.1, first_date: '2015-01-02',
    })
    localStorage.setItem('comparar', JSON.stringify({ items: ['s:OLD'], universe: 'sp500', range: '3a', bands: true }))
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      String(url).includes('/api/funds/') && !init?.method ? new Response(JSON.stringify([fund(1, 'Fondo Uno'), fund(2, 'Fondo Dos')]), { status: 200 }) : base(url, init),
    )
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Fondos' }))
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Comparar Fondo Uno' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Comparar Fondo Dos' }))
    await userEvent.click(screen.getByRole('button', { name: 'Comparar (2)' }))
    expect(screen.getByRole('button', { name: 'Comparar', pressed: true })).toBeInTheDocument()
    const list = await screen.findByRole('list', { name: 'Elementos comparados' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2))
    expect(within(list).queryByText(/OLD/)).toBeNull()
    expect(within(list).getByRole('button', { name: 'Quitar F1' })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'Quitar F2' })).toBeInTheDocument()
  })

  it('Comparar esta acción abre Comparar solo con esa acción y su índice', async () => {
    localStorage.setItem('comparar', JSON.stringify({ items: ['s:OLD'], universe: 'sp500', range: '3a', bands: true }))
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      String(url).includes('/api/metrics/') ? new Response(JSON.stringify([ROW]), { status: 200 }) : base(url, init),
    )
    render(<App />)
    await userEvent.click(await screen.findByText('Iberdrola'))
    await userEvent.click(await screen.findByRole('button', { name: 'Comparar esta acción' }))
    expect(screen.getByRole('button', { name: 'Comparar', pressed: true })).toBeInTheDocument()
    expect(document.querySelector('.ficha')).toBeNull()
    const list = await screen.findByRole('list', { name: 'Elementos comparados' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1))
    expect(within(list).queryByText(/OLD/)).toBeNull()
    expect(within(list).getByRole('button', { name: 'Quitar IBE.MC' })).toBeInTheDocument()
    await waitFor(() => {
      const calls = vi.mocked(globalThis.fetch).mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/api/compare/'))
      expect(calls.length).toBeGreaterThan(0)
      expect(calls.every((u) => u.includes('items=s%3AIBE.MC') && u.includes('universe=ibex35'))).toBe(true)
    })
  })

  it('Comparar esta acción de una acción de EE. UU. usa el S&P 500', async () => {
    render(<App />)
    await userEvent.type(await screen.findByLabelText('Símbolo', { selector: '#sym' }), 'AAPL')
    await userEvent.click(screen.getByRole('button', { name: 'Ver ficha' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Comparar esta acción' }))
    await waitFor(() => {
      const calls = vi.mocked(globalThis.fetch).mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/api/compare/'))
      expect(calls.length).toBeGreaterThan(0)
      expect(calls.every((u) => u.includes('items=s%3AAAPL') && u.includes('universe=sp500'))).toBe(true)
    })
  })

  it('tracking desc sort keeps dash rows last', async () => {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    const rows = [{ ...rowN(0), pe: 10 }, { ...rowN(1), pe: null }, { ...rowN(2), pe: 20 }]
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      String(url).includes('/api/metrics/') ? new Response(JSON.stringify(rows), { status: 200 }) : base(url, init),
    )
    render(<App />)
    await screen.findByText('Valor 0')
    await userEvent.click(screen.getByRole('button', { name: /^PER$/ }))
    const order = () => Array.from(document.querySelectorAll('tbody th.name button.sym')).map((b) => b.textContent)
    expect(order()).toEqual(['S2.MC', 'S0.MC', 'S1.MC'])
  })
})

describe('Mi lista: quitar con Deshacer, landmarks y fecha', () => {
  const row = (symbol: string) => ({ ...ROW, symbol, name: `Empresa ${symbol}` })
  const deletes = () => vi.mocked(globalThis.fetch).mock.calls.filter(([, i]) => i?.method === 'DELETE').map(([u]) => String(u))

  async function setup(symbols: string[], extra: Record<string, unknown> = {}) {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/metrics/')) return new Response(JSON.stringify(symbols.map((s) => ({ ...row(s), ...extra }))), { status: 200 })
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return base(url, init)
    })
    render(<App />)
    await screen.findByRole('button', { name: `Quitar ${symbols[0]} de la lista` })
  }

  const quitar = (s: string) => fireEvent.click(screen.getByRole('button', { name: `Quitar ${s} de la lista` }))
  const rowSymbols = () => Array.from(document.querySelectorAll('tbody button.sym')).map((b) => b.textContent)

  afterEach(() => {
    vi.useRealTimers()
  })

  it('removal_waits_for_undo_window', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['NVDA', 'AAPL'])
    quitar('NVDA')
    expect(rowSymbols()).toEqual(['AAPL'])
    expect(document.querySelector('.undo')).toHaveTextContent('NVDA quitado de tu lista.')
    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeInTheDocument()
    expect(deletes()).toHaveLength(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(deletes()).toHaveLength(1)
    expect(deletes()[0]).toContain('NVDA')
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  it('undo_restores_row_without_request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['AAPL', 'NVDA', 'TSLA'])
    quitar('NVDA')
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(rowSymbols()).toEqual(['AAPL', 'NVDA', 'TSLA'])
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(deletes()).toHaveLength(0)
  })

  it('second_removal_sends_pending_first', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['NVDA', 'AAPL', 'TSLA'])
    quitar('NVDA')
    quitar('AAPL')
    expect(deletes()).toHaveLength(1)
    expect(deletes()[0]).toContain('NVDA')
    expect(document.querySelector('.undo')).toHaveTextContent('AAPL quitado de tu lista.')
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(rowSymbols()).toEqual(['AAPL', 'TSLA'])
  })

  it('pending_removal_sent_on_pagehide', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['NVDA', 'AAPL'])
    quitar('NVDA')
    expect(deletes()).toHaveLength(0)
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(deletes()).toHaveLength(1)
  })

  it('pagehide_delete_uses_keepalive', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['NVDA', 'AAPL'])
    quitar('NVDA')
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    const del = vi.mocked(globalThis.fetch).mock.calls.find(([, i]) => i?.method === 'DELETE')!
    expect(del[1]?.keepalive).toBe(true)
  })

  it('readding_a_pending_symbol_cancels_its_removal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['NVDA', 'AAPL'])
    quitar('NVDA')
    expect(rowSymbols()).toEqual(['AAPL'])
    fireEvent.change(document.getElementById('sym')!, { target: { value: 'NVDA' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Añadir a mi lista' })) })
    const posts = vi.mocked(globalThis.fetch).mock.calls.filter(([, i]) => i?.method === 'POST')
    expect(posts).toHaveLength(0)
    expect(rowSymbols()).toEqual(['AAPL', 'NVDA'])
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(deletes()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  it('opportunities_of_my_list_are_requested_again_after_the_delete_is_sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['NVDA', 'AAPL'])
    const inner = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      String(url).includes('/api/opportunities/') ? new Response(JSON.stringify({ results: [] }), { status: 200 }) : inner(url, init),
    )
    const opps = () => vi.mocked(globalThis.fetch).mock.calls.filter(([u]) => String(u).includes('/api/opportunities/')).length
    quitar('NVDA')
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    const before = opps()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(deletes()).toHaveLength(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(opps()).toBeGreaterThan(before)
  })

  it('open_profile_of_a_removed_symbol_offers_follow_once_the_delete_ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup(['NVDA', 'AAPL'])
    const co = (in_watchlist: boolean) => ({
      financial_currency: 'EUR',
      symbol: 'NVDA', name: 'Empresa NVDA', kind: 'EQUITY', currency: 'EUR', price: 10, change_pct: 0.01,
      sector: null, country: null, in_watchlist, in_portfolio: false,
      fundamentals: { market_cap: null, pe: null, forward_pe: null, eps: null, revenue: null, profit_margin: null, debt_to_equity: null, roe: null, beta: null, high_52w: null, low_52w: null },
      dividends: { yield: null, payout: null, last_amount: null, last_ex_date: null, by_year: [] },
    }) as Company
    vi.mocked(fetchCompany).mockImplementationOnce(async () => co(true)).mockImplementationOnce(async () => co(false))
    quitar('NVDA')
    fireEvent.change(document.getElementById('sym')!, { target: { value: 'NVDA' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ver ficha' })) })
    expect(await screen.findByRole('button', { name: 'Seguir' })).toBeInTheDocument()
    expect(screen.queryByText('En seguimiento')).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(deletes()).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Seguir' })).toBeInTheDocument()
    expect(screen.queryByText('En seguimiento')).toBeNull()
  })

  it('page_has_main_and_market_filters_group', async () => {
    await setup(['NVDA'])
    expect(screen.getByRole('main')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Filtrar por mercado' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Filtrar por mercado' })).toBeNull()
  })

  it('as_of_date_ignores_local_timezone', async () => {
    await setup(['NVDA'], { as_of: '2026-11-04' })
    expect(document.querySelector('.track-sub')).toHaveTextContent(/cierre 4 nov$/)
  })
})

describe('pestaña Comparar', () => {
  it('compare_tab_exists_after_tests_and_opens', async () => {
    render(<App />)
    const buttons = (await screen.findAllByRole('button')).map((b) => b.textContent)
    expect(buttons.indexOf('Comparar')).toBe(buttons.indexOf('Pruebas') + 1)
    await userEvent.click(screen.getByRole('button', { name: 'Comparar' }))
    expect(screen.getByRole('button', { name: 'Comparar' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('heading', { name: 'Comparar' })).toBeInTheDocument()
    expect(await screen.findByLabelText('Añadir a la comparación')).toBeVisible()
  })
})

describe('pestaña Pruebas', () => {
  const CASE = { symbol: 'AAPL', date: '2020-03-12', price: 62.06, returns: { '1': -0.02 } }
  const RESULT = {
    symbols_ok: 1, symbols_missing: [], used_universes: [], data_until: '2026-11-04', start: '2016-11-05', end: '2026-11-04',
    horizons: [], by_symbol: [], cases_total: 1, cases: [CASE],
  }
  function routePruebas() {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url).split('?')[0]
      if (u.endsWith('/api/backtests/saved/')) return new Response('[]', { status: 200 })
      if (u.endsWith('/api/portfolio/')) return new Response(JSON.stringify({ positions: [] }), { status: 200 })
      if (u.endsWith('/api/backtests/runs/') && init?.method === 'POST') {
        const run = { id: 1, status: 'done', progress: { done: 1, total: 1, stage: 'calculando' }, error: '', definition: {}, result: RESULT }
        return new Response(JSON.stringify(run), { status: 201 })
      }
      return base(url, init)
    })
  }

  it('tests_tab_exists', async () => {
    routePruebas()
    render(<App />)
    const buttons = (await screen.findAllByRole('button')).map((b) => b.textContent)
    expect(buttons.indexOf('Pruebas')).toBe(buttons.indexOf('Fondos') + 1)
    await userEvent.click(screen.getByRole('button', { name: 'Pruebas' }))
    expect(screen.getByRole('button', { name: 'Pruebas' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(await screen.findByRole('button', { name: 'Investigar nueva prueba' }))
    expect(await screen.findByLabelText('Añadir símbolo')).toBeVisible()
  })

  it('tests_tab_keeps_state', async () => {
    routePruebas()
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Pruebas' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Investigar nueva prueba' }))
    await userEvent.type(await screen.findByLabelText('Añadir símbolo'), 'AAPL{Enter}')
    expect(await screen.findByRole('button', { name: 'Quitar AAPL' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Seguimiento' }))
    await userEvent.click(screen.getByRole('button', { name: 'Pruebas' }))
    expect(screen.getByRole('button', { name: 'Quitar AAPL' })).toBeVisible()
  })

  async function runCase() {
    routePruebas()
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Pruebas' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Investigar nueva prueba' }))
    await userEvent.type(await screen.findByLabelText('Añadir símbolo'), 'AAPL{Enter}')
    await userEvent.selectOptions(screen.getAllByLabelText('Condición')[0], 'Sube más de')
    await userEvent.click(screen.getByRole('button', { name: 'Probar' }))
    const opener = await screen.findByRole('button', { name: /Abrir AAPL del/ })
    await userEvent.click(opener)
    return opener
  }

  it('case ficha returns to tests', async () => {
    const opener = await runCase()
    expect(await screen.findByRole('heading', { name: 'Empresa AAPL' })).toBeVisible()
    expect((await screen.findAllByText(/Compra ficticia/)).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Regresar a Pruebas' }))
    expect(document.querySelector('.ficha')).toBeNull()
    expect(screen.getByRole('button', { name: 'Pruebas' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('table', { name: 'Casos' })).toBeVisible()
    expect(opener).toHaveFocus()
  })

  it('test from case ficha clears marker', async () => {
    await runCase()
    await screen.findByRole('heading', { name: 'Empresa AAPL' })
    await userEvent.click(screen.getByRole('button', { name: 'Probar con esta acción' }))
    expect(screen.getByRole('button', { name: 'Pruebas' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelector('.ficha')).toBeNull()
    expect(screen.getByRole('button', { name: 'Quitar AAPL' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Seguimiento' }))
    await userEvent.type(await screen.findByLabelText('Símbolo', { selector: '#sym' }), 'SAN.MC')
    await userEvent.click(screen.getByRole('button', { name: 'Ver ficha' }))
    await screen.findByRole('heading', { name: 'Empresa SAN.MC' })
    expect(within(document.getElementById('ficha-empresa')!).queryByText(/Compra ficticia/)).not.toBeInTheDocument()
  })

  it('test from case ficha does not restore scroll nor focus', async () => {
    routePruebas()
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Pruebas' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Investigar nueva prueba' }))
    await userEvent.type(await screen.findByLabelText('Añadir símbolo'), 'AAPL{Enter}')
    await userEvent.selectOptions(screen.getAllByLabelText('Condición')[0], 'Sube más de')
    await userEvent.click(screen.getByRole('button', { name: 'Probar' }))
    const opener = await screen.findByRole('button', { name: /Abrir AAPL del/ })
    setScrollY(900)
    await userEvent.click(opener)
    await screen.findByRole('heading', { name: 'Empresa AAPL' })
    setScrollY(0)
    scrollTo.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Probar con esta acción' }))
    expect(document.querySelector('.ficha')).toBeNull()
    expect(screen.getByRole('button', { name: 'Pruebas' })).toHaveAttribute('aria-pressed', 'true')
    expect(scrollTo).not.toHaveBeenCalledWith(0, 900)
    expect(opener).not.toHaveFocus()
    expect(opener.closest('tr')).not.toHaveClass('selected')
  })

  it('profile_test_button_opens_tests_with_symbol', async () => {
    routePruebas()
    render(<App />)
    await userEvent.type(await screen.findByLabelText('Símbolo', { selector: '#sym' }), 'AAPL')
    await userEvent.click(screen.getByRole('button', { name: 'Ver ficha' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Probar con esta acción' }))
    expect(screen.getByRole('button', { name: 'Pruebas' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('button', { name: 'Quitar AAPL' })).toBeVisible()
    expect(screen.getAllByLabelText('Condición')).toHaveLength(1)
    expect(screen.getByLabelText('Condición')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Probar' })).toBeDisabled()
  })
})

describe('Novedades y Oportunidades en pestañas', () => {
  const mover = (symbol: string, times: number | null) => ({
    symbol, name: `Nombre ${symbol}`, currency: 'USD', price: 10, as_of: '2026-11-04', change_1d: 0.01, change_5d: -0.2,
    times_normal: times, from_52w_high: -0.3, spark_3m: null,
  })
  const moversBody = (results: unknown[]) => ({ universe: 'sp500', scan: { running: false, updated_at: null, error: null, count: results.length }, results })
  const opp = { symbol: 'OPP', name: 'Opp SA', currency: 'EUR', price: 5, from_52w_high: -0.3, pe: 10, forward_pe: null, dividend_yield: null, sector: null, reasons: [{ kind: 'drop', value: -0.3 }], in_zone: true }
  const lines = () => Array.from(Array.from(document.querySelectorAll('h1')).find((h) => h.textContent === 'Mi lista')?.parentElement?.querySelectorAll('.headline-line') ?? []).map((l) => l.textContent?.replace(/\s+/g, ' ').trim())

  function routeAll(opts: { rows?: unknown[]; movers?: unknown[] | 'error'; opps?: unknown[]; zone?: number }) {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/metrics/')) return new Response(JSON.stringify(opts.rows ?? []), { status: 200 })
      if (u.includes('/api/movers/')) {
        if (opts.movers === 'error') return new Response('boom', { status: 500 })
        if (opts.movers) return new Response(JSON.stringify(moversBody(opts.movers)), { status: 200 })
      }
      if (u.includes('/api/opportunities/')) {
        if (u.includes('universe=watchlist') && opts.zone !== undefined) {
          return new Response(JSON.stringify({ results: Array.from({ length: opts.zone }, () => opp) }), { status: 200 })
        }
        if (opts.opps) return new Response(JSON.stringify({ results: opts.opps }), { status: 200 })
      }
      return base(url, init)
    })
  }

  const barNames = () =>
    within(screen.getByRole('navigation', { name: 'Dineros' })).getAllByRole('button').map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').split(',')[0])

  it('tabs in order', async () => {
    routeAll({ movers: 'error' })
    render(<App />)
    await screen.findByRole('button', { name: 'Seguimiento' })
    expect(barNames()).toEqual(['Seguimiento', 'Novedades', 'Oportunidades', 'Mi cartera', 'Histórico', 'Fondos', 'Pruebas', 'Comparar'])
  })

  it('tracking no longer shows opportunities', async () => {
    routeAll({ rows: [ROW] })
    render(<App />)
    await screen.findByText('Iberdrola')
    expect(screen.queryByLabelText('Caída mínima desde el máximo de 52 semanas, en %')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Oportunidades' })).not.toBeInTheDocument()
  })

  it('opportunities tab shows the panel', async () => {
    routeAll({ rows: [ROW] })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Oportunidades' }))
    expect(await screen.findByRole('heading', { name: 'Oportunidades' })).toBeVisible()
    expect(screen.getByLabelText('Caída mínima desde el máximo de 52 semanas, en %')).toBeVisible()
  })

  it('saved_watch_link_without_saved_tests_opens_the_tests_tab', async () => {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/backtests/saved/')) return new Response('[]', { status: 200 })
      if (u.includes('/api/backtests/watch/')) return new Response(JSON.stringify({ tests: [] }), { status: 200 })
      return base(url, init)
    })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Oportunidades' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Pruebas guardadas' }))
    await userEvent.click(await screen.findByRole('button', { name: /Ir a Pruebas/ }))
    expect(screen.getByRole('button', { name: 'Pruebas' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Oportunidades' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('novedades count preloaded', async () => {
    routeAll({ movers: [mover('AAA', 4), mover('BBB', 5), mover('CCC', 2), mover('DDD', null)] })
    render(<App />)
    const btn = await screen.findByRole('button', { name: 'Novedades, 2 con movimientos fuertes' })
    expect(within(btn).getByText('2')).toHaveClass('tab-count')
  })

  it('novedades count absent on error', async () => {
    routeAll({ rows: [ROW], movers: 'error' })
    render(<App />)
    expect(await screen.findByText('Iberdrola')).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: 'Novedades' })
    expect(btn.querySelector('.tab-count')).toBeNull()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('novedades count absent while scanning without data', async () => {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    let calls = 0
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('/api/movers/')) {
        const first = ++calls === 1
        const body = first
          ? { universe: 'sp500', scan: { running: true, updated_at: null, error: null, count: 0 }, results: [{ ...mover('AAA', null), times_normal: undefined }] }
          : moversBody([mover('AAA', 4), mover('BBB', 5)])
        return new Response(JSON.stringify(body), { status: 200 })
      }
      return base(url, init)
    })
    render(<App />)
    await waitFor(() => expect(calls).toBe(1))
    const btn = screen.getByRole('button', { name: 'Novedades' })
    expect(btn.querySelector('.tab-count')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Novedades, 2 con movimientos fuertes' }, { timeout: 7000 })).toBeInTheDocument()
  }, 12000)

  it('tracking headline without visiting opportunities', async () => {
    localStorage.setItem('oportunidades', JSON.stringify({ drop: '15', pe: '15', universe: 'watchlist' }))
    routeAll({ rows: [0, 1, 2].map((i) => ({ ...ROW, symbol: `S${i}.MC`, name: `Valor ${i}` })), zone: 1 })
    render(<App />)
    await waitFor(() => expect(lines()).toEqual(['Uno de tus tres valores', 'cumple hoy tus umbrales.']))
  })
})

describe('ficha a pantalla completa', () => {
  const mover = { symbol: 'AAA', name: 'Nombre AAA', currency: 'USD', price: 10, as_of: '2026-11-04', change_1d: 0.01, change_5d: -0.2, times_normal: 4, from_52w_high: -0.3, spark_3m: null }
  const opp = (symbol: string) => ({ symbol, name: `Opp ${symbol}`, currency: 'EUR', price: 5, from_52w_high: -0.3, pe: 10, forward_pe: null, dividend_yield: null, sector: null, reasons: [{ kind: 'drop', value: -0.3 }] })
  const TRIP = {
    position_id: 3, name: 'Iberdrola', symbol: 'IBE.MC', currency: 'EUR', status: 'closed', sell_id: 12, units: 30,
    entry: { date: '2027-01-12', price: 11.2, dist_ma200: -0.06, from_high: -0.18, pe: 14.1 },
    exit: { date: '2027-06-03', price: 12.9, dist_ma200: 0.09, from_high: -0.02, pe: 17.0 },
    days: 142, cost_eur: 336, proceeds_eur: 387, gain_eur: 51, gain_pct: 0.1518, annualized: 0.437,
  }
  const position = {
    id: 2, name: 'Iberdrola', kind: 'EQUITY', source: 'YAHOO', symbol: 'IBE.MC', currency: 'EUR',
    value: 3165, invested: 3000, contributed: 3000, gain: 165, gain_pct: 0.055, annualized_return: 0.05,
    price_ok: true, last_valuation_date: null, first_date: '2025-03-01',
  }
  const fund = (id: number, name: string) => ({
    id, symbol: `F${id}`, isin: '', name, group: 'Renta fija', currency: 'EUR', ter: null, ter_source: null,
    return_1y: 0.05, return_3y: 0.02, return_5y: 0.03, volatility_3y: 0.04, max_drawdown_5y: -0.1, first_date: '2015-01-02',
  })
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
  const tradesCount = () => vi.mocked(globalThis.fetch).mock.calls.filter(([u]) => String(u).includes('/api/trades/')).length

  function routeFull(rows: unknown[] = [ROW]) {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/metrics/')) return json(rows)
      if (u.includes('/api/movers/')) return json({ universe: 'sp500', scan: { running: false, updated_at: null, error: null, count: 1 }, results: [mover] })
      if (u.includes('/api/opportunities/')) return json({ results: ['O1', 'O2', 'O3', 'O4'].map(opp) })
      if (u.includes('/api/trades/')) {
        tradesCount()
        return json({ trips: [TRIP], summary: { closed: 1, open: 0, sells: 1, win_rate: 1, realized_eur: 51, unrealized_eur: 0 }, patterns: [], excluded: [], price_errors: [] })
      }
      if (/\/api\/portfolio\/positions\/2\/$/.test(u)) {
        return json({ ...position, movements: [], valuations: [], series: { dates: [], value: [], invested: [] }, pe: null, from_52w_high: null })
      }
      if (/\/api\/portfolio\/$/.test(u)) {
        return json({ totals: { value: 3165, invested: 3000, contributed: 3000, gain: 165, gain_pct: 0.055, complete: true }, positions: [position], series: { dates: [], value: [], invested: [], positions: {} } })
      }
      if (u.includes('/api/funds/') && !init?.method) return json([fund(1, 'Fondo Uno')])
      return base(url, init)
    })
  }

  const click = (el: HTMLElement) => userEvent.click(el)
  const tabBtn = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) })
  const click_tab = (name: string) => click(tabBtn(name))
  const noFicha = () => expect(document.querySelector('.ficha')).toBeNull()
  const rowOpener = (text: string) => screen.getByText(text).closest('tr')!.querySelector<HTMLElement>('button.sym')!

  type Entry = { tab: string; sym: string; open: () => Promise<HTMLElement> }
  async function viaRow() {
    const opener = await screen.findByRole('button', { name: 'IBE.MC' })
    await click(await screen.findByText('Iberdrola'))
    return opener
  }
  async function viaSearch() {
    const input = await screen.findByLabelText('Símbolo', { selector: '#sym' })
    await userEvent.type(input, 'SAN.MC')
    await click(screen.getByRole('button', { name: 'Ver ficha' }))
    return input
  }
  async function viaMovers() {
    await click_tab('Novedades')
    await click(await screen.findByText('Nombre AAA'))
    return rowOpener('Nombre AAA')
  }
  const viaOpp = (sym: string) => async () => {
    await click_tab('Oportunidades')
    const b = await screen.findByRole('button', { name: sym })
    await click(b)
    return b
  }
  async function viaPortfolio() {
    await click_tab('Mi cartera')
    await click(await screen.findByRole('row', { name: /Iberdrola/ }))
    const b = await screen.findByRole('button', { name: 'Ver ficha' })
    await click(b)
    return b
  }
  async function viaHistory() {
    await click_tab('Histórico')
    await click(await screen.findByRole('row', { name: /Iberdrola/ }))
    const b = await screen.findByRole('button', { name: 'Ver ficha' })
    await click(b)
    return b
  }
  async function viaFunds() {
    await click_tab('Fondos')
    const b = await screen.findByRole('button', { name: 'Fondo Uno' })
    await click(b)
    return b
  }

  const ENTRIES: [string, Entry][] = [
    ['Seguimiento fila', { tab: 'Seguimiento', sym: 'IBE.MC', open: viaRow }],
    ['Seguimiento buscador', { tab: 'Seguimiento', sym: 'SAN.MC', open: viaSearch }],
    ['Novedades', { tab: 'Novedades', sym: 'AAA', open: viaMovers }],
    ['Oportunidades tarjeta', { tab: 'Oportunidades', sym: 'O1', open: viaOpp('O1') }],
    ['Oportunidades tabla', { tab: 'Oportunidades', sym: 'O4', open: viaOpp('O4') }],
    ['Mi cartera', { tab: 'Mi cartera', sym: 'IBE.MC', open: viaPortfolio }],
    ['Histórico', { tab: 'Histórico', sym: 'IBE.MC', open: viaHistory }],
    ['Fondos', { tab: 'Fondos', sym: 'F1', open: viaFunds }],
  ]

  it.each(ENTRIES)('ficha replaces the tab content: %s', async (_n, e) => {
    routeFull()
    render(<App />)
    const opener = await e.open()
    expect(await screen.findByRole('heading', { level: 2, name: `Empresa ${e.sym}` })).toBeVisible()
    expect(opener.closest('[hidden]')).not.toBeNull()
    expect(screen.getByRole('button', { name: `Regresar a ${e.tab}` })).toBeInTheDocument()
    expect(tabBtn(e.tab)).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelectorAll('.ficha')).toHaveLength(1)
    expect(document.querySelector('.ficha')!.id).toBe('ficha-empresa')
  })

  it('back restores the tab', async () => {
    routeFull()
    render(<App />)
    await click(await screen.findByRole('button', { name: 'Europa' }))
    await viaRow()
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    await click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(document.querySelector('.table-wrap')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Europa' })).toHaveAttribute('aria-pressed', 'true')
    noFicha()
  })

  it('restores scroll after back', async () => {
    routeFull()
    render(<App />)
    await screen.findByText('Iberdrola')
    setScrollY(900)
    await viaRow()
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
    setScrollY(0)
    // El scroll guardado se aplica con la pestaña de origen ya visible (sin hidden en el momento de la llamada)
    const origin = document.querySelector('.table-wrap')!
    const hiddenAtRestore: boolean[] = []
    scrollTo.mockImplementation((_x: number, y: number) => {
      if (y === 900) hiddenAtRestore.push(origin.closest('[hidden]') !== null)
    })
    try {
      await click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    } finally {
      scrollTo.mockImplementation(() => {})
    }
    expect(scrollTo.mock.lastCall).toEqual([0, 900])
    expect(hiddenAtRestore).toEqual([false])
  })

  it('focus returns to opener', async () => {
    routeFull()
    render(<App />)
    await viaMovers()
    await screen.findByRole('heading', { level: 2, name: 'Empresa AAA' })
    const opener = rowOpener('Nombre AAA')
    await click(screen.getByRole('button', { name: 'Regresar a Novedades' }))
    expect(document.activeElement).toBe(opener)
    expect(opener).toHaveClass('sym')
  })

  it('focus falls back to the tab button', async () => {
    routeFull()
    render(<App />)
    const opener = await viaMovers()
    await screen.findByRole('heading', { level: 2, name: 'Empresa AAA' })
    opener.remove()
    await click(screen.getByRole('button', { name: 'Regresar a Novedades' }))
    expect(document.activeElement).toBe(tabBtn('Novedades'))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('row stays marked after back', async () => {
    routeFull()
    render(<App />)
    await viaRow()
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    await click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(screen.getByText('Iberdrola').closest('tr')).toHaveClass('selected')
    await click_tab('Novedades')
    await click_tab('Seguimiento')
    expect(screen.getByText('Iberdrola').closest('tr')).not.toHaveClass('selected')
  })

  it('el Atrás del navegador devuelve lo mismo que «Regresar»: fila marcada, foco y scroll', async () => {
    routeFull()
    render(<App />)
    await screen.findByText('Iberdrola')
    setScrollY(900)
    const opener = await viaRow()
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    setScrollY(0)
    act(() => window.history.back())
    await waitFor(() => noFicha())
    expect(screen.getByText('Iberdrola').closest('tr')).toHaveClass('selected')
    expect(document.activeElement).toBe(opener)
    expect(scrollTo.mock.lastCall).toEqual([0, 900])
  })

  it('origin tab acts as back', async () => {
    routeFull()
    render(<App />)
    await screen.findByRole('button', { name: 'Seguimiento' })
    setScrollY(700)
    const opener = await viaOpp('O1')()
    await screen.findByRole('heading', { level: 2, name: 'Empresa O1' })
    setScrollY(0)
    await click_tab('Oportunidades')
    noFicha()
    expect(document.querySelector('.opps')).toBeVisible()
    expect(scrollTo.mock.lastCall).toEqual([0, 700])
    expect(document.activeElement).toBe(opener)
  })

  it('other tab drops the ficha', async () => {
    routeFull()
    render(<App />)
    await viaRow()
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    await click_tab('Fondos')
    noFicha()
    expect(await screen.findByRole('heading', { name: 'Añadir fondo' })).toBeVisible()
    await click_tab('Seguimiento')
    noFicha()
    expect(document.querySelector('.track-filters')).toBeVisible()
  })

  it('back to history does not remount', async () => {
    routeFull()
    render(<App />)
    await viaHistory()
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    await click(screen.getByRole('button', { name: 'Regresar a Histórico' }))
    noFicha()
    expect(screen.getByRole('row', { name: /Iberdrola/ })).toBeVisible()
    expect(tradesCount()).toBe(1)
  })

  it('undo toast stays over the ficha', async () => {
    routeFull()
    render(<App />)
    await screen.findByText('Iberdrola')
    fireEvent.click(screen.getByRole('button', { name: 'Quitar IBE.MC de la lista' }))
    await viaSearch()
    await screen.findByRole('heading', { level: 2, name: 'Empresa SAN.MC' })
    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeVisible()
    expect(screen.queryByRole('row', { name: /Iberdrola/, hidden: true })).toBeNull()
    await click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
    expect(screen.getByRole('row', { name: /Iberdrola/, hidden: true })).toBeInTheDocument()
  })
})

describe('buscador de símbolos en Seguimiento', () => {
  const hit = { symbol: 'SAN.MC', name: 'Santander', exchange: 'Madrid', type: 'EQUITY', in_watchlist: false, in_portfolio: false }
  const posts = () => vi.mocked(globalThis.fetch).mock.calls.filter(([, i]) => i?.method === 'POST')

  function routePost(status: number, body: unknown) {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      init?.method === 'POST' && String(url).includes('/api/watchlist/')
        ? new Response(JSON.stringify(body), { status })
        : base(url, init),
    )
  }

  beforeEach(() => {
    vi.mocked(searchSymbols).mockReset()
    vi.mocked(searchSymbols).mockResolvedValue([hit] as never)
  })

  const field = () => screen.findByLabelText('Símbolo', { selector: '#sym' })

  it('hay un solo buscador de símbolo', async () => {
    render(<App />)
    await field()
    expect(document.getElementById('ver-sym')).toBeNull()
    expect(screen.getAllByRole('combobox').filter((c) => c.closest('.top'))).toHaveLength(1)
  })

  it('elegir una sugerencia rellena el campo y no abre la ficha', async () => {
    render(<App />)
    await userEvent.type(await field(), 'santan')
    await userEvent.click(await screen.findByRole('option', { name: /Santander/ }))
    expect(await field()).toHaveValue('SAN.MC')
    expect(screen.queryByRole('heading', { level: 2, name: 'Empresa SAN.MC' })).toBeNull()
    expect(fetchCompany).not.toHaveBeenCalledWith('SAN.MC')
    expect(posts()).toHaveLength(0)
  })

  it('Ver ficha abre la ficha del símbolo elegido', async () => {
    render(<App />)
    await userEvent.type(await field(), 'santan')
    await userEvent.click(await screen.findByRole('option', { name: /Santander/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Ver ficha' }))
    await screen.findByRole('heading', { level: 2, name: 'Empresa SAN.MC' })
    expect(posts()).toHaveLength(0)
  })

  it('Enter con el símbolo completo abre la ficha', async () => {
    render(<App />)
    await userEvent.type(await field(), 'SAN.MC{Enter}')
    await screen.findByRole('heading', { level: 2, name: 'Empresa SAN.MC' })
    expect(posts()).toHaveLength(0)
  })

  it('Añadir a mi lista da de alta el símbolo elegido', async () => {
    render(<App />)
    await userEvent.type(await field(), 'santan')
    await userEvent.click(await screen.findByRole('option', { name: /Santander/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Añadir a mi lista' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(String(posts()[0][0])).toContain('/api/watchlist/')
    expect(JSON.parse(String(posts()[0][1]?.body))).toEqual({ symbol: 'SAN.MC' })
  })

  it('añadir con 404 abre sugerencias', async () => {
    routePost(404, { error: 'Yahoo Finance no encuentra FOO.MC.' })
    render(<App />)
    await userEvent.type(await field(), 'FOO.MC')
    await userEvent.click(screen.getByRole('button', { name: 'Añadir a mi lista' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText('¿Querías decir…?') ?? screen.queryByText(/No encuentro nada parecido a «FOO\.MC»/)).not.toBeNull())
    expect(screen.queryByText(/Yahoo Finance no encuentra/)).toBeNull()
  })

  it('añadir con 409 mantiene el error', async () => {
    routePost(409, { error: 'SAN.MC ya está en la lista.' })
    render(<App />)
    await userEvent.type(await field(), 'SAN.MC')
    await userEvent.click(screen.getByRole('button', { name: 'Añadir a mi lista' }))
    expect(await screen.findByText(/ya está en la lista/)).toBeInTheDocument()
  })

  it('con el POST de Añadir pendiente, otro clic no lanza otro POST', async () => {
    let release: () => void = () => {}
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      if (init?.method === 'POST' && String(url).includes('/api/watchlist/')) {
        await new Promise<void>((r) => { release = r })
        return new Response('{}', { status: 201 })
      }
      return base(url, init)
    })
    render(<App />)
    await userEvent.type(await field(), 'SAN.MC')
    const add = screen.getByRole('button', { name: 'Añadir a mi lista' })
    await userEvent.click(add)
    await waitFor(() => expect(posts()).toHaveLength(1))
    fireEvent.click(add)
    fireEvent.click(add)
    expect(posts()).toHaveLength(1)
    release()
  })
})

describe('Seguimiento: cifras, zona y tabla densa', () => {
  const R = (o: Record<string, unknown>) => ({ ...ROW, pe: null, change_1d: null, from_52w_high: null, ...o })
  const spark = [10, 11, 12]
  const rows = [
    R({ symbol: 'NVDA', name: 'Nvidia', change_1d: 0.028, from_52w_high: -0.22, spark_3m: spark }),
    R({ symbol: 'ITX.MC', name: 'Inditex', change_1d: -0.017, from_52w_high: -0.05, spark_3m: null }),
    R({ symbol: 'ASML', name: 'ASML Holding', from_52w_high: -0.252, spark_3m: spark }),
    R({ symbol: 'SAN.MC', name: 'Santander', pe: 11.8, from_52w_high: -0.02, spark_3m: spark }),
    R({ symbol: 'AAPL', name: 'Apple', pe: 30, change_1d: 0.001, from_52w_high: -0.03, spark_3m: spark }),
    R({ symbol: 'BAD', name: 'Roto', ok: false, change_1d: 0.5, from_52w_high: -0.9 }),
  ]

  function setup(list: unknown[] = rows, thr: { drop: string; pe: string } = { drop: '15', pe: '15' }) {
    localStorage.setItem('oportunidades', JSON.stringify({ ...thr, universe: 'watchlist' }))
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/metrics/')) return new Response(JSON.stringify(list), { status: 200 })
      if (u.includes('/api/opportunities/')) return new Response(JSON.stringify({ results: [] }), { status: 200 })
      return base(url, init)
    })
  }
  const figure = (label: string) => screen.getByText(label).closest('.day-figure') as HTMLElement
  const rowOf = (sym: string) => screen.getByRole('button', { name: sym }).closest('tr') as HTMLElement
  const cell = (tr: HTMLElement, header: string) => {
    const ths = Array.from(document.querySelectorAll('thead th')).map((t) => t.textContent ?? '')
    return tr.children[ths.findIndex((t) => t.includes(header))] as HTMLElement
  }

  it('las tres cifras del día', async () => {
    setup()
    render(<App />)
    await screen.findByText('Nvidia')
    expect(figure('Mejor hoy')).toHaveTextContent(/NVDA\s\+2,8\s%/)
    expect(figure('Peor hoy')).toHaveTextContent(/ITX\.MC\s[-−]1,7\s%/)
    expect(figure('Más lejos de su máximo')).toHaveTextContent(/ASML\s[-−]25,2\s%/)
  })

  it('con un solo valor con datos siguen las tres cifras, con «—» en las que faltan', async () => {
    setup([rows[0]])
    render(<App />)
    await screen.findByText('Nvidia')
    expect(document.querySelectorAll('.day-figure')).toHaveLength(3)
    expect(figure('Mejor hoy').querySelector('dd')).toHaveTextContent('—')
    expect(figure('Peor hoy').querySelector('dd')).toHaveTextContent('—')
    expect(figure('Más lejos de su máximo')).toHaveTextContent(/NVDA\s[-−]22,0\s%/)
  })

  it('con valores pero ninguno con datos de precio también salen las tres cifras', async () => {
    setup([R({ symbol: 'BAD', name: 'Roto', ok: false })])
    render(<App />)
    await screen.findByText('Roto')
    expect(document.querySelectorAll('.day-figure')).toHaveLength(3)
    expect(figure('Más lejos de su máximo').querySelector('dd')).toHaveTextContent('—')
  })

  it('una fila sin datos no entra en las cifras', async () => {
    setup()
    render(<App />)
    await screen.findByText('Nvidia')
    expect(document.querySelector('.day-figures')).not.toHaveTextContent('BAD')
  })

  it('marca solo los que cumplen los dos y recuadra cada cifra', async () => {
    setup([...rows, R({ symbol: 'BOTH', name: 'Los dos', pe: 9, from_52w_high: -0.3, spark_3m: spark })])
    render(<App />)
    await screen.findByText('Nvidia')
    const both = rowOf('BOTH')
    expect(within(both).getByText('cumple tus umbrales')).toBeInTheDocument()
    expect(cell(both, 'Desde máx.').querySelector('.zone-hit')).not.toBeNull()
    expect(cell(both, 'PER').querySelector('.zone-hit')).not.toBeNull()
    const asml = rowOf('ASML')
    expect(within(asml).queryByText('cumple tus umbrales')).toBeNull()
    expect(cell(asml, 'Desde máx.').querySelector('.zone-hit')).not.toBeNull()
    const san = rowOf('SAN.MC')
    expect(within(san).queryByText('cumple tus umbrales')).toBeNull()
    expect(cell(san, 'PER').querySelector('.zone-hit')).not.toBeNull()
    expect(screen.getAllByText('cumple tus umbrales')).toHaveLength(1)
  })

  it('con un solo umbral la marca sigue a ese umbral', async () => {
    setup(rows, { drop: '15', pe: '' })
    render(<App />)
    await screen.findByText('Nvidia')
    expect(within(rowOf('ASML')).getByText('cumple tus umbrales')).toBeInTheDocument()
    expect(within(rowOf('NVDA')).getByText('cumple tus umbrales')).toBeInTheDocument()
    expect(within(rowOf('SAN.MC')).queryByText('cumple tus umbrales')).toBeNull()
  })

  it('sin umbrales ninguna fila lleva la marca', async () => {
    setup(rows, { drop: '', pe: '' })
    render(<App />)
    await screen.findByText('Nvidia')
    expect(screen.queryByText('cumple tus umbrales')).toBeNull()
    expect(document.querySelector('.zone-hit')).toBeNull()
  })

  it('no hay deslizador de rango; hay Desde máx. y una minigráfica por fila', async () => {
    setup()
    render(<App />)
    await screen.findByText('Nvidia')
    expect(document.querySelector('.range')).toBeNull()
    expect(screen.queryByText('Rango 52 sem.')).toBeNull()
    expect(screen.getByRole('button', { name: /Desde máx\./ })).toBeInTheDocument()
    expect(rowOf('NVDA').querySelector('svg.spark')).not.toBeNull()
    expect(rowOf('ITX.MC').querySelector('svg.spark')).toBeNull()
    expect(rowOf('ITX.MC').querySelector('.spark-empty')).toHaveTextContent('—')
  })

  it('lista vacía: sin cifras', async () => {
    setup([])
    render(<App />)
    await screen.findByText(/Tu lista está vacía/, { selector: 'td' })
    expect(document.querySelector('.day-figures')).toBeNull()
  })

  it('el texto de valores y cierre va junto a los filtros', async () => {
    setup([{ ...rows[0], as_of: '2026-11-06' }])
    render(<App />)
    await screen.findByText('Nvidia')
    expect(document.querySelector('.track-filters-row .track-sub')).toHaveTextContent(/1 valor · cierre 6 nov/)
  })
})

describe('Seguimiento: aviso de Deshacer', () => {
  const rowsU = ['NVDA', 'AAPL'].map((symbol) => ({ ...ROW, symbol, name: `Empresa ${symbol}` }))

  async function setup() {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.includes('/api/metrics/')) return new Response(JSON.stringify(rowsU), { status: 200 })
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return base(url, init)
    })
    render(<App />)
    await screen.findByRole('button', { name: 'Quitar NVDA de la lista' })
  }
  const deletes = () => vi.mocked(globalThis.fetch).mock.calls.filter(([, i]) => i?.method === 'DELETE')

  afterEach(() => {
    vi.useRealTimers()
  })

  it('el aviso va dentro de un role=status que ya existía', async () => {
    await setup()
    const region = document.querySelector('.page > [role="status"]') as HTMLElement
    expect(region).not.toBeNull()
    expect(region).toBeEmptyDOMElement()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar NVDA de la lista' }))
    expect(document.querySelector('.page > [role="status"]')).toBe(region)
    expect(region).toHaveTextContent('NVDA quitado de tu lista.')
  })

  it('tras quitar con el teclado el foco no queda en body', async () => {
    await setup()
    screen.getByRole('button', { name: 'Quitar NVDA de la lista' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Deshacer' }))
  })

  it('con el foco en Deshacer el aviso no caduca a los 5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar NVDA de la lista' }))
    const undo = screen.getByRole('button', { name: 'Deshacer' })
    act(() => undo.focus())
    await act(async () => { await vi.advanceTimersByTimeAsync(7000) })
    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeInTheDocument()
    expect(deletes()).toHaveLength(0)
    act(() => undo.blur())
    await act(async () => { await vi.advanceTimersByTimeAsync(5500) })
    expect(deletes()).toHaveLength(1)
  })

  it('con el ratón encima el aviso no caduca a los 5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await setup()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar NVDA de la lista' }))
    const undo = screen.getByRole('button', { name: 'Deshacer' })
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    fireEvent.mouseEnter(undo.parentElement!)
    await act(async () => { await vi.advanceTimersByTimeAsync(7000) })
    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeInTheDocument()
    expect(deletes()).toHaveLength(0)
    fireEvent.mouseLeave(undo.parentElement!)
    await act(async () => { await vi.advanceTimersByTimeAsync(5500) })
    expect(deletes()).toHaveLength(1)
  })
})

describe('direcciones en la URL', () => {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
  const SAVED = {
    id: 9, name: 'Caídas SAN', watched: false, updated_at: '2026-11-05T15:00:00Z', note: '', tested_at: '2026-11-05T15:00:00Z',
    summary: { days: 1, n: 1, edge: null, edge_low: null, edge_high: null, distinct: false, cases_total: 1, start: '2016-11-05', end: '2026-11-04', used_universes: [] },
    definition: { symbols: ['SAN.MC'], universes: [], start: null, end: null, horizons: [1], cost: 0.002, cooldown: 3, groups: [[{ type: 'rsi', side: 'below', threshold: 30 }]] },
    result: {
      symbols_ok: 1, symbols_missing: [], used_universes: [], data_until: '2026-11-04', start: '2016-11-05', end: '2026-11-04',
      horizons: [], by_symbol: [], cases_total: 1, cases: [{ symbol: 'SAN.MC', date: '2026-03-04', price: 4.1, returns: { '1': 0.01 } }],
    },
  }
  function routeSaved() {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const u = String(url).split('?')[0]
      if (u.endsWith('/api/backtests/saved/9/')) return json(SAVED)
      if (u.endsWith('/api/backtests/saved/')) return json([])
      if (u.endsWith('/api/portfolio/')) return json({ positions: [] })
      return base(url, init)
    })
  }
  function withRow() {
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
      String(url).includes('/api/metrics/') ? json([ROW]) : base(url, init),
    )
  }
  const hash = () => window.location.hash

  it('abrir una pestaña añade una entrada y Atrás vuelve a la anterior', async () => {
    render(<App />)
    await screen.findByRole('button', { name: 'Seguimiento' })
    await waitFor(() => expect(hash()).toBe('#/seguimiento'))
    const length = window.history.length
    await userEvent.click(screen.getByRole('button', { name: 'Mi cartera' }))
    expect(hash()).toBe('#/cartera')
    expect(window.history.length).toBe(length + 1)
    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Seguimiento' })).toHaveAttribute('aria-pressed', 'true'))
    expect(hash()).toBe('#/seguimiento')
  })

  it('ficha desde Comparar: recargar la deja y Atrás vuelve a Comparar', async () => {
    window.history.replaceState(null, '', '#/comparar')
    window.history.pushState({ prev: '#/comparar' }, '', '#/comparar/ficha/%5EIBEX')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Empresa ^IBEX' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Regresar a Comparar' })).toBeInTheDocument()
    act(() => window.history.back())
    await waitFor(() => expect(document.querySelector('.ficha')).toBeNull())
    expect(hash()).toBe('#/comparar')
    expect(screen.getByRole('button', { name: 'Comparar' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('heading', { name: 'Comparar' })).toBeVisible()
  })

  it('dirección desconocida abre Seguimiento y sustituye la dirección sin entrada nueva', async () => {
    window.history.replaceState(null, '', '#/nada')
    const length = window.history.length
    render(<App />)
    await waitFor(() => expect(hash()).toBe('#/seguimiento'))
    expect(window.history.length).toBe(length)
    expect(screen.getByRole('button', { name: 'Seguimiento' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('cerrar la ficha con su botón equivale a Atrás si la entrada anterior es la pestaña de origen', async () => {
    withRow()
    render(<App />)
    await userEvent.click(await screen.findByText('Iberdrola'))
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    expect(hash()).toBe('#/seguimiento/ficha/IBE.MC')
    const back = vi.spyOn(window.history, 'back')
    await userEvent.click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(back).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(hash()).toBe('#/seguimiento'))
    expect(document.querySelector('.ficha')).toBeNull()
    back.mockRestore()
  })

  it('cerrar una ficha abierta por dirección sustituye por la pestaña', async () => {
    window.history.replaceState(null, '', '#/seguimiento/ficha/IBE.MC')
    const length = window.history.length
    const back = vi.spyOn(window.history, 'back')
    render(<App />)
    await screen.findByRole('heading', { level: 2, name: 'Empresa IBE.MC' })
    await userEvent.click(screen.getByRole('button', { name: 'Regresar a Seguimiento' }))
    expect(back).not.toHaveBeenCalled()
    expect(hash()).toBe('#/seguimiento')
    expect(window.history.length).toBe(length)
    expect(document.querySelector('.ficha')).toBeNull()
    back.mockRestore()
  })

  it('Probar con esta acción abre #/pruebas', async () => {
    withRow()
    routeSaved()
    render(<App />)
    await userEvent.click(await screen.findByText('Iberdrola'))
    await userEvent.click(await screen.findByRole('button', { name: 'Probar con esta acción' }))
    expect(hash()).toBe('#/pruebas')
    expect(screen.getByRole('button', { name: 'Pruebas' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('la ficha de un caso de una guardada es #/pruebas/9/ficha/SAN.MC?fecha=2026-03-04 y lleva la marca «Compra ficticia»', async () => {
    routeSaved()
    window.history.replaceState(null, '', '#/pruebas/9')
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /Abrir SAN.MC del/ }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Empresa SAN.MC' })).toBeVisible()
    expect(hash()).toBe('#/pruebas/9/ficha/SAN.MC?fecha=2026-03-04')
    expect((await screen.findAllByText(/Compra ficticia/)).length).toBeGreaterThan(0)
  })

  it('abrir dos casos del mismo valor deja la gráfica en el rango de cada uno', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-10T12:00:00'))
    try {
      routeSaved()
      const label: Record<string, string> = { '6m': '6M', '1a': '1A', '2a': '2A', '5a': '5A' }
      const pressed = () =>
        within(screen.getByRole('group', { name: 'Periodo' })).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent
      const recent = '2026-10-01'
      const old = '2023-01-02'
      expect(rangeFor(recent)).not.toBe(rangeFor(old))
      window.history.replaceState(null, '', `#/pruebas/9/ficha/SAN.MC?fecha=${recent}`)
      render(<App />)
      await screen.findByRole('heading', { level: 2, name: 'Empresa SAN.MC' })
      await waitFor(() => expect(pressed()).toBe(label[rangeFor(recent)]))
      act(() => { window.location.hash = `#/pruebas/9/ficha/SAN.MC?fecha=${old}` })
      await waitFor(() => expect(pressed()).toBe(label[rangeFor(old)]))
    } finally {
      vi.useRealTimers()
    }
  })
})
