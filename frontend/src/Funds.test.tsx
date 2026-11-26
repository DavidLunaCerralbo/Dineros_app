import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fund } from './fundsApi'
import Funds from './Funds'

// Intl pone espacios duros; el DOM de las pruebas los normaliza a espacios normales
const sp = (s: string | null) => (s ?? '').replace(/ /g, ' ')

const vanguard: Fund = {
  id: 1, symbol: '0P00000W6H.F', isin: 'IE0007471471', name: 'Vanguard U.S. Govt Bd Idx € H Acc',
  group: 'Renta fija', currency: 'EUR', ter: 0.12, ter_source: 'manual',
  return_1y: 0.031, return_3y: -0.004, return_5y: null, volatility_3y: 0.052, max_drawdown_5y: -0.18,
  first_date: '2018-01-02',
}
const cobas: Fund = {
  id: 2, symbol: '0P00019W2S.F', isin: '', name: 'Cobas Renta FI',
  group: 'Renta fija', currency: 'EUR', ter: null, ter_source: null,
  return_1y: 0.05, return_3y: 0.02, return_5y: 0.03, volatility_3y: 0.04, max_drawdown_5y: -0.1,
  first_date: '2015-01-02',
}
const indexado: Fund = {
  id: 3, symbol: 'IWDA.AS', isin: '', name: 'iShares World',
  group: 'Renta variable', currency: 'EUR', ter: null, ter_source: null,
  return_1y: null, return_3y: null, return_5y: null, volatility_3y: null, max_drawdown_5y: null,
  first_date: null,
}

type Call = { method: string; url: string; body: unknown }
let calls: Call[]

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status })
}

// handlers por «MÉTODO ruta»; el resto de rutas devuelve 500
function mockApi(handlers: Record<string, (body: unknown) => Response>) {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      const path = String(url).split('?')[0]
      calls.push({ method, url: String(url), body })
      const h = handlers[`${method} ${path}`]
      return h ? h(body) : json({ error: 'sin simular' }, 500)
    }),
  )
}

const callsTo = (method: string, url: string) => calls.filter((c) => c.method === method && c.url.split('?')[0] === url)

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Funds', () => {
  it('lists_funds_with_metrics', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard, cobas]) })
    render(<Funds />)
    const row = (await screen.findByText(vanguard.name, { selector: 'button.sym' })).closest('tr')!
    expect(screen.getByText('Cobas Renta FI', { selector: 'button.sym' })).toBeInTheDocument()
    expect(within(row).getByText('Renta fija')).toBeInTheDocument()
    expect(within(row).getByText(sp('+3,1 %'))).toBeInTheDocument()
  })

  it('null_metrics_render_dash', async () => {
    mockApi({ 'GET /api/funds/': () => json([indexado]) })
    render(<Funds />)
    const row = (await screen.findByText('iShares World', { selector: 'button.sym' })).closest('tr')!
    // TER, 1A, 3A, 5A, volatilidad y caída
    expect(within(row).getAllByText('—')).toHaveLength(6)
    expect(row.textContent).not.toMatch(/\b0\b/)
  })

  it('ter_yahoo_marked', async () => {
    mockApi({
      'GET /api/funds/': () => json([{ ...vanguard, ter: 0.15, ter_source: 'yahoo' }, { ...cobas, ter: 0.15, ter_source: 'manual' }]),
    })
    render(<Funds />)
    const yahoo = (await screen.findByText(vanguard.name, { selector: 'button.sym' })).closest('tr')!
    const manual = screen.getByText('Cobas Renta FI', { selector: 'button.sym' }).closest('tr')!
    expect(within(yahoo).getByText(sp('0,15 %'))).toBeInTheDocument()
    expect(within(yahoo).getByText('(Yahoo)')).toBeInTheDocument()
    expect(within(manual).getByText(sp('0,15 %'))).toBeInTheDocument()
    expect(within(manual).queryByText('(Yahoo)')).not.toBeInTheDocument()
  })

  it('add_single_candidate_creates_directly', async () => {
    mockApi({
      'GET /api/funds/': () => json([vanguard]),
      'GET /api/funds/search/': () =>
        json({ candidates: [{ symbol: 'QDVE.DE', name: 'iShares S&P 500 IT', exchange: 'XETRA', currency: 'EUR', quote_type: 'ETF' }] }),
      'POST /api/funds/': () => json({ ...indexado, id: 9, symbol: 'QDVE.DE', name: 'iShares S&P 500 IT' }, 201),
    })
    render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    await userEvent.type(screen.getByLabelText('ISIN o ticker'), 'qdve.de')
    await userEvent.type(screen.getByLabelText('Grupo'), 'Renta variable')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar y añadir' }))
    expect(await screen.findByText('iShares S&P 500 IT')).toBeInTheDocument()
    expect(callsTo('POST', '/api/funds/')[0].body).toEqual({ symbol: 'QDVE.DE', group: 'Renta variable' })
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('add_multiple_candidates_preselects_eur', async () => {
    mockApi({
      'GET /api/funds/': () => json([]),
      'GET /api/funds/search/': () =>
        json({
          candidates: [
            { symbol: 'VGOV.L', name: 'Vanguard UK Gilt', exchange: 'LSE', currency: 'GBP', quote_type: 'ETF' },
            { symbol: 'VGVE.DE', name: 'Vanguard UK Gilt', exchange: 'XETRA', currency: 'EUR', quote_type: 'ETF' },
          ],
        }),
      'POST /api/funds/': () => json({ ...indexado, id: 9, symbol: 'VGVE.DE', name: 'Vanguard UK Gilt' }, 201),
    })
    render(<Funds />)
    await userEvent.type(await screen.findByLabelText('ISIN o ticker'), 'ie00b1ydpx28')
    await userEvent.type(screen.getByLabelText('Grupo'), 'Renta fija')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar y añadir' }))
    const radios = await screen.findAllByRole('radio')
    expect(radios).toHaveLength(2)
    expect(radios[0]).not.toBeChecked()
    expect(radios[1]).toBeChecked()
    expect(screen.getByLabelText(sp('Vanguard UK Gilt · XETRA · EUR'))).toBe(radios[1])
    await userEvent.click(screen.getByRole('button', { name: 'Añadir' }))
    await screen.findByRole('button', { name: 'Vanguard UK Gilt' })
    expect(callsTo('POST', '/api/funds/')[0].body).toEqual({ symbol: 'VGVE.DE', isin: 'IE00B1YDPX28', group: 'Renta fija' })
  })

  it('add_unknown_shows_error', async () => {
    mockApi({
      'GET /api/funds/': () => json([]),
      'GET /api/funds/search/': () => json({ error: 'Yahoo no encuentra ningún fondo con «XXX».' }, 404),
    })
    render(<Funds />)
    await userEvent.type(await screen.findByLabelText('ISIN o ticker'), 'XXX')
    await userEvent.type(screen.getByLabelText('Grupo'), 'Renta fija')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar y añadir' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Yahoo no encuentra ningún fondo con «XXX».')
  })

  it('ter_accepts_comma', async () => {
    mockApi({
      'GET /api/funds/': () => json([]),
      'GET /api/funds/search/': () =>
        json({ candidates: [{ symbol: 'QDVE.DE', name: 'iShares', exchange: 'XETRA', currency: 'EUR', quote_type: 'ETF' }] }),
      'POST /api/funds/': () => json({ ...indexado, id: 9, symbol: 'QDVE.DE', name: 'iShares' }, 201),
    })
    render(<Funds />)
    await userEvent.type(await screen.findByLabelText('ISIN o ticker'), 'QDVE.DE')
    await userEvent.type(screen.getByLabelText('Grupo'), 'Renta variable')
    await userEvent.type(screen.getByLabelText('TER (%)'), '0,15')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar y añadir' }))
    await screen.findByText('iShares')
    expect(callsTo('POST', '/api/funds/')[0].body).toEqual({ symbol: 'QDVE.DE', group: 'Renta variable', ter: 0.15 })
  })

  it('edit_clears_ter_sends_null', async () => {
    mockApi({
      'GET /api/funds/': () => json([vanguard]),
      'PATCH /api/funds/1/': () => json({ ...vanguard, ter: null, ter_source: null }),
    })
    render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    await userEvent.click(screen.getByRole('button', { name: `Editar ${vanguard.name}` }))
    const ter = screen.getByLabelText(`TER de ${vanguard.name}`)
    expect(ter).toHaveValue('0,12')
    await userEvent.clear(ter)
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await vi.waitFor(() => expect(callsTo('PATCH', '/api/funds/1/')).toHaveLength(1))
    expect(callsTo('PATCH', '/api/funds/1/')[0].body).toEqual({ group: 'Renta fija', ter: null })
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument())
  })

  it('edit_group_only_keeps_yahoo_ter_out_of_patch', async () => {
    mockApi({
      'GET /api/funds/': () => json([{ ...vanguard, ter: 0.15, ter_source: 'yahoo' }]),
      'PATCH /api/funds/1/': () => json({ ...vanguard, group: 'Bonos', ter: 0.15, ter_source: 'yahoo' }),
    })
    render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    await userEvent.click(screen.getByRole('button', { name: `Editar ${vanguard.name}` }))
    expect(screen.getByLabelText(`TER de ${vanguard.name}`)).toHaveValue('')
    const group = screen.getByLabelText(`Grupo de ${vanguard.name}`)
    await userEvent.clear(group)
    await userEvent.type(group, 'Bonos')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await vi.waitFor(() => expect(callsTo('PATCH', '/api/funds/1/')).toHaveLength(1))
    expect(callsTo('PATCH', '/api/funds/1/')[0].body).toEqual({ group: 'Bonos' })
  })

  it('compare_checkboxes_capped_at_six', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ ...cobas, id: i + 1, symbol: `S${i}`, name: `Fondo ${i + 1}` }))
    mockApi({ 'GET /api/funds/': () => json(many) })
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
    render(<Funds />)
    for (let i = 1; i <= 6; i++) {
      await userEvent.click(await screen.findByRole('checkbox', { name: `Comparar Fondo ${i}` }))
    }
    expect(screen.getByRole('checkbox', { name: 'Comparar Fondo 7' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Comparar Fondo 1' })).toBeEnabled()
    expect(screen.getByText('Puedes comparar hasta 6 fondos.')).toBeInTheDocument()
  })

  it('returns_and_drawdown_have_up_down_class', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard]) })
    render(<Funds />)
    const row = (await screen.findByText(vanguard.name, { selector: 'button.sym' })).closest('tr')!
    // Columnas: Comparar, Nombre, Grupo, Moneda, TER, Rent. 1A, 3A, 5A, Volatilidad, Peor caída, Acciones
    const cell = (i: number) => row.children[i]
    expect(cell(5)).toHaveClass('num', 'up')
    expect(cell(6)).toHaveClass('num', 'down')
    expect(cell(9)).toHaveClass('num', 'down')
    expect(cell(7)).not.toHaveClass('up')
    expect(cell(7)).not.toHaveClass('down')
  })

  it('remove_asks_confirmation', async () => {
    mockApi({
      'GET /api/funds/': () => json([vanguard, cobas]),
      'DELETE /api/funds/1/': () => new Response(null, { status: 204 }),
    })
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    await userEvent.click(screen.getByRole('button', { name: `Quitar ${vanguard.name}` }))
    expect(confirm).toHaveBeenCalledWith(`¿Quitar ${vanguard.name} de la lista?`)
    expect(callsTo('DELETE', '/api/funds/1/')).toHaveLength(0)
    expect(screen.getByText(vanguard.name, { selector: 'button.sym' })).toBeInTheDocument()

    confirm.mockReturnValue(true)
    await userEvent.click(screen.getByRole('button', { name: `Quitar ${vanguard.name}` }))
    await vi.waitFor(() => expect(screen.queryByText(vanguard.name, { selector: 'button.sym' })).not.toBeInTheDocument())
    expect(callsTo('DELETE', '/api/funds/1/')).toHaveLength(1)
  })

  it('name_opens_company', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard]) })
    const onOpen = vi.fn()
    render(<Funds onOpenCompany={onOpen} />)
    await userEvent.click(await screen.findByRole('button', { name: vanguard.name }))
    expect(onOpen).toHaveBeenCalledWith('0P00000W6H.F', expect.anything())
  })

  it('etf name passes its button', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard]) })
    const onOpen = vi.fn()
    render(<Funds onOpenCompany={onOpen} />)
    const btn = await screen.findByRole('button', { name: vanguard.name })
    await userEvent.click(btn)
    expect(onOpen.mock.calls[0][1]).toBe(btn)
  })

  it('compare_checkbox_toggles_selection', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard]) })
    render(<Funds />)
    const box = await screen.findByRole('checkbox', { name: `Comparar ${vanguard.name}` })
    expect(box).not.toBeChecked()
    await userEvent.click(box)
    expect(box).toBeChecked()
    await userEvent.click(box)
    expect(box).not.toBeChecked()
  })

  it('compare_button_sends_marked_funds_to_onCompare', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard, cobas]) })
    const onCompare = vi.fn()
    render(<Funds onCompare={onCompare} />)
    const btn = await screen.findByRole('button', { name: 'Comparar' })
    expect(btn).toBeDisabled()
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Comparar Cobas Renta FI' }))
    await userEvent.click(screen.getByRole('checkbox', { name: `Comparar ${vanguard.name}` }))
    await userEvent.click(screen.getByRole('button', { name: 'Comparar (2)' }))
    expect(onCompare).toHaveBeenCalledWith(['s:0P00019W2S.F', 's:0P00000W6H.F'])
  })

  it('no_comparison_chart_below_the_table', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard, cobas]) })
    render(<Funds onCompare={vi.fn()} />)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Comparar Cobas Renta FI' }))
    await userEvent.click(screen.getByRole('checkbox', { name: `Comparar ${vanguard.name}` }))
    expect(callsTo('GET', '/api/funds/compare/')).toHaveLength(0)
    expect(screen.queryByRole('group', { name: /Periodo/ })).toBeNull()
    expect(document.querySelector('.compare-totals')).toBeNull()
  })

  it('empty_list_message', async () => {
    mockApi({ 'GET /api/funds/': () => json([]) })
    render(<Funds />)
    expect(await screen.findByText('Aún no hay fondos. Añade uno por su ISIN o ticker.')).toBeInTheDocument()
  })
})

describe('Funds: cifras y orden', () => {
  const figure = (label: string) => screen.getByText(label).closest('.day-figure') as HTMLElement

  it('day_figures_best_ter_volatility', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard, cobas]) })
    render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    expect(sp(figure('Mejor a 1 año').textContent)).toContain('Cobas Renta FI')
    expect(sp(figure('Mejor a 1 año').textContent)).toContain('+5,0 %')
    expect(figure('Mejor a 1 año').querySelector('dd')).toHaveClass('up')
    // El nombre del fondo va en Plex Sans (con title); solo la cifra en Plex Mono
    const who = figure('Mejor a 1 año').querySelector('.fig-who')
    expect(who).toHaveTextContent('Cobas Renta FI')
    expect(who).toHaveAttribute('title', 'Cobas Renta FI')
    expect(who).not.toHaveClass('mono')
    expect(figure('Mejor a 1 año').querySelector('.mono')).toHaveTextContent(/^\+5,0 %$/)
    // Cobas no tiene TER: no cuenta para «Menor TER»
    expect(sp(figure('Menor TER').textContent)).toContain(vanguard.name)
    expect(sp(figure('Menor TER').textContent)).toContain('0,12 %')
    expect(sp(figure('Menor volatilidad a 3 años').textContent)).toContain('Cobas Renta FI')
    expect(sp(figure('Menor volatilidad a 3 años').textContent)).toContain('4,0 %')
  })

  it('day_figures_missing_show_dash', async () => {
    mockApi({ 'GET /api/funds/': () => json([indexado]) })
    render(<Funds />)
    await screen.findByText('iShares World', { selector: 'button.sym' })
    for (const l of ['Mejor a 1 año', 'Menor TER', 'Menor volatilidad a 3 años']) {
      expect(figure(l).querySelector('dd')).toHaveTextContent('—')
    }
  })

  it('table_comes_before_add_form', async () => {
    mockApi({ 'GET /api/funds/': () => json([vanguard]) })
    const { container } = render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    const table = container.querySelector('table')!
    const form = screen.getByRole('form', { name: 'Añadir fondo' })
    expect(table.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('Funds: titular y accesibilidad', () => {
  const lines = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('.headline-line')).map((l) => sp(l.textContent ?? '').replace(/\s+/g, ' ').trim())

  it('funds_headline_best', async () => {
    mockApi({ 'GET /api/funds/': () => json([{ ...vanguard, return_1y: 0.031 }, { ...cobas, return_1y: 0.115 }]) })
    const { container } = render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    expect(lines(container)).toEqual(['Dos fondos en tu lista;', 'el mejor a un año, Cobas Renta FI, +11,5 %.'])
  })

  it('funds_headline_long_name', async () => {
    mockApi({ 'GET /api/funds/': () => json([{ ...vanguard, return_1y: 0.2 }, { ...cobas, return_1y: 0.1 }]) })
    const { container } = render(<Funds />)
    await screen.findByText('Cobas Renta FI', { selector: 'button.sym' })
    expect(lines(container)[1]).toBe('el mejor a un año, Vanguard U.S. Govt Bd Idx € H Acc, +20,0 %.')
  })

  it('funds_headline_one', async () => {
    mockApi({ 'GET /api/funds/': () => json([cobas]) })
    const { container } = render(<Funds />)
    await screen.findByText('Cobas Renta FI', { selector: 'button.sym' })
    expect(lines(container)[0]).toBe('Un fondo en tu lista;')
  })

  it('funds_headline_no_return', async () => {
    mockApi({ 'GET /api/funds/': () => json([indexado]) })
    const { container } = render(<Funds />)
    await screen.findByText('iShares World', { selector: 'button.sym' })
    expect(lines(container)).toEqual(['Un fondo en tu lista;', 'aún sin rentabilidad a un año.'])
  })

  it('funds_headline_empty', async () => {
    mockApi({ 'GET /api/funds/': () => json([]) })
    const { container } = render(<Funds />)
    await screen.findByText('Aún no hay fondos. Añade uno por su ISIN o ticker.')
    expect(lines(container)).toEqual(['Aún no has añadido fondos.', 'Busca uno por ISIN o ticker.'])
  })

  it('form_error_linked_to_field', async () => {
    mockApi({ 'GET /api/funds/': () => json([]) })
    render(<Funds />)
    await userEvent.type(await screen.findByLabelText('ISIN o ticker'), 'QDVE.DE')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar y añadir' }))
    const alert = await screen.findByRole('alert')
    const group = screen.getByLabelText('Grupo')
    expect(group).toHaveAttribute('aria-invalid', 'true')
    expect(alert.id).not.toBe('')
    expect(group.getAttribute('aria-describedby')).toBe(alert.id)
    expect(screen.getByLabelText('ISIN o ticker')).not.toHaveAttribute('aria-invalid', 'true')
  })
})

describe('Funds: menores visibles', () => {
  it('desc sort puts dash rows last', async () => {
    mockApi({ 'GET /api/funds/': () => json([cobas, vanguard]) })
    render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('th.name')?.textContent)
    await userEvent.click(screen.getByRole('button', { name: /^TER/ }))
    expect(names()).toEqual([vanguard.name, 'Cobas Renta FI'])
    await userEvent.click(screen.getByRole('button', { name: /^TER/ }))
    expect(names()).toEqual([vanguard.name, 'Cobas Renta FI'])
  })

  it('edit shows Yahoo TER as placeholder', async () => {
    mockApi({ 'GET /api/funds/': () => json([{ ...vanguard, ter: 0.22, ter_source: 'yahoo' }]) })
    render(<Funds />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    await userEvent.click(screen.getByRole('button', { name: `Editar ${vanguard.name}` }))
    const ter = screen.getByLabelText(`TER de ${vanguard.name}`)
    expect(ter).toHaveValue('')
    expect(ter).toHaveAttribute('placeholder', '0,22 (Yahoo)')
  })

  it('add error after choosing a candidate is not on the disabled query', async () => {
    mockApi({
      'GET /api/funds/': () => json([]),
      'GET /api/funds/search/': () =>
        json({
          candidates: [
            { symbol: 'VGOV.L', name: 'Vanguard UK Gilt', exchange: 'LSE', currency: 'GBP', quote_type: 'ETF' },
            { symbol: 'VGVE.DE', name: 'Vanguard UK Gilt', exchange: 'XETRA', currency: 'EUR', quote_type: 'ETF' },
          ],
        }),
      'POST /api/funds/': () => json({ error: 'No se pudo añadir.' }, 400),
    })
    render(<Funds />)
    await userEvent.type(await screen.findByLabelText('ISIN o ticker'), 'ie00b1ydpx28')
    await userEvent.type(screen.getByLabelText('Grupo'), 'Renta fija')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar y añadir' }))
    await screen.findAllByRole('radio')
    await userEvent.click(screen.getByRole('button', { name: 'Añadir' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).not.toBe('')
    expect(screen.getByLabelText('ISIN o ticker')).not.toHaveAttribute('aria-invalid')
  })

  it('reloads on reactivation and keeps marks', async () => {
    let list = [vanguard, cobas]
    mockApi({ 'GET /api/funds/': () => json(list) })
    const { rerender } = render(<Funds active />)
    await screen.findByText(vanguard.name, { selector: 'button.sym' })
    await userEvent.click(screen.getByLabelText(`Comparar ${vanguard.name}`))
    await userEvent.click(screen.getByLabelText('Comparar Cobas Renta FI'))
    expect(callsTo('GET', '/api/funds/')).toHaveLength(1)

    list = [vanguard, indexado]
    rerender(<Funds active={false} />)
    rerender(<Funds active />)
    await screen.findByText('iShares World', { selector: 'button.sym' })
    expect(callsTo('GET', '/api/funds/')).toHaveLength(2)
    expect(screen.getByLabelText(`Comparar ${vanguard.name}`)).toBeChecked()

    list = [vanguard, cobas]
    rerender(<Funds active={false} />)
    rerender(<Funds active />)
    await screen.findByText('Cobas Renta FI', { selector: 'button.sym' })
    expect(screen.getByLabelText('Comparar Cobas Renta FI')).not.toBeChecked()
    expect(screen.getByLabelText(`Comparar ${vanguard.name}`)).toBeChecked()
  })
})

describe('carga fallida de Fondos', () => {
  it('funds_headline_load_error_shows_section_name', async () => {
    mockApi({})
    render(<Funds />)
    await screen.findAllByRole('alert')
    const head = document.querySelector('.headline') as HTMLElement
    expect(head).not.toHaveClass('is-loading')
    expect(head.textContent).toContain('Fondos')
    expect(document.querySelectorAll('.headline-line')).toHaveLength(1)
  })
})
