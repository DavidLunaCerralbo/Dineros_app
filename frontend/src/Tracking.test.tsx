import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Row } from './api'
import Tracking, { type TrackingProps } from './Tracking'

vi.mock('./symbolsApi', () => ({
  searchSymbols: vi.fn(async () => []),
  clearSymbolsCache: vi.fn(),
}))

const ROW = {
  symbol: 'IBE.MC', name: 'Iberdrola, S.A. con un nombre largo largo largo', region: 'EU', kind: 'EQUITY', currency: 'EUR', ok: true,
  price: 14.5, pe: 17, forward_pe: null, market_cap: null, dividend_yield: null, from_52w_high: -0.3,
} as unknown as Row

const thr = { minDrop: 15, maxPe: null, universe: 'watchlist' as const }

function props(over: Partial<TrackingProps> = {}): TrackingProps {
  return {
    rows: [ROW],
    loadError: null,
    onReload: vi.fn(),
    zone: { n: 1 },
    thr,
    selected: null,
    onOpen: vi.fn(),
    onRemove: vi.fn(),
    restoreRemoved: vi.fn(async () => false),
    ...over,
  }
}

const lines = () => Array.from(document.querySelectorAll('.headline-line')).map((l) => l.textContent?.replace(/\s+/g, ' ').trim())

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})

describe('Tracking', () => {
  it('la fila con «cumple tus umbrales» conserva símbolo y marca y recorta el nombre con title', () => {
    render(<Tracking {...props()} />)
    const row = screen.getByRole('row', { name: /IBE\.MC/ })
    expect(within(row).getByRole('button', { name: 'IBE.MC' })).toBeInTheDocument()
    expect(within(row).getByText('cumple tus umbrales')).toBeInTheDocument()
    const nm = row.querySelector('.nm') as HTMLElement
    expect(nm).toHaveAttribute('title', ROW.name)
    expect(nm).toHaveTextContent(ROW.name)
  })

  it('quitar llama a onRemove con byKeyboard', async () => {
    const onRemove = vi.fn()
    render(<Tracking {...props({ onRemove })} />)
    const btn = screen.getByRole('button', { name: 'Quitar IBE.MC de la lista' })
    await userEvent.click(btn)
    expect(onRemove).toHaveBeenLastCalledWith('IBE.MC', false)
    btn.focus()
    await userEvent.keyboard('{Enter}')
    expect(onRemove).toHaveBeenLastCalledWith('IBE.MC', true)
  })

  it('titular con lista vacía, con un valor y con umbrales sin definir', () => {
    const { rerender } = render(<Tracking {...props({ rows: [], zone: null })} />)
    expect(lines()).toEqual(['Tu lista está vacía.', 'Añade un símbolo para empezar.'])
    rerender(<Tracking {...props({ rows: [ROW], zone: { n: 0 } })} />)
    expect(lines()).toEqual(['Tu único valor', 'no cumple hoy tus umbrales.'])
    const two = [ROW, { ...ROW, symbol: 'SAN.MC', name: 'Santander' }]
    rerender(<Tracking {...props({ rows: two, zone: null, thr: { minDrop: null, maxPe: null, universe: 'watchlist' } })} />)
    expect(lines()).toEqual(['Tus dos valores', 'sin umbrales definidos.'])
  })
})
