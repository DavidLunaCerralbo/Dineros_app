import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompareItem, Comparison } from './compareApi'
import Compare from './Compare'
import { staleNote } from './staleNote'

// La gráfica se prueba aparte: aquí solo importa lo que recibe
const chartProps = vi.fn()
vi.mock('./LineChart', () => ({
  default: (props: { series: { id: string }[] }) => {
    chartProps(props)
    return <div data-testid="chart" />
  },
}))

vi.mock('./symbolsApi', () => ({
  searchSymbols: vi.fn(async () => []),
  clearSymbolsCache: vi.fn(),
}))

const DATES = ['2023-11-08', '2024-11-08', '2025-11-07', '2026-11-06', '2026-11-07']
const FIGURES = { total_return: 0.41, annualized: 0.121, volatility: 0.17, max_drawdown: -0.14 }
const base = (over: Partial<CompareItem>): CompareItem => ({
  id: '', kind: 'EQUITY', name: '', currency: 'EUR', values: [100, 110, 120, 130, 141], band: null,
  members_in: null, members_total: null, figures: FIGURES, p25_total: null, p75_total: null, rank: null, ter: null, ...over,
})

const CATALOG: Record<string, CompareItem> = {
  's:IBE.MC': base({
    id: 's:IBE.MC', name: 'Iberdrola',
    sector: { key: 'utilities', name: 'Utilities' },
    industry: { key: 'utilities-regulated-electric', name: 'Utilities - Regulated Electric' },
    rank: { better_than: 6, of: 6, industry: 'Utilities - Regulated Electric' },
  }),
  'industry:utilities-regulated-electric': base({
    id: 'industry:utilities-regulated-electric', kind: 'INDUSTRY', name: 'Utilities - Regulated Electric',
    band: { p25: [100, 104, 108, 112, 118], p75: [100, 116, 126, 138, 150] },
    members_in: 7, members_total: 7, p25_total: 0.18, p75_total: 0.5,
    figures: { total_return: 0.31, annualized: 0.094, volatility: 0.18, max_drawdown: -0.17 },
  }),
  's:^IBEX': base({ id: 's:^IBEX', kind: 'INDEX', name: 'IBEX 35', figures: { total_return: 0.44, annualized: 0.129, volatility: 0.15, max_drawdown: -0.12 } }),
  's:AAPL': base({
    id: 's:AAPL', name: 'Apple', currency: 'USD',
    sector: { key: 'technology', name: 'Technology' },
    industry: { key: 'consumer-electronics', name: 'Consumer Electronics' },
  }),
  's:COBAS': base({ id: 's:COBAS', kind: 'FUND', name: 'Cobas Renta FI', ter: 1.1 }),
}

const GROUPS = {
  sectors: [
    {
      key: 'utilities', name: 'Utilities', count: 7, symbols: ['IBE.MC'],
      industries: [{ key: 'utilities-regulated-electric', name: 'Utilities - Regulated Electric', count: 7, symbols: ['IBE.MC'] }],
    },
  ],
  unclassified: [], pending: false,
}

const MEMBERS = {
  name: 'Utilities - Regulated Electric', start: '2023-11-08',
  members: [
    { symbol: 'NEE', name: 'NextEra Energy', total_return: 0.52, in_group: true },
    { symbol: 'IBE.MC', name: 'Iberdrola', total_return: 0.41, in_group: true },
    { symbol: 'DUK', name: 'Duke Energy', total_return: 0.12, in_group: true },
  ],
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
let urls: string[]
let compareReply: (params: URLSearchParams, n: number) => Response
let groupReply: () => Response
let groupsReply: (params: URLSearchParams) => Response | Promise<Response>

// Un elemento sin ficha en el catálogo: su tipo sale del prefijo del id
const generic = (id: string): CompareItem => {
  const group = id.startsWith('sector:') || id.startsWith('industry:')
  return base({
    id, name: id.split(':')[1], kind: id.startsWith('sector:') ? 'SECTOR' : id.startsWith('industry:') ? 'INDUSTRY' : 'EQUITY',
    band: group ? { p25: [100, 101, 102, 103, 104], p75: [100, 111, 112, 113, 114] } : null,
    members_in: group ? 7 : null, members_total: group ? 7 : null,
  })
}

function comparison(ids: string[], over: Partial<Comparison> = {}): Comparison {
  return {
    range: '3a', universe: 'sp500', start: DATES[0], end: DATES[4], clipped_by: null, dates: DATES, missing: [], unavailable: [],
    items: ids.map((id) => CATALOG[id] ?? generic(id)), ...over,
  }
}

beforeEach(() => {
  localStorage.clear()
  chartProps.mockClear()
  urls = []
  compareReply = (params) => json(comparison((params.get('items') ?? '').split(',')))
  groupReply = () => json(MEMBERS)
  groupsReply = () => json(GROUPS)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(String(url))
      const [path, query = ''] = String(url).split('?')
      const params = new URLSearchParams(query)
      if (path === '/api/compare/') return compareReply(params, urls.filter((u) => u.startsWith('/api/compare/?')).length)
      if (path === '/api/compare/group/') return groupReply()
      if (path === '/api/classification/groups/') return groupsReply(params)
      if (path === '/api/funds/') return json([{ id: 1, symbol: 'COBAS', name: 'Cobas Renta FI', ter: 1.1 }])
      return json({ error: 'sin simular' }, 500)
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
})

const compareCalls = () => urls.filter((u) => u.startsWith('/api/compare/?')).map((u) => new URLSearchParams(u.split('?')[1]))

function setup(props: Partial<Parameters<typeof Compare>[0]> = {}) {
  const onOpenCompany = vi.fn()
  const onTest = vi.fn()
  const user = userEvent.setup({ advanceTimers: (ms) => { if (vi.isFakeTimers()) vi.advanceTimersByTime(ms) } })
  const view = render(<Compare onOpenCompany={onOpenCompany} onTest={onTest} active {...props} />)
  return { user, onOpenCompany, onTest, ...view }
}

const search = () => screen.getByLabelText('Añadir a la comparación')
const pills = () => within(screen.getByRole('list', { name: 'Elementos comparados' }))
const lastSeries = () => chartProps.mock.calls[chartProps.mock.calls.length - 1][0].series as {
  id: string; dash?: string; band?: { low: unknown; high: unknown }; color: string
}[]

async function addSymbol(user: ReturnType<typeof userEvent.setup>, symbol: string) {
  await user.type(search(), `${symbol}{Enter}`)
}
async function addMatch(user: ReturnType<typeof userEvent.setup>, text: string, name: RegExp) {
  await user.clear(search())
  await user.type(search(), text)
  await user.click(await screen.findByRole('button', { name }))
}

async function addThree(user: ReturnType<typeof userEvent.setup>) {
  await addSymbol(user, 'IBE.MC')
  await addMatch(user, 'Utilities', /Añadir Utilities - Regulated Electric/)
  await addMatch(user, 'IBEX', /Añadir IBEX 35/)
  await screen.findByTestId('chart')
  await waitFor(() => expect(lastSeries()).toHaveLength(3))
}

describe('Compare', () => {
  it('sin elementos invita a añadir y no pinta gráfica ni pide nada', async () => {
    setup()
    expect(document.querySelector('.headline')).toHaveTextContent(/Añade acciones, fondos, índices, sectores o industrias/)
    expect(screen.queryByTestId('chart')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(compareCalls()).toHaveLength(0)
  })

  it('añadir una acción, una industria y un índice crea tres píldoras con color, tipo y ×', async () => {
    const { user } = setup()
    await addThree(user)
    const items = pills().getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('Iberdrola')
    expect(items[0]).toHaveTextContent('acción')
    expect(items[1]).toHaveTextContent('Utilities - Regulated Electric')
    expect(items[1]).toHaveTextContent('industria · 7')
    expect(items[2]).toHaveTextContent('IBEX 35')
    expect(items[2]).toHaveTextContent('índice')
    items.forEach((li, k) => {
      expect(li.querySelector<HTMLElement>('.cmp-swatch')!.style.getPropertyValue('--c')).toBe(`var(--series-${k + 1})`)
      expect(within(li).getByRole('button', { name: /^Quitar / })).toBeInTheDocument()
    })
    // la primera acción es española: los grupos salen del IBEX 35
    expect(compareCalls()[0].get('universe')).toBe('ibex35')
    expect(compareCalls()[0].get('items')).toBe('s:IBE.MC')
  })

  it('la gráfica recibe tres series y la de la industria va discontinua y con franja', async () => {
    const { user } = setup()
    await addThree(user)
    const [stock, industry, index] = lastSeries()
    expect(stock.dash).toBeUndefined()
    expect(stock.band).toBeUndefined()
    expect(index.band).toBeUndefined()
    expect(industry.dash).toBeTruthy()
    expect(industry.band).toEqual({ low: CATALOG['industry:utilities-regulated-electric'].band!.p25, high: CATALOG['industry:utilities-regulated-electric'].band!.p75 })
    expect([stock.color, industry.color, index.color]).toEqual(['var(--series-1)', 'var(--series-2)', 'var(--series-3)'])
  })

  it('la casilla Ver dispersión está en la región Evolución y quita las franjas', async () => {
    const { user } = setup()
    await addThree(user)
    const box = within(screen.getByRole('region', { name: 'Evolución' })).getByRole('checkbox', { name: 'Ver dispersión' })
    expect(box).toBeChecked()
    await user.click(box)
    expect(lastSeries().every((s) => s.band === undefined)).toBe(true)
    expect(compareCalls()).toHaveLength(3)
  })

  it('Ver dispersión no está si no hay grupos en la comparación', async () => {
    setup({ initialItems: { items: ['s:IBE.MC', 's:^IBEX'], nonce: 1 } })
    await screen.findByTestId('chart')
    expect(screen.queryByRole('checkbox', { name: 'Ver dispersión' })).toBeNull()
  })

  it('la barra va en orden: buscador, Sectores e industrias, Grupos de: y periodo', async () => {
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    const bar = document.querySelector('.cmp-bar')!
    const search = bar.querySelector('.cmp-search')!
    const picker = screen.getByRole('button', { name: 'Sectores e industrias' })
    const label = within(bar as HTMLElement).getByText('Grupos de:')
    const period = screen.getByRole('group', { name: 'Periodo de la comparación' })
    const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(before(search, picker)).toBe(true)
    expect(before(picker, label)).toBe(true)
    expect(before(label, period)).toBe(true)
    expect(label).toBeVisible()
  })

  it('un color liberado lo reutiliza el siguiente elemento', async () => {
    const { user } = setup()
    await addThree(user)
    await user.click(within(pills().getAllByRole('listitem')[0]).getByRole('button', { name: 'Quitar Iberdrola' }))
    await addMatch(user, 'Cobas', /Añadir Cobas Renta FI/)
    await waitFor(() => expect(lastSeries().map((s) => s.id)).toEqual(['industry:utilities-regulated-electric', 's:^IBEX', 's:COBAS']))
    expect(lastSeries().map((s) => s.color)).toEqual(['var(--series-2)', 'var(--series-3)', 'var(--series-1)'])
  })

  it('la tabla trae sus columnas, «—» donde no aplica y la posición en su industria', async () => {
    const { user } = setup()
    await addThree(user)
    const table = screen.getByRole('table')
    const heads = within(table).getAllByRole('columnheader').map((h) => h.textContent)
    for (const h of ['Rentabilidad', 'Anualizada', 'Volatilidad', 'Peor caída', 'Dispersión (p25 / p75)', 'Posición en su industria']) {
      expect(heads).toContain(h)
    }
    expect(heads).not.toContain('TER')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('mejor que 6 de 6')
    // la acción no tiene dispersión
    expect(within(rows[0]).getAllByText('—')).toHaveLength(1)
    expect(rows[1]).toHaveTextContent('+18,0 % / +50,0 %')
    expect(rows[1]).toHaveTextContent('media de 7')
    expect(within(rows[1]).getAllByText('—')).toHaveLength(1)
    expect(rows[2]).not.toHaveTextContent('mejor que')
  })

  it('el titular de una acción con su industria dice cuánto rindió y a cuántas empresas superó', async () => {
    const { user } = setup()
    await addSymbol(user, 'IBE.MC')
    await addMatch(user, 'Utilities', /Añadir Utilities - Regulated Electric/)
    await screen.findByTestId('chart')
    await waitFor(() =>
      expect(document.querySelector('.headline')).toHaveTextContent(/En 3 años, Iberdrola rindió \+41,0 %, mejor que 6 de las 6 empresas de su industria/),
    )
  })

  it('con 6 elementos el buscador se desactiva y lo dice una sola vez', async () => {
    setup({ initialItems: { items: ['s:A', 's:B', 's:C', 's:D', 's:E', 's:F'], nonce: 1 } })
    await screen.findByTestId('chart')
    expect(screen.getByLabelText('Añadir a la comparación')).toBeDisabled()
    expect(screen.getAllByText('Comparación llena: quita uno para añadir otro.')).toHaveLength(1)
    expect(screen.queryByText('Hasta 6 elementos.')).toBeNull()
    expect(document.querySelector('.cmp > p.sub')).not.toHaveTextContent(/hasta 6 elementos/i)
  })

  it('el titular con dos o más dice lo que más y lo que menos rindió', async () => {
    setup({ initialItems: { items: ['s:IBE.MC', 's:^IBEX'], nonce: 1 } })
    await screen.findByTestId('chart')
    await waitFor(() => {
      const h = document.querySelector('.headline')
      expect(h).toHaveTextContent(/En 3 años, IBEX 35 fue lo que más rindió: \+44,0 %/)
      expect(h).toHaveTextContent(/Iberdrola, lo que menos: \+41,0 %/)
    })
  })

  it('el titular con un solo elemento dice cuánto rindió', async () => {
    setup({ initialItems: { items: ['s:^IBEX'], nonce: 1 } })
    await screen.findByTestId('chart')
    await waitFor(() => expect(document.querySelector('.headline')).toHaveTextContent(/En 3 años, IBEX 35 rindió \+44,0 %/))
  })

  it('con 202 enseña el avance de la carga y vuelve a pedir a los 2 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    compareReply = (params, n) =>
      n === 1 ? json({ loading: { done: 120, total: 503, phase: 'prices' } }, 202) : json(comparison((params.get('items') ?? '').split(',')))
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    expect(await screen.findByText('Cargando precios 120/503…')).toBeInTheDocument()
    expect(compareCalls()).toHaveLength(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1900)
    })
    expect(compareCalls()).toHaveLength(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    await waitFor(() => expect(compareCalls()).toHaveLength(2))
    expect(await screen.findByTestId('chart')).toBeInTheDocument()
    expect(screen.queryByText(/Cargando precios/)).toBeNull()
  })

  it('con 202 en la fase de clasificación dice que lee sectores e industrias', async () => {
    compareReply = () => json({ loading: { done: 0, total: 0, phase: 'classification' } }, 202)
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    expect(await screen.findByText('Leyendo sectores e industrias…')).toBeInTheDocument()
  })

  it('tras un error en la comparación, quitar todos los elementos borra el mensaje', async () => {
    compareReply = () => json({ error: 'Yahoo no responde' }, 500)
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Quitar IBE.MC' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('un 200 sin datos para todo deja las píldoras atenuadas, avisa y no pinta gráfica ni alerta', async () => {
    compareReply = () =>
      json(comparison([], { start: null, end: null, dates: [], unavailable: ['s:IBE.MC', 's:^IBEX'] }))
    setup({ initialItems: { items: ['s:IBE.MC', 's:^IBEX'], nonce: 1 } })
    expect(await screen.findByText(/IBE\.MC, \^IBEX: sin datos en S&P 500; sigue en la selección y vuelve si cambias de índice\./)).toBeInTheDocument()
    const items = pills().getAllByRole('listitem')
    expect(items).toHaveLength(2)
    items.forEach((li) => expect(li).toHaveClass('cmp-pill-off'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('chart')).toBeNull()
  })

  it('las sugerencias locales tienen nombre, anuncian cuántas hay y se alcanzan con la flecha abajo', async () => {
    const { user } = setup()
    await user.type(search(), 'Utilities')
    const list = await screen.findByRole('list', { name: 'Sectores, industrias, fondos e índices' })
    expect(within(list).getAllByRole('button')).toHaveLength(2)
    expect(screen.getByText('2 sugerencias')).toBeInTheDocument()
    await user.keyboard('{ArrowDown}')
    expect(within(list).getAllByRole('button')[0]).toHaveFocus()
  })

  it('buscar «technology» encuentra «Tecnología»', async () => {
    groupsReply = () => json({
      sectors: [{ key: 'technology', name: 'Tecnología', name_en: 'Technology', count: 9, symbols: ['AAPL'], industries: [] }],
      unclassified: [], pending: false,
    })
    const { user } = setup()
    await user.type(search(), 'technology')
    expect(await screen.findByRole('button', { name: 'Añadir Tecnología, sector, 9 empresas' })).toBeInTheDocument()
  })

  it('buscar «tecnología» también', async () => {
    groupsReply = () => json({
      sectors: [{ key: 'technology', name: 'Tecnología', name_en: 'Technology', count: 9, symbols: ['AAPL'], industries: [] }],
      unclassified: [], pending: false,
    })
    const { user } = setup()
    await user.type(search(), 'tecnología')
    expect(await screen.findByRole('button', { name: 'Añadir Tecnología, sector, 9 empresas' })).toBeInTheDocument()
  })

  it('cada sugerencia dice nombre, tipo y recuento en su nombre accesible', async () => {
    const { user } = setup()
    await user.type(search(), 'Utilities')
    expect(await screen.findByRole('button', { name: 'Añadir Utilities, sector, 7 empresas' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Añadir Utilities - Regulated Electric, industria, 7 empresas' })).toBeInTheDocument()
  })

  it('aviso de precios sin actualizar bajo la gráfica', async () => {
    compareReply = (params) =>
      json(comparison((params.get('items') ?? '').split(','), { symbols_stale: ['SAN.MC'] }))
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    const region = await screen.findByRole('region', { name: 'Evolución' })
    expect(await within(region).findByText(staleNote(['SAN.MC'])!)).toBeInTheDocument()
  })

  it('sin series viejas no hay aviso', async () => {
    compareReply = (params) =>
      json(comparison((params.get('items') ?? '').split(','), { symbols_stale: [] }))
    const { unmount } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    expect(screen.queryByText(/Precios sin actualizar/)).toBeNull()
    unmount()
    compareReply = (params) => json(comparison((params.get('items') ?? '').split(',')))
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 2 } })
    await screen.findByTestId('chart')
    expect(screen.queryByText(/Precios sin actualizar/)).toBeNull()
  })

  it('aviso en el panel de empresas del grupo', async () => {
    groupReply = () => json({ ...MEMBERS, symbols_stale: ['SAN.MC'] })
    const { user } = setup()
    const region = await (async () => {
      await addThree(user)
      await user.click(screen.getByRole('button', { name: 'Ver empresas de Utilities - Regulated Electric' }))
      return await screen.findByRole('region', { name: 'Empresas de Utilities - Regulated Electric' })
    })()
    expect(await within(region).findByText(staleNote(['SAN.MC'])!)).toBeInTheDocument()
  })

  it('clipped_by enseña el aviso de recorte', async () => {
    compareReply = (params) =>
      json(comparison((params.get('items') ?? '').split(','), { start: '2024-01-02', clipped_by: 'Cobas Renta FI' }))
    setup({ initialItems: { items: ['s:IBE.MC', 's:COBAS'], nonce: 1 } })
    expect(await screen.findByText(/Se compara desde el 2 ene 2024, cuando empieza Cobas Renta FI/)).toBeInTheDocument()
  })

  it('initialItems con universo lo aplica; sin universo deja el que había', async () => {
    localStorage.setItem('comparar', JSON.stringify({ items: ['s:OLD'], universe: 'both', range: '3a', bands: true }))
    const first = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1, universe: 'ibex35' } })
    const group = () => within(screen.getByRole('group', { name: 'De dónde salen los sectores e industrias' }))
    expect(group().getByRole('button', { pressed: true })).toHaveTextContent('IBEX 35')
    first.unmount()
    localStorage.setItem('comparar', JSON.stringify({ items: ['s:OLD'], universe: 'both', range: '3a', bands: true }))
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    expect(group().getByRole('button', { pressed: true })).toHaveTextContent('Los dos')
  })

  it('cambiar el universo o el periodo vuelve a pedir', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    expect(compareCalls()[0].get('range')).toBe('3a')
    await user.click(screen.getByRole('button', { name: 'Los dos' }))
    await waitFor(() => expect(compareCalls().at(-1)!.get('universe')).toBe('both'))
    await user.click(screen.getByRole('button', { name: '10A' }))
    await waitFor(() => expect(compareCalls().at(-1)!.get('range')).toBe('10a'))
    expect(screen.getByRole('button', { name: '10A' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('recuerda lo elegido en localStorage y lo recupera', async () => {
    const first = setup({ initialItems: { items: ['s:IBE.MC', 'industry:utilities-regulated-electric'], nonce: 1 } })
    await screen.findByTestId('chart')
    await first.user.click(screen.getByRole('button', { name: 'Los dos' }))
    await first.user.click(screen.getByRole('button', { name: '5A' }))
    await first.user.click(screen.getByRole('checkbox', { name: 'Ver dispersión' }))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('comparar')!)).toEqual({ items: ['s:IBE.MC', 'industry:utilities-regulated-electric'], universe: 'both', range: '5a', bands: false }))
    first.unmount()
    urls.length = 0
    setup()
    await screen.findByTestId('chart')
    expect(compareCalls()[0].get('items')).toBe('s:IBE.MC,industry:utilities-regulated-electric')
    expect(compareCalls()[0].get('universe')).toBe('both')
    expect(compareCalls()[0].get('range')).toBe('5a')
    expect(screen.getByRole('checkbox', { name: 'Ver dispersión' })).not.toBeChecked()
  })

  it('un localStorage roto no impide abrir la pantalla', async () => {
    localStorage.setItem('comparar', '{no es json')
    setup()
    expect(document.querySelector('.headline')).toHaveTextContent(/Añade acciones/)
  })

  it('quita con un aviso el elemento que el servidor devuelve en missing', async () => {
    localStorage.setItem('comparar', JSON.stringify({ items: ['s:IBE.MC', 's:ZZZ'], universe: 'sp500', range: '3a', bands: true }))
    compareReply = (params) => {
      const ids = (params.get('items') ?? '').split(',')
      return json(comparison(ids.filter((i) => i !== 's:ZZZ'), { missing: ids.includes('s:ZZZ') ? ['s:ZZZ'] : [] }))
    }
    setup()
    expect((await screen.findByText(/Se quitó ZZZ/)).closest('[role="status"]')).not.toBeNull()
    await waitFor(() => expect(pills().getAllByRole('listitem')).toHaveLength(1))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('comparar')!).items).toEqual(['s:IBE.MC']))
  })

  it('cambiar de universo y volver conserva la industria que no tiene empresas en el otro', async () => {
    const INDUSTRY = 'industry:semiconductors'
    localStorage.setItem('comparar', JSON.stringify({ items: ['s:NVDA', INDUSTRY], universe: 'sp500', range: '3a', bands: true }))
    compareReply = (params) => {
      const ids = (params.get('items') ?? '').split(',')
      const off = params.get('universe') === 'ibex35' && ids.includes(INDUSTRY)
      return json(comparison(ids.filter((i) => !(off && i === INDUSTRY)), { unavailable: off ? [INDUSTRY] : [] }))
    }
    const { user } = setup()
    await screen.findByTestId('chart')
    await user.click(screen.getByRole('button', { name: 'IBEX 35' }))
    await waitFor(() => expect(lastSeries().map((s) => s.id)).toEqual(['s:NVDA']))
    expect(await screen.findByText(/semiconductors: sin datos en IBEX 35; sigue en la selección y vuelve si cambias de índice\./)).toBeInTheDocument()
    expect(within(pills().getByText('semiconductors').closest('li')!).getByRole('button', { name: /Quitar/ })).toBeInTheDocument()
    expect(pills().getAllByRole('listitem')).toHaveLength(2)
    expect(JSON.parse(localStorage.getItem('comparar')!).items).toEqual(['s:NVDA', INDUSTRY])
    await user.click(screen.getByRole('button', { name: 'S&P 500' }))
    await waitFor(() => expect(lastSeries().map((s) => s.id)).toEqual(['s:NVDA', INDUSTRY]))
    expect(JSON.parse(localStorage.getItem('comparar')!).items).toEqual(['s:NVDA', INDUSTRY])
  })

  it('initialItems con un nonce nuevo sustituye lo que hubiera', async () => {
    const { rerender, onOpenCompany, onTest } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    rerender(<Compare onOpenCompany={onOpenCompany} onTest={onTest} active initialItems={{ items: ['s:COBAS'], nonce: 2 }} />)
    await waitFor(() => expect(pills().getAllByRole('listitem')).toHaveLength(1))
    await waitFor(() => expect(compareCalls().at(-1)!.get('items')).toBe('s:COBAS'))
  })

  it('no usa palabras de compra ni de señal', async () => {
    const { user } = setup()
    await addThree(user)
    expect(document.body.textContent).not.toMatch(/comprar|vender|señal|ganador|recomend/i)
  })
})

describe('Compare: desplegable de sectores e industrias', () => {
  const picker = () => screen.queryByRole('button', { name: 'Sectores e industrias' })
  const IND = 'Utilities - Regulated Electric'

  it('sin acciones, solo con un índice, el botón está desactivado y dice por qué', async () => {
    setup({ initialItems: { items: ['s:^IBEX'], nonce: 1 } })
    await screen.findByTestId('chart')
    const btn = picker()!
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('title', 'Añade una acción para ver sus sectores e industrias')
    expect(btn).toHaveAccessibleDescription('Añade una acción para ver sus sectores e industrias')
  })

  it('marcar la industria crea su píldora y la petición siguiente la lleva; desmarcarla la quita', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    await user.click(await screen.findByRole('button', { name: 'Sectores e industrias' }))
    await user.click(screen.getByRole('checkbox', { name: IND }))
    await waitFor(() => expect(compareCalls().at(-1)!.get('items')).toBe('s:IBE.MC,industry:utilities-regulated-electric'))
    expect(pills().getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('checkbox', { name: IND })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: IND }))
    await waitFor(() => expect(compareCalls().at(-1)!.get('items')).toBe('s:IBE.MC'))
    expect(pills().getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('checkbox', { name: IND })).not.toBeChecked()
  })

  it('al llegar de la ficha con otro universo, los grupos del universo anterior no desactivan las casillas', async () => {
    let release: (r: Response) => void = () => {}
    const { user, rerender } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1, universe: 'ibex35' } })
    await screen.findByTestId('chart')
    await waitFor(() => expect(urls.some((u) => u.includes('universes=ibex35'))).toBe(true))
    groupsReply = () => new Promise<Response>((resolve) => { release = resolve })
    rerender(<Compare onOpenCompany={vi.fn()} onTest={vi.fn()} active initialItems={{ items: ['s:AAPL'], nonce: 2, universe: 'sp500' }} />)
    await waitFor(() => expect(pills().getByText('Apple')).toBeInTheDocument())
    await user.click(await screen.findByRole('button', { name: 'Sectores e industrias' }))
    expect(screen.getByRole('checkbox', { name: 'Technology' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'Consumer Electronics' })).toBeEnabled()
    expect(screen.queryByText(/no hay en S&P 500/)).toBeNull()
    release(json(GROUPS))
  })

  it('con la lectura de grupos a medias, un grupo sin recuento está disponible', async () => {
    groupsReply = () => json({ ...GROUPS, pending: true })
    const { user } = setup({ initialItems: { items: ['s:AAPL'], nonce: 1, universe: 'sp500' } })
    await screen.findByTestId('chart')
    await waitFor(() => expect(urls.some((u) => u.includes('/api/classification/groups/'))).toBe(true))
    await user.click(await screen.findByRole('button', { name: 'Sectores e industrias' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Technology' })).toBeEnabled())
    expect(screen.queryByText(/no hay en S&P 500/)).toBeNull()
  })

  it('un grupo añadido por el buscador sale marcado', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    await addMatch(user, 'Utilities', /Añadir Utilities - Regulated Electric/)
    await user.click(await screen.findByRole('button', { name: 'Sectores e industrias' }))
    expect(screen.getByRole('checkbox', { name: IND })).toBeChecked()
  })

  it('quitar la acción deja la píldora del grupo y el botón desactivado', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC', 'industry:utilities-regulated-electric'], nonce: 1 } })
    await screen.findByTestId('chart')
    await user.click(await screen.findByRole('button', { name: 'Quitar Iberdrola' }))
    await waitFor(() => expect(compareCalls().at(-1)!.get('items')).toBe('industry:utilities-regulated-electric'))
    expect(pills().getAllByRole('listitem')).toHaveLength(1)
    expect(pills().getByText(IND)).toBeInTheDocument()
    expect(picker()).toBeDisabled()
  })

  it('marcar sector e industria seguidos durante un 202 deja cada píldora una vez y las dos casillas marcadas', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let release = false
    compareReply = (params) => {
      const ids = (params.get('items') ?? '').split(',')
      if (ids.some((i) => i.startsWith('sector:') || i.startsWith('industry:')) && !release) return json({ loading: { done: 1, total: 5, phase: 'prices' } }, 202)
      return json(comparison(ids))
    }
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    await user.click(await screen.findByRole('button', { name: 'Sectores e industrias' }))
    await user.click(screen.getByRole('checkbox', { name: 'Utilities' }))
    await user.click(screen.getByRole('checkbox', { name: IND }))
    expect(await screen.findByText('Cargando precios 1/5…')).toBeInTheDocument()
    release = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    await waitFor(() => expect(screen.queryByText(/Cargando precios/)).toBeNull())
    expect(pills().getAllByRole('listitem')).toHaveLength(3)
    expect(compareCalls().at(-1)!.get('items')).toBe('s:IBE.MC,sector:utilities,industry:utilities-regulated-electric')
    expect(screen.getByRole('checkbox', { name: 'Utilities' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: IND })).toBeChecked()
  })
})

describe('Compare: selector bajo la gráfica', () => {
  const IND = 'Utilities - Regulated Electric'
  const REGION = { name: `Empresas de ${IND}` }
  const selector = () => screen.getByRole('button', { name: /Ver empresas de…/ })

  async function pick(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByTestId('chart')
    await user.click(await screen.findByRole('button', { name: /Ver empresas de…/ }))
    await user.click(within(screen.getByRole('region', { name: 'Industrias' })).getByRole('button', { name: new RegExp(IND) }))
    return await screen.findByRole('region', REGION)
  }

  it('elegir un grupo bajo la gráfica abre sus empresas sin añadirlo', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    const region = await pick(user)
    expect(await within(region).findByText('NextEra Energy')).toBeInTheDocument()
    expect(within(region).getByText('Duke Energy')).toBeInTheDocument()
    expect(pills().getAllByRole('listitem')).toHaveLength(1)
    expect(compareCalls().at(-1)!.get('items')).toBe('s:IBE.MC')
    await user.click(await within(region).findByRole('button', { name: 'Añadir NextEra Energy' }))
    await waitFor(() => expect(compareCalls().at(-1)!.get('items')).toBe('s:IBE.MC,s:NEE'))
    expect(pills().getByText('NEE')).toBeInTheDocument()
  })

  it('«Cerrar» cierra el panel y el selector queda sin elección', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    const region = await pick(user)
    expect(selector()).toHaveTextContent(IND)
    await user.click(within(region).getByRole('button', { name: 'Cerrar' }))
    expect(screen.queryByRole('region', REGION)).toBeNull()
    expect(selector()).not.toHaveTextContent(IND)
  })

  it('pinchar después una píldora de grupo sustituye el panel abierto', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC', 'sector:utilities'], nonce: 1 } })
    await pick(user)
    await user.click(screen.getByRole('button', { name: 'Ver empresas de utilities' }))
    expect(await screen.findByRole('region', { name: 'Empresas de utilities' })).toBeInTheDocument()
    expect(screen.queryByRole('region', REGION)).toBeNull()
    expect(screen.getAllByRole('region', { name: /^Empresas de/ })).toHaveLength(1)
  })

  it('con 6 elementos el selector abre empresas pero «Añadir» está desactivado', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC', 's:A', 's:B', 's:C', 's:D', 's:E'], nonce: 1 } })
    const region = await pick(user)
    expect(await within(region).findByRole('button', { name: 'Añadir Duke Energy' })).toBeDisabled()
    expect(within(region).getByText('Comparación llena: quita uno para añadir otro.')).toBeInTheDocument()
  })

  it('quitar la acción cuyo grupo estaba abierto desde el selector cierra el panel', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC', 's:^IBEX'], nonce: 1 } })
    await pick(user)
    await user.click(screen.getByRole('button', { name: 'Quitar Iberdrola' }))
    await waitFor(() => expect(screen.queryByRole('region', REGION)).toBeNull())
  })

  describe('abrir el panel de empresas', () => {
    const scroll = vi.fn()
    let restoreMatch: (() => void) | null = null
    const original = Element.prototype.scrollIntoView
    beforeEach(() => {
      scroll.mockClear()
      Element.prototype.scrollIntoView = scroll
    })
    afterEach(() => {
      Element.prototype.scrollIntoView = original
      restoreMatch?.()
      restoreMatch = null
    })
    function motion(reduce: boolean) {
      const original = window.matchMedia
      window.matchMedia = ((q: string) => ({
        matches: reduce && q.includes('prefers-reduced-motion'), media: q, addEventListener: () => {}, removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia
      restoreMatch = () => { window.matchMedia = original }
    }
    const title = () => screen.getByRole('heading', { level: 3, name: IND })

    it('el selector va después de la tabla y el panel de empresas justo después del selector', async () => {
      const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
      const region = await pick(user)
      const table = screen.getAllByRole('table')[0]
      const bar = selector().closest('.cmp-peers-bar')!
      expect(table.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(bar.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(bar.nextElementSibling).toBe(region)
    })

    it('abrirlo desde el selector desplaza y deja el foco en el título', async () => {
      motion(false)
      const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
      await pick(user)
      await waitFor(() => expect(scroll).toHaveBeenCalled())
      expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'smooth' })
      expect(title()).toHaveFocus()
    })

    it('abrirlo desde la píldora desplaza y deja el foco en el título', async () => {
      const { user } = setup({ initialItems: { items: ['industry:utilities-regulated-electric'], nonce: 1 } })
      await screen.findByTestId('chart')
      await user.click(screen.getByRole('button', { name: `Ver empresas de ${IND}` }))
      await screen.findByRole('region', REGION)
      await waitFor(() => expect(scroll).toHaveBeenCalled())
      expect(title()).toHaveFocus()
    })

    it('abrirlo desde la fila de la tabla desplaza y deja el foco en el título', async () => {
      const { user } = setup({ initialItems: { items: ['industry:utilities-regulated-electric'], nonce: 1 } })
      await screen.findByTestId('chart')
      await user.click(within(screen.getByRole('table')).getByRole('button', { name: new RegExp(IND) }))
      await screen.findByRole('region', REGION)
      await waitFor(() => expect(scroll).toHaveBeenCalled())
      expect(title()).toHaveFocus()
    })

    it('con reducir movimiento el desplazamiento es inmediato', async () => {
      motion(true)
      const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
      await pick(user)
      await waitFor(() => expect(scroll).toHaveBeenCalled())
      expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'auto' })
    })

    it('si un missing quita la acción del grupo abierto, el panel se cierra y no vuelve al añadirla', async () => {
      const { user } = setup({ initialItems: { items: ['s:IBE.MC', 's:^IBEX'], nonce: 1 } })
      await pick(user)
      compareReply = (params) => {
        const ids = (params.get('items') ?? '').split(',')
        return json(comparison(ids.filter((id) => id !== 's:IBE.MC'), { missing: ids.includes('s:IBE.MC') ? ['s:IBE.MC'] : [] }))
      }
      await user.click(screen.getByRole('button', { name: '5A' }))
      await waitFor(() => expect(screen.queryByRole('region', REGION)).toBeNull())
      compareReply = (params) => json(comparison((params.get('items') ?? '').split(',')))
      await addSymbol(user, 'IBE.MC')
      await waitFor(() => expect(lastSeries().map((x) => x.id)).toContain('s:IBE.MC'))
      expect(screen.queryByRole('region', REGION)).toBeNull()
    })
  })
})

describe('CompareGroup', () => {
  async function openGroup(user: ReturnType<typeof userEvent.setup>) {
    await addThree(user)
    await user.click(screen.getByRole('button', { name: 'Ver empresas de Utilities - Regulated Electric' }))
    return await screen.findByRole('region', { name: 'Empresas de Utilities - Regulated Electric' })
  }

  it('pinchar la píldora abre sus empresas ordenadas por rentabilidad', async () => {
    const { user } = setup()
    const region = await openGroup(user)
    const group = urls.find((u) => u.startsWith('/api/compare/group/'))!
    expect(new URLSearchParams(group.split('?')[1]).get('item')).toBe('industry:utilities-regulated-electric')
    const names = within(region).getAllByRole('row').slice(1).map((r) => r.querySelector('th')!.textContent)
    expect(names).toEqual(['NextEra Energy', 'Iberdrola', 'Duke Energy'])
  })

  it('pinchar la fila del grupo en la tabla también la abre', async () => {
    const { user } = setup()
    await addThree(user)
    await user.click(within(screen.getByRole('table')).getByRole('button', { name: /Utilities - Regulated Electric/ }))
    expect(await screen.findByRole('region', { name: 'Empresas de Utilities - Regulated Electric' })).toBeInTheDocument()
  })

  it('«Añadir» mete una empresa y el nombre abre la ficha', async () => {
    const { user, onOpenCompany } = setup()
    const region = await openGroup(user)
    await user.click(within(region).getByRole('button', { name: 'Añadir Duke Energy' }))
    await waitFor(() => expect(compareCalls().at(-1)!.get('items')).toBe('s:IBE.MC,industry:utilities-regulated-electric,s:^IBEX,s:DUK'))
    await user.click(within(region).getByRole('button', { name: 'NextEra Energy' }))
    expect(onOpenCompany).toHaveBeenCalledWith('NEE', expect.any(HTMLElement))
  })

  it('«Añadir» está desactivado con 6 elementos', async () => {
    const { user } = setup({ initialItems: { items: ['industry:utilities-regulated-electric', 's:A', 's:B', 's:C', 's:D', 's:E'], nonce: 1 } })
    await screen.findByTestId('chart')
    await user.click(screen.getByRole('button', { name: 'Ver empresas de Utilities - Regulated Electric' }))
    const region = await screen.findByRole('region', { name: 'Empresas de Utilities - Regulated Electric' })
    expect(await within(region).findByRole('button', { name: 'Añadir Duke Energy' })).toBeDisabled()
  })

  it('«Probar» abre Pruebas con el índice y la industria; con los dos, con los dos índices', async () => {
    localStorage.setItem('comparar', JSON.stringify({ items: ['industry:banks-regional'], universe: 'sp500', range: '3a', bands: true }))
    const { user, onTest } = setup()
    await screen.findByTestId('chart')
    await user.click(await screen.findByRole('button', { name: /Ver empresas de \S/ }))
    const region = await screen.findByRole('region', { name: /Empresas de/ })
    await user.click(within(region).getByRole('button', { name: 'Probar' }))
    expect(onTest).toHaveBeenLastCalledWith({ universes: ['sp500'], industries: ['banks-regional'] })
    await user.click(screen.getByRole('button', { name: 'Los dos' }))
    await user.click(await within(await screen.findByRole('region', { name: /Empresas de/ })).findByRole('button', { name: 'Probar' }))
    expect(onTest).toHaveBeenLastCalledWith({ universes: ['ibex35', 'sp500'], industries: ['banks-regional'] })
  })

  it('«Probar» con un sector manda sectors', async () => {
    localStorage.setItem('comparar', JSON.stringify({ items: ['sector:utilities'], universe: 'ibex35', range: '3a', bands: true }))
    const { user, onTest } = setup()
    await screen.findByTestId('chart')
    await user.click(await screen.findByRole('button', { name: /Ver empresas de \S/ }))
    await user.click(await screen.findByRole('button', { name: 'Probar' }))
    expect(onTest).toHaveBeenCalledWith({ universes: ['ibex35'], sectors: ['utilities'] })
  })
  it('mientras carga enseña el avance de precios y, en clasificación, la lectura de sectores', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    groupReply = () => json({ loading: { done: 40, total: 100, phase: 'prices' } }, 202)
    const { user } = setup({ initialItems: { items: ['industry:utilities-regulated-electric'], nonce: 1 } })
    await screen.findByTestId('chart')
    await user.click(screen.getByRole('button', { name: 'Ver empresas de Utilities - Regulated Electric' }))
    const region = await screen.findByRole('region', { name: 'Empresas de Utilities - Regulated Electric' })
    expect(await within(region).findByText('Cargando precios 40/100…')).toBeInTheDocument()
    groupReply = () => json({ loading: { done: 0, total: 0, phase: 'classification' } }, 202)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100)
    })
    expect(await within(region).findByText('Leyendo sectores e industrias…')).toBeInTheDocument()
  })
})

describe('Compare: carga sin vaciar', () => {
  const region = () => screen.getByRole('region', { name: 'Evolución' })
  const tableWrap = () => screen.getByRole('table').closest('.table-wrap')
  const LOADING = { loading: { done: 10, total: 40, phase: 'prices' } }

  // Respuestas en 202 mientras `busy` sea true; al soltarlo, la siguiente vuelta devuelve el 200
  let busy: boolean
  beforeEach(() => {
    busy = false
    compareReply = (params) => (busy ? json(LOADING, 202) : json(comparison((params.get('items') ?? '').split(','))))
  })

  it('cambiar el periodo con la respuesta en 202 deja la gráfica vieja atenuada y con aria-busy', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    expect(region()).not.toHaveAttribute('aria-busy')
    busy = true
    await user.click(screen.getByRole('button', { name: '5A' }))
    expect(await screen.findByText('Cargando precios 10/40…')).toBeInTheDocument()
    expect(region()).toHaveAttribute('aria-busy', 'true')
    expect(region()).toHaveClass('cmp-stale')
    expect(tableWrap()).toHaveAttribute('aria-busy', 'true')
    expect(tableWrap()).toHaveClass('cmp-stale')
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.queryByText('Cargando…')).toBeNull()
    busy = false
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100)
    })
    await waitFor(() => expect(region()).not.toHaveAttribute('aria-busy'))
    expect(region()).not.toHaveClass('cmp-stale')
    expect(tableWrap()).not.toHaveAttribute('aria-busy')
    expect(tableWrap()).not.toHaveClass('cmp-stale')
    expect(screen.queryByText(/Cargando precios/)).toBeNull()
  })

  it('el titular no cambia mientras carga', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    await waitFor(() => expect(document.querySelector('.headline')).toHaveTextContent(/^En 3 años, Iberdrola/))
    const text = document.querySelector('.headline')!.textContent
    busy = true
    await user.click(screen.getByRole('button', { name: '5A' }))
    expect(await screen.findByText('Cargando precios 10/40…')).toBeInTheDocument()
    expect(document.querySelector('.headline')!.textContent).toBe(text)
  })

  it('quitar un elemento mientras carga lo quita también del titular', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC', 's:^IBEX'], nonce: 1 } })
    await screen.findByTestId('chart')
    await waitFor(() => expect(document.querySelector('.headline')).toHaveTextContent(/IBEX 35 fue lo que más rindió/))
    busy = true
    await user.click(screen.getByRole('button', { name: 'Quitar IBEX 35' }))
    expect(await screen.findByText(/Cargando precios 10\/40…/)).toBeInTheDocument()
    expect(document.querySelector('.headline')).not.toHaveTextContent(/IBEX 35/)
    expect(document.querySelector('.headline')).toHaveTextContent(/Iberdrola/)
  })

  it('quitar un elemento mientras carga lo quita ya de la gráfica y de la tabla', async () => {
    const { user } = setup()
    await addThree(user)
    expect(screen.getByRole('row', { name: /IBEX 35/ })).toBeInTheDocument()
    busy = true
    await user.click(screen.getByRole('button', { name: 'Quitar IBEX 35' }))
    expect(await screen.findByText(/Cargando precios 10\/40…/)).toBeInTheDocument()
    expect(region()).toHaveAttribute('aria-busy', 'true')
    expect(lastSeries().map((s) => s.id)).not.toContain('s:^IBEX')
    expect(lastSeries()).toHaveLength(2)
    expect(screen.queryByRole('row', { name: /IBEX 35/ })).toBeNull()
  })

  it('un error tras una comparación buena enseña el banner y no la gráfica vieja', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    compareReply = () => json({ error: 'Yahoo no responde' }, 500)
    await user.click(screen.getByRole('button', { name: '5A' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByTestId('chart')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('durante un 202 el desplegable y el selector siguen', async () => {
    const { user } = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    await screen.findByRole('button', { name: 'Sectores e industrias' })
    busy = true
    await user.click(screen.getByRole('button', { name: '5A' }))
    expect(await screen.findByText('Cargando precios 10/40…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sectores e industrias' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ver empresas de…/ })).toBeInTheDocument()
  })

  it('sin datos previos, la carga sale sola y sin gráfica', async () => {
    busy = true
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    expect(await screen.findByText('Cargando precios 10/40…')).toBeInTheDocument()
    expect(screen.queryByTestId('chart')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })
})

describe('Compare: tabla y ficha', () => {
  const heads = () => within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent)

  it('sin grupos, fondos ni rangos no hay columnas de dispersión, posición ni TER', async () => {
    setup({ initialItems: { items: ['s:A', 's:B', 's:C'], nonce: 1 } })
    await screen.findByTestId('chart')
    expect(heads()).toEqual(['Nombre', 'Rentabilidad', 'Anualizada', 'Volatilidad', 'Peor caída'])
  })

  it('cada columna opcional aparece con un dato', async () => {
    const { unmount } = setup({ initialItems: { items: ['s:AAPL', 'industry:utilities-regulated-electric'], nonce: 1 } })
    await screen.findByTestId('chart')
    expect(heads()).toContain('Dispersión (p25 / p75)')
    expect(heads()).not.toContain('Posición en su industria')
    expect(heads()).not.toContain('TER')
    unmount()
    const second = setup({ initialItems: { items: ['s:IBE.MC'], nonce: 2 } })
    await screen.findByTestId('chart')
    expect(heads()).toContain('Posición en su industria')
    expect(heads()).not.toContain('Dispersión (p25 / p75)')
    second.unmount()
    setup({ initialItems: { items: ['s:COBAS'], nonce: 3 } })
    await screen.findByTestId('chart')
    expect(heads()).toContain('TER')
  })

  it('el nombre de una acción abre su ficha desde la tabla y desde la píldora', async () => {
    const { user, onOpenCompany } = setup({ initialItems: { items: ['s:IBE.MC', 's:^IBEX'], nonce: 1 } })
    await screen.findByTestId('chart')
    const row = screen.getByRole('row', { name: /Iberdrola/ })
    const inRow = within(row).getByRole('button', { name: 'Iberdrola' })
    await user.click(inRow)
    expect(onOpenCompany).toHaveBeenLastCalledWith('IBE.MC', inRow)
    const inPill = pills().getByRole('button', { name: 'Iberdrola' })
    await user.click(inPill)
    expect(onOpenCompany).toHaveBeenLastCalledWith('IBE.MC', inPill)
    expect(within(screen.getByRole('row', { name: /IBEX 35/ })).queryByRole('button')).toBeNull()
    expect(pills().queryByRole('button', { name: 'IBEX 35' })).toBeNull()
  })

  it('la posición dice la industria en la celda', async () => {
    setup({ initialItems: { items: ['s:IBE.MC'], nonce: 1 } })
    await screen.findByTestId('chart')
    const cell = within(screen.getByRole('row', { name: /Iberdrola/ })).getByText(/mejor que 6 de 6/).closest('td')!
    expect(cell).toHaveTextContent('Utilities - Regulated Electric')
    expect(cell).not.toHaveAttribute('title')
    expect(cell).not.toHaveClass('num')
  })
})

describe('ejemplos de Comparar vacío', () => {
  const NAMES = ['IBEX 35 frente al S&P 500', 'Los cinco índices', 'Santander, BBVA y CaixaBank']
  const idsOf = () => compareCalls().at(-1)!.get('items')!.split(',')

  it('Comparar vacío enseña los tres ejemplos bajo el texto de hoy', () => {
    setup()
    const text = document.querySelector('.headline') as HTMLElement
    expect(text.textContent?.replace(/\s+/g, ' ')).toContain('Añade acciones, fondos, índices, sectores o industrias para compararlos.')
    for (const n of NAMES) {
      const b = screen.getByRole('button', { name: n })
      expect(text.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('cada ejemplo dice qué dibujará y de qué se compone', () => {
    setup()
    const WHAT = [
      'Dibuja los dos índices en base 100 desde la misma fecha, para ver cuál ha subido más.',
      'Los cinco índices en una sola gráfica, todos en base 100 desde la misma fecha.',
      'Los tres bancos del IBEX 35 en base 100 desde la misma fecha.',
    ]
    const MEMBERS = [['IBEX 35', 'S&P 500'], ['IBEX 35', 'S&P 500', 'Nasdaq 100', 'Euro Stoxx 50', 'Stoxx Europe 600'], ['SAN.MC', 'BBVA.MC', 'CABK.MC']]
    NAMES.forEach((n, i) => {
      const b = screen.getByRole('button', { name: n })
      const card = b.closest('.cmp-example') as HTMLElement
      expect(within(card).getByText(WHAT[i])).toBeInTheDocument()
      expect(b.getAttribute('aria-describedby')).toBe(within(card).getByText(WHAT[i]).id)
      expect(Array.from(card.querySelectorAll('.cmp-example-chips li')).map((e) => e.textContent)).toEqual(MEMBERS[i])
    })
  })

  it('un ejemplo rellena la comparación', async () => {
    const a = setup()
    await a.user.click(screen.getByRole('button', { name: NAMES[0] }))
    await waitFor(() => expect(compareCalls().length).toBeGreaterThan(0))
    expect(idsOf()).toEqual(['s:^IBEX', 's:^GSPC'])
    a.unmount()
    localStorage.clear()
    urls = []
    const b = setup()
    await b.user.click(screen.getByRole('button', { name: NAMES[1] }))
    await waitFor(() => expect(compareCalls().length).toBeGreaterThan(0))
    expect(idsOf()).toEqual(['s:^IBEX', 's:^GSPC', 's:^NDX', 's:^STOXX50E', 's:^STOXX'])
    b.unmount()
    localStorage.clear()
    urls = []
    const c = setup()
    await c.user.click(screen.getByRole('button', { name: NAMES[2] }))
    await waitFor(() => expect(compareCalls().length).toBeGreaterThan(0))
    expect(idsOf()).toEqual(['s:SAN.MC', 's:BBVA.MC', 's:CABK.MC'])
    expect(compareCalls().at(-1)!.get('universe')).toBe('ibex35')
  })

  it('con un elemento los ejemplos desaparecen', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: NAMES[0] }))
    for (const n of NAMES) expect(screen.queryByRole('button', { name: n })).toBeNull()
  })

  it('con 6 elementos o con lo recordado en el navegador no salen', () => {
    const six = ['s:A', 's:B', 's:C', 's:D', 's:E', 's:F']
    const a = setup({ initialItems: { items: six, nonce: 1 } })
    for (const n of NAMES) expect(screen.queryByRole('button', { name: n })).toBeNull()
    a.unmount()
    localStorage.setItem('comparar', JSON.stringify({ items: ['s:OLD'], universe: 'sp500', range: '3a', bands: true }))
    setup()
    for (const n of NAMES) expect(screen.queryByRole('button', { name: n })).toBeNull()
  })
})
