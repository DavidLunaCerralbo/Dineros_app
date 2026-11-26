import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from './api'
import type { PositionRow } from './api'
import { DividendForm, MovementForm, PositionForm, ValuationForm } from './PortfolioForms'
import { searchSymbols, type SymbolHit } from './symbolsApi'

const row = (over: Partial<PositionRow>): PositionRow => ({
  id: 1, name: 'Cartera Mixta', kind: 'FUND', source: 'MANUAL', symbol: '', currency: 'EUR',
  value: 100, invested: 100, contributed: 100, gain: 0, gain_pct: 0, annualized_return: null,
  price_ok: true, closed: false, last_valuation_date: null, first_date: null, ...over,
})

vi.mock('./symbolsApi')

const hit = (symbol: string, name: string): SymbolHit => ({
  symbol, name, exchange: 'Madrid', type: 'EQUITY', in_watchlist: false, in_portfolio: false,
})

beforeEach(() => {
  vi.spyOn(api, 'createPosition').mockResolvedValue(row({}))
  vi.mocked(searchSymbols).mockImplementation(async (q: string) => {
    const t = q.trim().toLowerCase()
    if (t === 'santan' || t === 'san.mc') return [hit('SAN.MC', 'Santander')]
    return []
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Formularios de Mi cartera', () => {
  it('name optional for Yahoo positions', async () => {
    render(<PositionForm onDone={() => {}} onCancel={() => {}} />)
    expect(screen.getByLabelText('Nombre')).toBeRequired()
    await userEvent.selectOptions(screen.getByLabelText('Fuente del valor'), 'YAHOO')
    const name = screen.getByLabelText('Nombre (opcional)')
    expect(name).not.toBeRequired()
    await userEvent.type(screen.getByLabelText('Símbolo de Yahoo'), 'BBVA.MC')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(api.createPosition).toHaveBeenCalledWith(expect.objectContaining({ name: '', symbol: 'BBVA.MC', source: 'YAHOO' }))
  })

  async function openYahoo() {
    render(<PositionForm onDone={() => {}} onCancel={() => {}} />)
    await userEvent.selectOptions(screen.getByLabelText('Fuente del valor'), 'YAHOO')
  }

  it('elegir una opción solo rellena', async () => {
    await openYahoo()
    const field = screen.getByLabelText('Símbolo de Yahoo')
    await userEvent.type(field, 'santan')
    await userEvent.click(await screen.findByRole('option', { name: /Santander/ }))
    expect(field).toHaveValue('SAN.MC')
    expect(api.createPosition).not.toHaveBeenCalled()
  })

  it('elegir rellena el nombre vacío', async () => {
    await openYahoo()
    await userEvent.type(screen.getByLabelText('Símbolo de Yahoo'), 'santan')
    await userEvent.click(await screen.findByRole('option', { name: /Santander/ }))
    expect(screen.getByLabelText('Nombre (opcional)')).toHaveValue('Santander')
  })

  it('elegir no pisa el nombre escrito', async () => {
    await openYahoo()
    await userEvent.type(screen.getByLabelText('Nombre (opcional)'), 'Mi banco')
    await userEvent.type(screen.getByLabelText('Símbolo de Yahoo'), 'santan')
    await userEvent.click(await screen.findByRole('option', { name: /Santander/ }))
    expect(screen.getByLabelText('Nombre (opcional)')).toHaveValue('Mi banco')
  })

  it('Enter con símbolo exacto envía', async () => {
    await openYahoo()
    await userEvent.type(screen.getByLabelText('Símbolo de Yahoo'), 'SAN.MC{Enter}')
    await waitFor(() =>
      expect(api.createPosition).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'SAN.MC', source: 'YAHOO' })),
    )
  })

  it('Enter sin coincidencia no envía', async () => {
    await openYahoo()
    await userEvent.type(screen.getByLabelText('Símbolo de Yahoo'), 'santnder{Enter}')
    expect(await screen.findByText(/No encuentro nada parecido/)).toBeInTheDocument()
    expect(api.createPosition).not.toHaveBeenCalled()
  })

  it('Enter durante un guardado no crea la posición dos veces', async () => {
    vi.mocked(api.createPosition).mockReturnValue(new Promise(() => {}))
    await openYahoo()
    const input = screen.getByLabelText('Símbolo de Yahoo')
    await userEvent.type(input, 'SAN.MC{Enter}')
    await waitFor(() => expect(api.createPosition).toHaveBeenCalledTimes(1))
    await userEvent.type(input, '{Enter}{Enter}')
    expect(api.createPosition).toHaveBeenCalledTimes(1)
  })

  it('default date is the local day', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 5, 0, 30))
    vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-11-04T23:30:00.000Z')
    const positions = [row({})]
    const { unmount: u1 } = render(<MovementForm positions={positions} onDone={() => {}} onCancel={() => {}} />)
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-11-05')
    u1()
    render(<ValuationForm positions={positions} onDone={() => {}} onCancel={() => {}} />)
    expect(screen.getByLabelText('Fecha')).toHaveValue('2026-11-05')
  })

  const yahooRow = () => row({ id: 5, name: 'Apple', kind: 'EQUITY', source: 'YAHOO', symbol: 'AAPL', currency: 'USD' })

  async function fillYahooMovement() {
    const spy = vi.spyOn(api, 'createMovement').mockResolvedValue({} as never)
    render(<MovementForm positions={[yahooRow()]} onDone={() => {}} onCancel={() => {}} />)
    await userEvent.type(screen.getByLabelText('Participaciones'), '10')
    await userEvent.type(screen.getByLabelText('Precio (USD)'), '180.5')
    return spy
  }

  it('movimiento de Yahoo con importe real', async () => {
    const spy = await fillYahooMovement()
    const field = screen.getByLabelText('Importe real (€)')
    expect(field).toHaveAccessibleDescription(
      'Lo que te cargó o abonó el bróker, con comisiones. Vacío: se calcula con el cambio de Yahoo.',
    )
    expect(field).not.toBeRequired()
    await userEvent.type(field, '1676.40')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    expect(spy).toHaveBeenCalledWith(5, {
      date: expect.any(String), type: 'BUY', units: 10, price: 180.5, amount_eur: 1676.4,
    })
  })

  it('movimiento de Yahoo sin importe real', async () => {
    const spy = await fillYahooMovement()
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    const body = spy.mock.calls[0][1]
    expect(body).toEqual({ date: expect.any(String), type: 'BUY', units: 10, price: 180.5 })
    expect('amount_eur' in body).toBe(false)
  })

  it('posición a mano no enseña Importe real', () => {
    render(<MovementForm positions={[row({})]} onDone={() => {}} onCancel={() => {}} />)
    expect(screen.queryByLabelText('Importe real (€)')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Importe (€)')).toBeInTheDocument()
  })

  it('apuntar dividendo', async () => {
    const spy = vi.spyOn(api, 'createDividend').mockResolvedValue({} as never)
    render(<DividendForm positions={[row({}), yahooRow()]} onDone={() => {}} onCancel={() => {}} />)
    expect(screen.getByRole('form', { name: 'Apuntar dividendo' })).toBeInTheDocument()
    const select = screen.getByLabelText('Posición')
    expect(screen.getByRole('option', { name: 'Cartera Mixta' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Apple' })).toBeInTheDocument()
    await userEvent.selectOptions(select, 'Apple')
    const amount = screen.getByLabelText('Importe cobrado (€)')
    expect(amount).toBeRequired()
    expect(amount).toHaveAttribute('min', '0.01')
    await userEvent.type(amount, '41.25')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    expect(spy).toHaveBeenCalledWith(5, { date: expect.any(String), amount_eur: 41.25 })
  })
})
