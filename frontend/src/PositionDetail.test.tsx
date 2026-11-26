import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { History, PositionDetail as Detail } from './api'
import { fmtPrice } from './format'
import PositionDetail from './PositionDetail'

vi.mock('./ClassificationEditor', () => ({
  default: ({ classKey, onSaved }: { classKey: string; onSaved?: () => void }) => (
    <div data-testid="classification-editor">
      {classKey}
      <button type="button" onClick={onSaved}>guardar clasificación</button>
    </div>
  ),
}))

const yahoo: Detail = {
  id: 2, name: 'Fondo Renta Fija', kind: 'FUND', source: 'YAHOO', symbol: '0P0001.F', currency: 'EUR',
  value: 3165, invested: 3000, contributed: 3000, gain: 165, gain_pct: 0.055, annualized_return: 0.05,
  price_ok: true, closed: false, last_valuation_date: null, first_date: '2020-03-01',
  movements: [{ id: 7, date: '2020-03-01', type: 'BUY', units: 10, price: 300, fx_rate: null, amount_eur: 3000 }],
  valuations: [],
  series: { dates: ['2026-10-01', '2026-10-02'], value: [3100, 3165], invested: [3000, 3000] },
  pe: 14.2,
  from_52w_high: -0.08,
}

const manual: Detail = {
  ...yahoo, id: 1, name: 'Cartera Mixta', source: 'MANUAL', symbol: '', pe: null, from_52w_high: null,
  movements: [{ id: 8, date: '2020-01-10', type: 'BUY', units: null, price: null, fx_rate: null, amount_eur: 8000 }],
  valuations: [{ id: 3, date: '2026-10-30', value_eur: 9498 }],
}

const EXTRA = { open: null, high: null, low: null, volume: null, bb_upper: null, bb_mid: null, bb_lower: null, rsi: null, macd: null, macd_signal: null, macd_hist: null }
const history: History = {
  symbol: '0P0001.F', name: 'Fondo', currency: 'EUR', range: '1a',
  benchmark: { symbol: '^IBEX', name: 'IBEX 35' }, benchmarks: [{ symbol: '^IBEX', name: 'IBEX 35' }],
  points: [
    { date: '2026-10-01', close: 10, ma50: 9, ma200: 8, rel: 100, bench_rel: 100, ...EXTRA },
    { date: '2026-10-02', close: 11, ma50: 9.5, ma200: 8.5, rel: 110, bench_rel: 101, ...EXTRA },
  ],
  summary: { return: 0.1, bench_return: 0.01, excess: 0.09 },
}

let calls: { url: string; init?: RequestInit }[]

function mockFetch(detail: Detail, patchStatus = 200) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      calls.push({ url: u, init })
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      if (init?.method === 'PATCH') {
        return patchStatus === 400
          ? new Response(JSON.stringify({ error: 'La venta deja participaciones negativas.' }), { status: 400 })
          : new Response('{}', { status: 200 })
      }
      if (u.startsWith('/api/history/')) return new Response(JSON.stringify(history), { status: 200 })
      return new Response(JSON.stringify(detail), { status: 200 })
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
  mockFetch(yahoo)
})

describe('Resumen de una posición', () => {
  it('yahoo_position_shows_indicators_and_ma_toggles', async () => {
    render(<PositionDetail id={2} onChanged={() => {}} />)
    expect(await screen.findByText('PER')).toBeInTheDocument()
    expect(screen.getByText('Caída desde máximos')).toBeInTheDocument()
    expect(await screen.findByRole('checkbox', { name: 'MM50' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'MM200' })).toBeChecked()
  })

  it('yahoo_position_has_ver_ficha_link', async () => {
    mockFetch({ ...yahoo, name: 'Iberdrola', symbol: 'IBE.MC' })
    const open = vi.fn()
    render(<PositionDetail id={2} onChanged={() => {}} onOpenCompany={open} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Ver ficha' }))
    expect(open).toHaveBeenCalledWith('IBE.MC', expect.anything())
  })

  it('ver ficha passes its button', async () => {
    mockFetch({ ...yahoo, name: 'Iberdrola', symbol: 'IBE.MC' })
    const open = vi.fn()
    render(<PositionDetail id={2} onChanged={() => {}} onOpenCompany={open} />)
    const btn = await screen.findByRole('button', { name: 'Ver ficha' })
    await userEvent.click(btn)
    expect(open.mock.calls[0][1]).toBe(btn)
  })

  it('manual_position_has_no_ver_ficha', async () => {
    mockFetch(manual)
    render(<PositionDetail id={1} onChanged={() => {}} onOpenCompany={() => {}} />)
    expect(await screen.findByText('Valor hoy')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ver ficha' })).not.toBeInTheDocument()
  })

  it('manual_position_hides_indicators', async () => {
    mockFetch(manual)
    render(<PositionDetail id={1} onChanged={() => {}} />)
    expect(await screen.findByText('Valor hoy')).toBeInTheDocument()
    expect(screen.queryByText('PER')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'MM50' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'MM200' })).not.toBeInTheDocument()
  })

  it('unchecking_media_200_hides_it', async () => {
    render(<PositionDetail id={2} onChanged={() => {}} />)
    const box = await screen.findByRole('checkbox', { name: 'MM200' })
    const legend = box.closest('.chart-area') as HTMLElement
    expect(within(legend).getAllByText('Media 200').length).toBeGreaterThan(0)
    await userEvent.click(box)
    expect(box).not.toBeChecked()
    expect(within(legend).queryAllByText('Media 200').filter((e) => e.closest('.legend'))).toHaveLength(0)
  })

  it('movement_price_and_units_use_es_format', async () => {
    mockFetch({ ...yahoo, movements: [{ id: 7, date: '2020-03-01', type: 'BUY', units: 10.5, price: 1234.5, fx_rate: null, amount_eur: 12962.25 }] })
    render(<PositionDetail id={2} onChanged={() => {}} />)
    const expected = `10,5 × ${fmtPrice(1234.5, 'EUR')}`
    expect(await screen.findByText((_, el) => el?.tagName === 'SPAN' && (el.textContent ?? '').includes(expected))).toBeInTheDocument()
  })

  it('chart_inside_detail_has_no_nested_panel', async () => {
    const { container } = render(<PositionDetail id={2} onChanged={() => {}} />)
    await screen.findByRole('checkbox', { name: 'MM50' })
    const detail = container.querySelector('.pf-detail') as HTMLElement
    expect(detail.querySelectorAll('.panel')).toHaveLength(0)
    expect(detail.querySelector('#chart-title')).toBeNull()
  })

  it('annualized_null_shows_dash', async () => {
    mockFetch({ ...manual, annualized_return: null })
    render(<PositionDetail id={1} onChanged={() => {}} />)
    const dt = await screen.findByText('Rentabilidad anual')
    expect(dt.parentElement).toHaveTextContent('—')
  })

  it('delete_position_asks_and_calls_onChanged', async () => {
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    const onChanged = vi.fn()
    render(<PositionDetail id={2} onChanged={onChanged} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Borrar posición' }))
    expect(confirm).toHaveBeenCalled()
    expect(calls.some((c) => c.init?.method === 'DELETE' && c.url === '/api/portfolio/positions/2/')).toBe(true)
    expect(onChanged).toHaveBeenCalled()
  })

  it('rejected_edit_shows_backend_message', async () => {
    mockFetch(yahoo, 400)
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('La venta deja participaciones negativas.')).toBeInTheDocument()
  })

  it('edit movement can change its type', async () => {
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    const type = screen.getByRole('combobox', { name: 'Tipo' })
    expect(type).toHaveValue('BUY')
    expect(within(type).getByRole('option', { name: 'Compra' })).toBeInTheDocument()
    await userEvent.selectOptions(type, 'SELL')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    const patch = calls.find((c) => c.init?.method === 'PATCH' && c.url === '/api/portfolio/movements/7/')
    expect(JSON.parse(String(patch?.init?.body))).toMatchObject({ type: 'SELL' })
  })

  it('manual edit movement offers contribution and refund', async () => {
    mockFetch(manual)
    render(<PositionDetail id={1} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    const type = screen.getByRole('combobox', { name: 'Tipo' })
    expect(within(type).getByRole('option', { name: 'Aportación' })).toBeInTheDocument()
    expect(within(type).getByRole('option', { name: 'Reembolso' })).toBeInTheDocument()
  })

  it('row_buttons_have_distinct_accessible_names', async () => {
    mockFetch(manual)
    render(<PositionDetail id={1} onChanged={() => {}} />)
    expect(await screen.findByRole('button', { name: 'Editar movimiento del 10/01/2020' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Borrar movimiento del 10/01/2020' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar valor del 30/10/2026' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Borrar valor del 30/10/2026' })).toBeInTheDocument()
  })

  it('manual_position_shows_its_classification', async () => {
    mockFetch(manual)
    render(<PositionDetail id={1} onChanged={() => {}} />)
    expect(await screen.findByRole('heading', { name: 'Clasificación' })).toBeInTheDocument()
    expect(screen.getByTestId('classification-editor')).toHaveTextContent('position:1')
  })

  it('saving_the_classification_tells_the_portfolio_to_reload', async () => {
    mockFetch(manual)
    const onChanged = vi.fn()
    render(<PositionDetail id={1} onChanged={onChanged} />)
    await userEvent.click(await screen.findByRole('button', { name: 'guardar clasificación' }))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('yahoo_position_has_no_classification_block', async () => {
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await screen.findByText('PER')
    expect(screen.queryByRole('heading', { name: 'Clasificación' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('classification-editor')).not.toBeInTheDocument()
  })
})

describe('Dividendos de una posición', () => {
  const withDividends = (dividends: Detail['dividends'], extra: Partial<Detail> = {}): Detail => ({
    ...yahoo,
    dividends,
    dividends_total: dividends?.reduce((s, d) => s + d.amount_eur, 0) ?? 0,
    ...extra,
  })
  const two = [
    { id: 11, date: '2026-03-15', amount_eur: 25 },
    { id: 12, date: '2026-09-20', amount_eur: 15 },
  ]

  it('cifra Dividendos cobrados solo si hay', async () => {
    mockFetch(withDividends(two))
    const { unmount } = render(<PositionDetail id={2} onChanged={() => {}} />)
    expect(await screen.findByText('Dividendos cobrados')).toBeInTheDocument()
    unmount()
    mockFetch(withDividends([], { dividends_total: 0 }))
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await screen.findByText('PER')
    expect(screen.queryByText('Dividendos cobrados')).not.toBeInTheDocument()
  })

  it('lista de dividendos con editar y borrar', async () => {
    mockFetch(withDividends(two))
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    render(<PositionDetail id={2} onChanged={() => {}} />)
    expect(await screen.findByRole('heading', { name: 'Dividendos' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar dividendo del 15/03/2026' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Borrar dividendo del 20/09/2026' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Editar dividendo del 15/03/2026' }))
    expect(screen.getByRole('form', { name: 'Editar dividendo' })).toBeInTheDocument()
    const amount = screen.getByLabelText('Importe cobrado (€)')
    await userEvent.clear(amount)
    await userEvent.type(amount, '30')
    const before = calls.filter((c) => c.url === '/api/portfolio/positions/2/').length
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    const patch = calls.find((c) => c.init?.method === 'PATCH' && c.url === '/api/portfolio/dividends/11/')
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ date: '2026-03-15', amount_eur: 30 })
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/portfolio/positions/2/').length).toBe(before + 1))

    await userEvent.click(await screen.findByRole('button', { name: 'Borrar dividendo del 20/09/2026' }))
    expect(confirm).toHaveBeenCalled()
    expect(calls.some((c) => c.init?.method === 'DELETE' && c.url === '/api/portfolio/dividends/12/')).toBe(true)
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/portfolio/positions/2/').length).toBe(before + 2))
  })

  it('sin dividendos no hay lista', async () => {
    mockFetch(withDividends([], { dividends_total: 0 }))
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await screen.findByText('PER')
    expect(screen.queryByRole('heading', { name: 'Dividendos' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /dividendo del/ })).not.toBeInTheDocument()
  })
})

describe('Importe real de los movimientos', () => {
  const withMovement = (extra: { amount_real?: boolean }): Detail => ({
    ...yahoo,
    movements: [{ id: 7, date: '2020-03-01', type: 'BUY', units: 10, price: 300, fx_rate: null, amount_eur: 3000, ...extra }],
  })
  const patchBody = () => {
    const patch = calls.find((c) => c.init?.method === 'PATCH' && c.url === '/api/portfolio/movements/7/')
    return JSON.parse(String(patch?.init?.body))
  }

  it('importe calculado lleva la marca', async () => {
    mockFetch(withMovement({ amount_real: false }))
    const { unmount } = render(<PositionDetail id={2} onChanged={() => {}} />)
    expect(await screen.findByText('(calculado)')).toBeInTheDocument()
    unmount()
    mockFetch(withMovement({ amount_real: true }))
    const second = render(<PositionDetail id={2} onChanged={() => {}} />)
    await screen.findByRole('button', { name: /^Editar movimiento/ })
    expect(screen.queryByText('(calculado)')).not.toBeInTheDocument()
    second.unmount()
    mockFetch(withMovement({}))
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await screen.findByRole('button', { name: /^Editar movimiento/ })
    expect(screen.queryByText('(calculado)')).not.toBeInTheDocument()
  })

  it('editar: el campo sale con el importe real y vacío si es calculado', async () => {
    mockFetch(withMovement({ amount_real: true }))
    const { unmount } = render(<PositionDetail id={2} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    const field = screen.getByLabelText('Importe real (€)')
    expect(field).toHaveValue(3000)
    expect(field).not.toBeRequired()
    unmount()
    mockFetch(withMovement({ amount_real: false }))
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    expect(screen.getByLabelText('Importe real (€)')).toHaveValue(null)
  })

  it('editar: vaciar el importe real manda null', async () => {
    mockFetch(withMovement({ amount_real: true }))
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    await userEvent.clear(screen.getByLabelText('Importe real (€)'))
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(patchBody()).toMatchObject({ amount_eur: null })
  })

  it('editar: con importe real nuevo manda el número', async () => {
    mockFetch(withMovement({ amount_real: false }))
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    await userEvent.type(screen.getByLabelText('Importe real (€)'), '1676.4')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(patchBody()).toMatchObject({ amount_eur: 1676.4 })
  })

  it('editar: sin tocar el importe de un calculado no manda la clave', async () => {
    mockFetch(withMovement({ amount_real: false }))
    render(<PositionDetail id={2} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect('amount_eur' in patchBody()).toBe(false)
  })

  it('posición a mano: sin marca y con su campo Importe (€) de siempre', async () => {
    mockFetch({ ...manual, movements: [{ ...manual.movements[0], amount_real: false }] })
    render(<PositionDetail id={1} onChanged={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /^Editar movimiento/ }))
    expect(screen.queryByText('(calculado)')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Importe (€)')).toHaveValue(8000)
    expect(screen.queryByLabelText('Importe real (€)')).not.toBeInTheDocument()
  })
})
