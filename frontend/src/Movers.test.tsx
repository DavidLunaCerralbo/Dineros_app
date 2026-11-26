import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DASH } from './format'
import Movers from './Movers'
import { bigMoves, loadMoversUniverse, type Mover } from './moversApi'

const mv = (symbol: string, times: number | null, c5: number | null, extra: Partial<Mover> = {}): Mover => ({
  symbol, name: `${symbol} Inc`, currency: 'USD', price: 100, as_of: '2026-11-04', change_1d: -0.01, change_5d: c5,
  times_normal: times, from_52w_high: -0.1, spark_3m: [1, 2, 3, 2, 4], ...extra,
})

const scan = (running = false) => ({ running, updated_at: '2026-11-05T08:00:00Z', error: '', count: 3 })

let responses: Record<string, unknown>
const fetchMock = vi.fn()

function stubFetch() {
  fetchMock.mockImplementation(async (url: string) => {
    const body = responses[url]
    if (body === undefined) return { ok: false, status: 500, json: async () => ({}) }
    const value = typeof body === 'function' ? (body as () => unknown)() : body
    return { ok: true, status: 200, json: async () => value }
  })
  vi.stubGlobal('fetch', fetchMock)
}

const SP = '/api/movers/?universe=sp500'
const IBEX = '/api/movers/?universe=ibex35'
const three = [mv('LOW', 1.9, -0.05), mv('SMCI', 4.8, -0.226), mv('MID', 3.2, 0.1)]

function mount(props: Partial<React.ComponentProps<typeof Movers>> = {}) {
  return render(<Movers watchlist={[]} selected={null} onPick={() => {}} {...props} />)
}

const headline = () => document.querySelector('.headline')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const rowsText = () => Array.from(document.querySelectorAll('tbody tr')).map((r) => r.textContent ?? '')

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockReset()
  responses = { [SP]: { universe: 'sp500', scan: scan(), results: three } }
  stubFetch()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Novedades', () => {
  it('orders by times normal by default', async () => {
    mount()
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(3))
    const rows = rowsText()
    expect(rows[0]).toContain('4,8×')
    expect(rows[1]).toContain('3,2×')
    expect(rows[2]).toContain('1,9×')
  })

  it('headline counts big moves and follows direction', async () => {
    responses[SP] = { universe: 'sp500', scan: scan(), results: three }
    mount()
    await waitFor(() => expect(headline()).toContain('Dos acciones se mueven más de 3 veces lo normal'))
    expect(headline()).toContain('en las últimas 5 sesiones.')
    await userEvent.click(screen.getByRole('button', { name: 'Caídas' }))
    expect(headline()).toContain('Una acción cae más de 3 veces lo normal')
    await userEvent.click(screen.getByRole('button', { name: 'Subidas' }))
    expect(headline()).toContain('Una acción sube más de 3 veces lo normal')
  })

  it('headline says none with zero big moves', async () => {
    responses[SP] = { universe: 'sp500', scan: scan(), results: [mv('A', 1.1, 0.01)] }
    mount()
    await waitFor(() => expect(headline()).toContain('Ninguna acción se mueve más de 3 veces lo normal'))
  })

  it('filters down and up', async () => {
    mount()
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(3))
    await userEvent.click(screen.getByRole('button', { name: 'Caídas' }))
    expect(rowsText()).toHaveLength(2)
    expect(rowsText()[0]).toContain('SMCI')
    expect(rowsText()[1]).toContain('LOW')
    await userEvent.click(screen.getByRole('button', { name: 'Subidas' }))
    expect(rowsText()).toHaveLength(1)
    expect(rowsText()[0]).toContain('MID')
  })

  it('marks rows in my list', async () => {
    mount({ watchlist: ['SMCI'] })
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(3))
    const tags = screen.getAllByText('en tu lista')
    expect(tags).toHaveLength(1)
    expect(tags[0].closest('tr')).toHaveTextContent('SMCI')
  })

  it('clicking a row calls onPick', async () => {
    const onPick = vi.fn()
    mount({ onPick })
    const cell = await screen.findByText('SMCI Inc')
    await userEvent.click(cell.closest('tr')!)
    expect(onPick).toHaveBeenCalledWith('SMCI', expect.anything())
  })

  it('pick passes the row symbol button', async () => {
    const onPick = vi.fn()
    mount({ onPick })
    const cell = await screen.findByText('SMCI Inc')
    const row = cell.closest('tr')!
    await userEvent.click(cell)
    expect(onPick.mock.calls[0][0]).toBe('SMCI')
    expect(onPick.mock.calls[0][1]).toBe(within(row).getByRole('button', { name: 'SMCI' }))
  })

  it('null times normal shows dash and goes last', async () => {
    responses[SP] = { universe: 'sp500', scan: scan(), results: [mv('NEW', null, null), mv('SMCI', 4.8, -0.2)] }
    mount()
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(2))
    const last = document.querySelectorAll('tbody tr')[1]
    expect(last).toHaveTextContent('NEW')
    expect(within(last as HTMLElement).getAllByText(DASH).length).toBeGreaterThan(0)
  })

  it('universe switch is remembered', async () => {
    responses[IBEX] = { universe: 'ibex35', scan: scan(), results: [mv('SAN.MC', 5.1, -0.1)] }
    mount()
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(3))
    await userEvent.click(screen.getByRole('button', { name: 'Caídas' }))
    await userEvent.click(screen.getByRole('button', { name: 'IBEX 35' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(IBEX, expect.anything()))
    await waitFor(() => expect(rowsText()[0]).toContain('SAN.MC'))
    expect(localStorage.getItem('novedades')).toBe('{"universe":"ibex35"}')
    expect(screen.getByRole('button', { name: 'Caídas' })).toHaveAttribute('aria-pressed', 'true')
    expect(headline()).toContain('Una acción cae más de 3 veces lo normal')
    expect(loadMoversUniverse()).toBe('ibex35')
  })

  it('no headline claim while scanning without data', async () => {
    responses[SP] = { universe: 'sp500', scan: scan(true), results: [{ ...mv('AAA', null, null), times_normal: undefined as unknown as null }] }
    mount()
    await screen.findByText(/Descargando de Yahoo/)
    expect(headline()).not.toContain('Ninguna acción')
    expect(headline()).not.toContain('más de 3 veces')
  })

  it('polls while scan is running', async () => {
    vi.useFakeTimers()
    let calls = 0
    responses[SP] = () => (++calls === 1 ? { universe: 'sp500', scan: scan(true), results: [] } : { universe: 'sp500', scan: scan(false), results: three })
    mount()
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText(/Descargando de Yahoo los datos de todos los valores del S&P 500/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(document.querySelectorAll('tbody tr')).toHaveLength(3)
    expect(screen.queryByText(/Descargando de Yahoo/)).not.toBeInTheDocument()
  })

  it('shows 25 rows and see all', async () => {
    responses[SP] = { universe: 'sp500', scan: scan(), results: Array.from({ length: 30 }, (_, i) => mv(`S${i}`, 1 + i / 100, 0.01)) }
    mount()
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(25))
    await userEvent.click(screen.getByRole('button', { name: 'Ver todas (30)' }))
    expect(document.querySelectorAll('tbody tr')).toHaveLength(30)
  })

  it('onResults reports results', async () => {
    const onResults = vi.fn()
    mount({ onResults })
    await waitFor(() => expect(onResults).toHaveBeenCalledWith('sp500', three))
  })

  it('shows the three day figures', async () => {
    mount()
    await waitFor(() => expect(document.querySelector('.day-figures')).not.toBeNull())
    const fig = (label: string) => screen.getByText(label).closest('.day-figure') as HTMLElement
    expect(fig('Más fuerte')).toHaveTextContent('SMCI')
    expect(fig('Más fuerte')).toHaveTextContent('4,8×')
    expect(fig('Mayor subida en 5 sesiones')).toHaveTextContent('MID')
    expect(fig('Mayor caída en 5 sesiones')).toHaveTextContent('SMCI')
  })

  it('no day figures without mover data', async () => {
    responses[SP] = { universe: 'sp500', scan: scan(), results: [mv('NEW', null, null)] }
    mount()
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(1))
    expect(document.querySelector('.day-figures')).toBeNull()
  })

  it('puts the company name in the first cell next to the symbol', async () => {
    mount()
    const nm = await screen.findByText('SMCI Inc')
    expect(nm).toHaveClass('nm')
    expect(nm.closest('tr')!.querySelector('th, td')).toContainElement(nm)
    expect(nm.parentElement).toContainElement(within(nm.closest('tr')!).getByRole('button', { name: 'SMCI' }))
  })

  it('shows an error with retry', async () => {
    responses = {}
    mount()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Volver a intentarlo' })).toBeInTheDocument()
  })
})

describe('moversApi', () => {
  it('bigMoves counts by direction', () => {
    expect(bigMoves(three)).toBe(2)
    expect(bigMoves(three, 'down')).toBe(1)
    expect(bigMoves(three, 'up')).toBe(1)
  })
})

describe('Novedades: color de la minigráfica', () => {
  it('sparkline_follows_the_sign_of_the_5_session_change', async () => {
    // Curva de 3 meses que sube, pero la acción cae a 5 sesiones, y al revés
    responses[SP] = {
      universe: 'sp500', scan: scan(),
      results: [
        mv('FALL', 3, -0.12, { spark_3m: [1, 2, 3, 4] }),
        mv('RISE', 2, 0.12, { spark_3m: [4, 3, 2, 1] }),
        mv('FLAT', 1, 0, { spark_3m: [1, 2, 3, 4] }),
      ],
    }
    mount()
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(3))
    const svg = (sym: string) => screen.getByText(sym).closest('tr')!.querySelector('svg')!
    expect(svg('FALL')).toHaveClass('down')
    expect(svg('RISE')).toHaveClass('up')
    expect(svg('FLAT')).not.toHaveClass('up')
    expect(svg('FLAT')).not.toHaveClass('down')
  })
})
