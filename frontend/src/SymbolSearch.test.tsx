import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SymbolSearch, type SymbolSearchHandle, type SymbolSearchProps } from './SymbolSearch'
import { clearSymbolsCache, searchSymbols, type SymbolHit } from './symbolsApi'

const hit = (symbol: string, name: string, exchange = 'Madrid', extra: Partial<SymbolHit> = {}): SymbolHit => ({
  symbol,
  name,
  exchange,
  type: 'EQUITY',
  in_watchlist: false,
  in_portfolio: false,
  ...extra,
})

const SAN = [hit('SAN.MC', 'Banco Santander'), hit('SAN', 'Santander ADR', 'NYSE'), hit('SANB', 'Sanborn', 'Nasdaq')]

type Table = Record<string, SymbolHit[]>
const json = (results: SymbolHit[], q = '') =>
  ({ ok: true, status: 200, json: async () => ({ query: q, results }) }) as Response

function stubFetch(table: Table) {
  const f = vi.fn((url: string) => {
    const q = decodeURIComponent(url.split('?q=')[1] ?? '')
    return Promise.resolve(json(table[q.toLowerCase()] ?? [], q))
  })
  vi.stubGlobal('fetch', f)
  return f
}

function Harness(props: Partial<SymbolSearchProps> & { handle?: React.Ref<SymbolSearchHandle>; initial?: string }) {
  const { handle } = props
  const [value, setValue] = useState(props.initial ?? '')
  return (
    <SymbolSearch
      ref={handle}
      id="sym"
      label="Símbolo"
      value={value}
      onChange={setValue}
      onPick={props.onPick ?? (() => {})}
      allowList={props.allowList}
    />
  )
}

const tick = (ms: number) => act(async () => { vi.advanceTimersByTime(ms) })
const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
const box = () => screen.getByRole('combobox')

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  clearSymbolsCache()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('SymbolSearch', () => {
  it('muestra sugerencias tras 250 ms desde 2 letras', async () => {
    const f = stubFetch({ sa: SAN })
    const user = setup()
    render(<Harness />)
    await user.type(box(), 's')
    await tick(400)
    expect(f).not.toHaveBeenCalled()
    await user.type(box(), 'a')
    await tick(200)
    expect(f).not.toHaveBeenCalled()
    await tick(60)
    expect(f).toHaveBeenCalledTimes(1)
    const rows = await screen.findAllByRole('option')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('Banco Santander')
    expect(rows[0]).toHaveTextContent('SAN.MC')
    expect(rows[0]).toHaveTextContent('Madrid')
  })

  it('descarta respuestas viejas', async () => {
    const pending: Record<string, (r: Response) => void> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => new Promise<Response>((res) => { pending[decodeURIComponent(url.split('?q=')[1])] = res })),
    )
    const user = setup()
    render(<Harness />)
    await user.type(box(), 'sa')
    await tick(260)
    await user.type(box(), 'n')
    await tick(260)
    await act(async () => { pending.san(json([hit('SAN.MC', 'Banco Santander')])) })
    await act(async () => { pending.sa(json([hit('SAB.MC', 'Banco Sabadell')])) })
    const rows = await screen.findAllByRole('option')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Banco Santander')
    expect(screen.queryByText(/Sabadell/)).toBeNull()
  })

  it('flechas y Enter eligen', async () => {
    stubFetch({ sa: SAN })
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'sa')
    await tick(260)
    await screen.findAllByRole('option')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    const rows = screen.getAllByRole('option')
    expect(box()).toHaveAttribute('aria-activedescendant', rows[1].id)
    expect(rows[1]).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Enter}')
    expect(onPick).toHaveBeenCalledWith('SAN', 'option', SAN[1])
  })

  it('clic en una opción', async () => {
    stubFetch({ sa: SAN })
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'sa')
    await tick(260)
    const rows = await screen.findAllByRole('option')
    await user.click(rows[0])
    expect(onPick).toHaveBeenCalledWith('SAN.MC', 'option', SAN[0])
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('Escape cierra sin borrar', async () => {
    stubFetch({ sa: SAN })
    const user = setup()
    render(<Harness />)
    await user.type(box(), 'sa')
    await tick(260)
    await screen.findAllByRole('option')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(box()).toHaveValue('sa')
    expect(box()).toHaveAttribute('aria-expanded', 'false')
  })

  it('Enter con sufijo actúa sin buscar', async () => {
    const f = stubFetch({})
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'san.mc{Enter}')
    expect(onPick).toHaveBeenCalledWith('SAN.MC', 'enter')
    expect(onPick.mock.calls[0]).toHaveLength(2)
    await tick(600)
    expect(f).not.toHaveBeenCalled()
  })

  it('Enter con símbolo exacto', async () => {
    stubFetch({ aapl: [hit('AAPL', 'Apple', 'Nasdaq'), hit('AAPL.MX', 'Apple Mexico', 'México')] })
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'aapl')
    await tick(260)
    await screen.findAllByRole('option')
    await user.keyboard('{Enter}')
    expect(onPick).toHaveBeenCalledWith('AAPL', 'enter', expect.objectContaining({ symbol: 'AAPL', name: 'Apple' }))
  })

  it('Enter con un símbolo con sufijo y resultados cargados entrega el resultado', async () => {
    stubFetch({ 'bbva.mc': [hit('BBVA.MC', 'BBVA')] })
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'BBVA.MC')
    await tick(260)
    await screen.findAllByRole('option')
    await user.keyboard('{Enter}')
    expect(onPick).toHaveBeenCalledWith('BBVA.MC', 'enter', expect.objectContaining({ name: 'BBVA' }))
  })

  it('anuncia «Buscando…» y el número de resultados', async () => {
    const pending: Record<string, (r: Response) => void> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => new Promise<Response>((res) => { pending[decodeURIComponent(url.split('?q=')[1])] = res })),
    )
    const user = setup()
    render(<Harness />)
    const live = () => document.querySelector('.visually-hidden[role="status"]') as HTMLElement
    await user.type(box(), 'sa')
    await tick(260)
    expect(live()).toHaveTextContent('Buscando…')
    await act(async () => { pending.sa(json(SAN)) })
    expect(live()).toHaveTextContent('3 resultados')
    await user.type(box(), 'n')
    await tick(260)
    await act(async () => { pending.san(json([SAN[0]])) })
    expect(live()).toHaveTextContent('1 resultado')
    expect(live()).not.toHaveTextContent('1 resultados')
  })

  it('aria-controls solo con el desplegable abierto', async () => {
    stubFetch({ sa: SAN })
    const user = setup()
    render(<Harness />)
    expect(box()).not.toHaveAttribute('aria-controls')
    await user.type(box(), 'sa')
    await tick(260)
    const list = await screen.findByRole('listbox')
    expect(box()).toHaveAttribute('aria-controls', list.id)
    await user.keyboard('{Escape}')
    expect(box()).not.toHaveAttribute('aria-controls')
  })

  it('Enter sin coincidencia exacta', async () => {
    stubFetch({ santnder: SAN })
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'santnder{Enter}')
    expect(await screen.findByText('¿Querías decir…?')).toBeInTheDocument()
    expect(await screen.findAllByRole('option')).toHaveLength(3)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('Enter sin resultados', async () => {
    stubFetch({})
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'xyzzy{Enter}')
    expect(await screen.findByText('No encuentro nada parecido a «xyzzy».')).toBeInTheDocument()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('allowList', async () => {
    const f = stubFetch({})
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} allowList />)
    await user.type(box(), 'AAPL MSFT{Enter}')
    expect(onPick).toHaveBeenCalledWith('AAPL MSFT', 'enter')
    await tick(600)
    expect(f).not.toHaveBeenCalled()
  })

  it('suggest()', async () => {
    stubFetch({ zzz: [hit('ZZZ.TO', 'Zzz Corp', 'Toronto')] })
    const handle = createRef<SymbolSearchHandle>()
    render(<Harness handle={handle} />)
    await act(async () => { handle.current!.suggest('zzz') })
    expect(await screen.findByText('¿Querías decir…?')).toBeInTheDocument()
    expect(await screen.findAllByRole('option')).toHaveLength(1)
    await act(async () => { handle.current!.suggest('qqq') })
    expect(await screen.findByText('No encuentro nada parecido a «qqq».')).toBeInTheDocument()
  })

  it('error de red', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('caído'))))
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'me')
    await tick(260)
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.type(box(), 'ta{Enter}')
    await act(async () => { await Promise.resolve() })
    expect(onPick).toHaveBeenCalledWith('META', 'enter')
  })

  it('marcas', async () => {
    stubFetch({
      sa: [
        hit('SAN.MC', 'Banco Santander', 'Madrid', { in_watchlist: true }),
        hit('SPY', 'SPDR S&P 500', 'NYSE Arca', { type: 'ETF' }),
        hit('FND', 'Un fondo', 'Madrid', { type: 'MUTUALFUND', in_portfolio: true }),
      ],
    })
    const user = setup()
    render(<Harness />)
    await user.type(box(), 'sa')
    await tick(260)
    const rows = await screen.findAllByRole('option')
    expect(rows[0]).toHaveTextContent('en tu lista')
    expect(rows[1]).toHaveTextContent('ETF')
    expect(rows[2]).toHaveTextContent('Fondo')
    expect(rows[2]).toHaveTextContent('en cartera')
  })

  it('caché', async () => {
    const f = stubFetch({ san: SAN, sa: SAN })
    const user = setup()
    render(<Harness />)
    await user.type(box(), 'san')
    await tick(260)
    await screen.findAllByRole('option')
    await user.type(box(), '{Backspace}')
    await tick(260)
    await user.type(box(), 'n')
    await tick(260)
    await screen.findAllByRole('option')
    const sanCalls = f.mock.calls.filter(([u]) => decodeURIComponent(String(u)).endsWith('?q=san'))
    expect(sanCalls).toHaveLength(1)
  })

  it('el role status del aviso existe desde el primer render, vacío, y es el mismo nodo con el mensaje', async () => {
    stubFetch({})
    const user = setup()
    render(<Harness />)
    const notice = document.querySelector('.notice') as HTMLElement
    expect(notice).toBeEmptyDOMElement()
    await user.type(box(), 'xyzzy{Enter}')
    await screen.findByText('No encuentro nada parecido a «xyzzy».')
    expect(document.querySelector('.notice')).toBe(notice)
    expect(notice).toHaveTextContent('No encuentro nada parecido a «xyzzy».')
  })

  it('Enter con 1 letra actúa sin buscar', async () => {
    const f = stubFetch({})
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'f{Enter}')
    expect(onPick).toHaveBeenCalledWith('F', 'enter')
    await tick(600)
    expect(f).not.toHaveBeenCalled()
  })

  it('al cambiar el texto no se elige la opción resaltada del texto anterior', async () => {
    stubFetch({ santan: [hit('SAN.MC', 'Banco Santander')], inditex: [hit('ITX.MC', 'Inditex')] })
    const onPick = vi.fn()
    const user = setup()
    render(<Harness onPick={onPick} />)
    await user.type(box(), 'santan')
    await tick(260)
    await screen.findAllByRole('option')
    await user.keyboard('{ArrowDown}')
    fireEvent.change(box(), { target: { value: 'inditex' } })
    await user.keyboard('{Enter}')
    expect(onPick).not.toHaveBeenCalledWith('SAN.MC', 'option', expect.anything())
  })

  it('↓ no reabre sugerencias de un texto anterior', async () => {
    stubFetch({ sa: SAN })
    const user = setup()
    render(<Harness />)
    await user.type(box(), 'sa')
    await tick(260)
    await screen.findAllByRole('option')
    await user.keyboard('{Backspace}{ArrowDown}')
    expect(box()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
  })

  it('no cachea las respuestas vacías', async () => {
    const f = stubFetch({})
    await searchSymbols('xyzzy')
    await searchSymbols('xyzzy')
    expect(f).toHaveBeenCalledTimes(2)
    const g = stubFetch({ sa: SAN })
    await searchSymbols('sa')
    await searchSymbols('sa')
    expect(g).toHaveBeenCalledTimes(1)
  })
})
