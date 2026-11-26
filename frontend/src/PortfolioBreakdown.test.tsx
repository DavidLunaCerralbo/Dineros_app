import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Breakdown } from './breakdownApi'
import { fetchBreakdown } from './breakdownApi'
import PortfolioBreakdown from './PortfolioBreakdown'

vi.mock('./breakdownApi', () => ({ fetchBreakdown: vi.fn() }))

const data: Breakdown = {
  total: 10000,
  pending: false,
  nodes: [
    {
      id: 'asset:EQUITY', level: 'asset', name: 'Renta variable', value: 8000, weight: 0.8, contributed: 6000, gain: 2000, gain_pct: 0.3333,
      positions: [],
      children: [
        {
          id: 'asset:EQUITY/type:STOCK', level: 'type', name: 'Acciones', value: 5000, weight: 0.5, contributed: 4000, gain: 1000, gain_pct: 0.25,
          positions: [],
          children: [
            {
              id: 'asset:EQUITY/type:STOCK/sector:utilities', level: 'sector', name: 'Utilities', value: 5000, weight: 0.5, contributed: 4000, gain: 1000, gain_pct: 0.25,
              positions: [],
              children: [
                {
                  id: 'asset:EQUITY/type:STOCK/sector:utilities/industry:regulated', level: 'industry', name: 'Utilities - Regulated Electric', value: 5000, weight: 0.5,
                  contributed: 4000, gain: 1000, gain_pct: 0.25, children: [],
                  positions: [{ id: 11, name: 'Iberdrola', share: 1, value: 5000 }],
                },
              ],
            },
          ],
        },
        {
          id: 'asset:EQUITY/type:ETF', level: 'type', name: 'ETFs', value: 3000, weight: 0.3, contributed: 2000, gain: 1000, gain_pct: 0.5,
          positions: [],
          children: [
            {
              id: 'asset:EQUITY/type:ETF/sector:technology', level: 'sector', name: 'Technology', value: 900, weight: 0.09, contributed: 600, gain: 300, gain_pct: 0.5,
              children: [],
              positions: [{ id: 12, name: 'MSCI World', share: 0.3, value: 900 }],
            },
          ],
        },
      ],
    },
    {
      id: 'asset:FIXED', level: 'asset', name: 'Renta fija', value: 2000, weight: 0.2, contributed: 2000, gain: 0, gain_pct: null,
      positions: [], children: [],
    },
  ],
}

beforeEach(() => {
  vi.mocked(fetchBreakdown).mockReset()
  vi.mocked(fetchBreakdown).mockResolvedValue(data)
})

describe('Reparto de la cartera', () => {
  it('paints_first_level_with_value_weight_contributed_and_gain', async () => {
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    const row = (await screen.findByRole('button', { name: /Renta variable/ })).closest('tr')!
    expect(row).toHaveTextContent('8.000,00 €')
    expect(row).toHaveTextContent('80,0 %')
    expect(row).toHaveTextContent('6.000,00 €')
    expect(row).toHaveTextContent('+2.000,00 €')
    expect(row).toHaveTextContent('+33,3 %')
    expect(row.querySelector('.bd-bar')).not.toBeNull()
    expect(screen.getByRole('button', { name: /Renta fija/ })).toBeInTheDocument()
  })

  it('expands_down_to_industries_and_positions', async () => {
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    expect(screen.queryByText('Acciones')).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: /Renta variable/ }))
    await userEvent.click(screen.getByRole('button', { name: /Acciones/ }))
    await userEvent.click(screen.getByRole('button', { name: /Utilities$/ }))
    const industry = screen.getByRole('button', { name: /Utilities - Regulated Electric/ })
    expect(industry).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(industry)
    expect(industry).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /Iberdrola/ })).toBeInTheDocument()
  })

  it('shows_the_share_of_a_split_etf', async () => {
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /Renta variable/ }))
    await userEvent.click(screen.getByRole('button', { name: /ETFs/ }))
    await userEvent.click(screen.getByRole('button', { name: /Technology/ }))
    const pos = screen.getByRole('button', { name: /MSCI World/ }).closest('tr')!
    expect(pos).toHaveTextContent('30 %')
  })

  it('clicking_a_position_opens_it', async () => {
    const open = vi.fn()
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={open} />)
    await userEvent.click(await screen.findByRole('button', { name: /Renta variable/ }))
    await userEvent.click(screen.getByRole('button', { name: /ETFs/ }))
    await userEvent.click(screen.getByRole('button', { name: /Technology/ }))
    await userEvent.click(screen.getByRole('button', { name: /MSCI World/ }))
    expect(open).toHaveBeenCalledWith(12)
  })

  it('shows_pending_notice', async () => {
    vi.mocked(fetchBreakdown).mockResolvedValue({ ...data, pending: true })
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    expect(await screen.findByText('Leyendo sectores de Yahoo…')).toBeInTheDocument()
  })

  it('no_pending_notice_when_ready', async () => {
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    await screen.findByRole('button', { name: /Renta variable/ })
    expect(screen.queryByText('Leyendo sectores de Yahoo…')).not.toBeInTheDocument()
  })

  it('null_gain_shows_a_dash', async () => {
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    const row = (await screen.findByRole('button', { name: /Renta fija/ })).closest('tr')!
    expect(row.querySelector('.bd-gain')).toHaveTextContent('—')
    expect(row.querySelector('.bd-gain')).not.toHaveTextContent('0,00')
  })

  it('reloads_when_reloadKey_changes', async () => {
    const { rerender } = render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    await screen.findByRole('button', { name: /Renta variable/ })
    rerender(<PortfolioBreakdown reloadKey={1} onOpenPosition={() => {}} />)
    await waitFor(() => expect(fetchBreakdown).toHaveBeenCalledTimes(2))
  })

  it('shows_an_error_with_retry', async () => {
    vi.mocked(fetchBreakdown).mockRejectedValueOnce(new Error('caído'))
    render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('caído')
    await userEvent.click(screen.getByRole('button', { name: 'vuelve a intentarlo' }))
    expect(await screen.findByRole('button', { name: /Renta variable/ })).toBeInTheDocument()
  })

  describe('con el reparto pendiente', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('vuelve a pedirlo cada pocos segundos y pinta el segundo resultado', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.mocked(fetchBreakdown).mockResolvedValueOnce({ ...data, pending: true }).mockResolvedValue({ ...data, pending: false, total: 12345 })
      render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
      expect(await screen.findByText(/Leyendo sectores/)).toBeInTheDocument()
      expect(fetchBreakdown).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5100)
      })
      expect(fetchBreakdown).toHaveBeenCalledTimes(2)
      await waitFor(() => expect(screen.queryByText(/Leyendo sectores/)).toBeNull())
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20000)
      })
      expect(fetchBreakdown).toHaveBeenCalledTimes(2)
    })

    it('deja de pedirlo al desmontarse', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      vi.mocked(fetchBreakdown).mockResolvedValue({ ...data, pending: true })
      const { unmount } = render(<PortfolioBreakdown reloadKey={0} onOpenPosition={() => {}} />)
      await screen.findByText(/Leyendo sectores/)
      unmount()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20000)
      })
      expect(fetchBreakdown).toHaveBeenCalledTimes(1)
    })
  })
})
