import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HistoryPoint } from './api'
import IndicatorPane from './IndicatorPane'

function pt(date: string, over: Partial<HistoryPoint> = {}): HistoryPoint {
  return {
    date,
    open: null,
    high: null,
    low: null,
    close: 10,
    ma50: null,
    ma200: null,
    rel: 100,
    bench_rel: null,
    volume: 1000,
    bb_upper: null,
    bb_mid: null,
    bb_lower: null,
    rsi: 50,
    macd: 0.5,
    macd_signal: 0.3,
    macd_hist: 0.2,
    ...over,
  }
}

const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  )
})

describe('IndicatorPane', () => {
  it('rsi_draws_30_and_70_guides', () => {
    const points = dates.map((d, i) => pt(d, { rsi: 40 + i * 5 }))
    const { container } = render(<IndicatorPane dates={dates} kind="rsi" points={points} label="RSI" />)
    expect(container.querySelector('[data-guide="30"]')).not.toBeNull()
    expect(container.querySelector('[data-guide="70"]')).not.toBeNull()
    expect(container.querySelector('path[data-line="rsi"]')).not.toBeNull()
  })

  it('el RSI intradía dice «de 14 velas»', () => {
    const { getByRole } = render(<IndicatorPane dates={dates} kind="rsi" points={dates.map((d) => pt(d))} label="RSI" barUnit="velas" />)
    expect(getByRole('img', { name: 'RSI de 14 velas, de 0 a 100, con guías en 30 y 70' })).toBeInTheDocument()
  })

  it('el RSI dice «de 14 sesiones» por defecto', () => {
    const { getByRole } = render(<IndicatorPane dates={dates} kind="rsi" points={dates.map((d) => pt(d))} label="RSI" />)
    expect(getByRole('img', { name: 'RSI de 14 sesiones, de 0 a 100, con guías en 30 y 70' })).toBeInTheDocument()
  })

  it('macd_hist_bars_colored_by_sign', () => {
    const points = [
      pt(dates[0], { macd_hist: 0.4 }),
      pt(dates[1], { macd_hist: -0.3 }),
      pt(dates[2], { macd_hist: 0 }),
      pt(dates[3], { macd_hist: null }),
    ]
    const { container } = render(<IndicatorPane dates={dates} kind="macd" points={points} label="MACD" />)
    const bars = container.querySelectorAll('rect[data-bar]')
    expect(bars).toHaveLength(3)
    expect(bars[0].getAttribute('fill')).toBe('var(--up)')
    expect(bars[1].getAttribute('fill')).toBe('var(--down)')
    expect(bars[2].getAttribute('fill')).toBe('var(--up)')
  })

  it('volume_pane_survives_null_volume', () => {
    const points = [pt(dates[0], { volume: null }), pt(dates[1], { volume: 500 }), pt(dates[2], { volume: null }), pt(dates[3], { volume: 900 })]
    const { container } = render(<IndicatorPane dates={dates} kind="volume" points={points} label="Volumen" />)
    expect(container.querySelectorAll('rect[data-bar]')).toHaveLength(2)
  })

  it('title_stays_inside_the_svg_when_narrow', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        cb: ResizeObserverCallback
        constructor(cb: ResizeObserverCallback) {
          this.cb = cb
        }
        observe() {
          this.cb([{ contentRect: { width: 400 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        disconnect() {}
        unobserve() {}
      },
    )
    const { container } = render(<IndicatorPane dates={dates} kind="rsi" points={dates.map((d) => pt(d))} label="RSI" />)
    const title = container.querySelector('text.pane-title')!
    expect(title.textContent).toBe('RSI')
    // el margen derecho es de 12 px: el título tiene que empezar dentro del área de dibujo
    expect(Number(title.getAttribute('x'))).toBeLessThan(400 - 12 - 20)
  })

  it('macd_zero_tick_not_repeated', () => {
    const points = dates.map((d) => pt(d, { macd: 0.5, macd_signal: 0.3, macd_hist: 0.2 }))
    const { container } = render(<IndicatorPane dates={dates} kind="macd" points={points} label="MACD" />)
    const zeros = Array.from(container.querySelectorAll('text.axis')).filter((t) => t.textContent === '0')
    expect(zeros).toHaveLength(1)
  })

  it('narrow_title_above_plot', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        cb: ResizeObserverCallback
        constructor(cb: ResizeObserverCallback) {
          this.cb = cb
        }
        observe() {
          this.cb([{ contentRect: { width: 400 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        disconnect() {}
        unobserve() {}
      },
    )
    const { container } = render(<IndicatorPane dates={dates} kind="rsi" points={dates.map((d) => pt(d))} label="RSI" />)
    const titleY = Number(container.querySelector('text.pane-title')!.getAttribute('y'))
    const ys = Array.from(container.querySelectorAll('line')).map((l) => Number(l.getAttribute('y1')))
    expect(titleY).toBeLessThan(Math.min(...ys))
  })

  it('uses_the_margins_it_is_given', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        cb: ResizeObserverCallback
        constructor(cb: ResizeObserverCallback) {
          this.cb = cb
        }
        observe() {
          this.cb([{ contentRect: { width: 400 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        disconnect() {}
        unobserve() {}
      },
    )
    const { container } = render(<IndicatorPane dates={dates} kind="rsi" points={dates.map((d) => pt(d))} label="RSI" margins={{ left: 48, right: 80 }} />)
    const grid = container.querySelector('line.grid')!
    expect(Number(grid.getAttribute('x1'))).toBe(48)
    expect(Number(grid.getAttribute('x2'))).toBe(400 - 80)
  })

  it('aria_label_is_a_sentence', () => {
    const { container } = render(<IndicatorPane dates={dates} kind="rsi" points={dates.map((d) => pt(d))} label="RSI" />)
    expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('RSI de 14 sesiones, de 0 a 100, con guías en 30 y 70')
  })
})
