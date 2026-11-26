import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LineChart from './LineChart'
import { M } from './LineChart.helpers'

const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05']
const series = [{ id: 'a', label: 'A', color: 'var(--series-1)', values: [1, 2, 3, 4, 5] }]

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

describe('LineChart muchos puntos', () => {
  it('pinta 300.000 puntos con franja sin lanzar', () => {
    const n = 300_000
    const many = Array.from({ length: n }, (_, i) => new Date(Date.UTC(2000, 0, 1) + i * 86_400_000).toISOString().slice(0, 10))
    const values = Array.from({ length: n }, (_, i) => 100 + (i % 50))
    const band = { low: values.map((v) => v - 5), high: values.map((v) => v + 5) }
    expect(() =>
      render(<LineChart dates={many} series={[{ id: 'a', label: 'A', color: 'var(--series-1)', values, band }]} format={(v) => String(v)} label="x" />),
    ).not.toThrow()
  })
})

describe('LineChart marcas', () => {
  it('draws_markers_inside_range', () => {
    const { container } = render(
      <LineChart
        dates={dates}
        series={series}
        format={(v) => String(v)}
        label="x"
        markers={[
          { date: '2026-10-02', label: 'Entrada', kind: 'entry' },
          { date: '2025-01-01', label: 'Salida', kind: 'exit' },
        ]}
      />,
    )
    expect(container.querySelector('[data-marker="Entrada"]')).not.toBeNull()
    // CR-7: una marca anterior al primer punto se dibuja en el primero
    const exit = container.querySelector('[data-marker="Salida"] line')
    expect(exit).not.toBeNull()
    expect(exit!.getAttribute('x1')).toBe(firstX())
  })

  it('draws_no_markers_without_prop', () => {
    const { container } = render(<LineChart dates={dates} series={series} format={(v) => String(v)} label="x" />)
    expect(container.querySelector('[data-marker]')).toBeNull()
  })
})

const lineX = (c: HTMLElement, name: string) => c.querySelector(`[data-marker="${name}"] line`)!.getAttribute('x1')
function firstX() {
  const { container } = render(
    <LineChart dates={dates} series={series} format={(v) => String(v)} label="x" markers={[{ date: dates[0], label: 'Ref', kind: 'entry' }]} />,
  )
  return lineX(container, 'Ref')
}

function mockMotion(reduce: boolean) {
  const original = window.matchMedia
  window.matchMedia = ((q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  return () => {
    window.matchMedia = original
  }
}

describe('LineChart trazado', () => {
  it('line_draws_in_once', () => {
    const restore = mockMotion(false)
    const mk = (d: string[]) => (
      <LineChart dates={d} series={[{ id: 'a', label: 'A', color: 'var(--series-1)', values: d.map((_, i) => i + 1) }]} format={(v) => String(v)} label="x" />
    )
    const { container, rerender } = render(mk(dates))
    const first = container.querySelector('path.is-drawing')
    expect(first).not.toBeNull()
    // Nuevas fechas (otro valor u otro rango): mismo trazado, sin volver a animarlo desde cero
    rerender(mk(dates.slice(1)))
    const second = container.querySelector('path.is-drawing')
    expect(second).toBe(first)
    restore()
  })

  it('line_static_with_reduced_motion', () => {
    const restore = mockMotion(true)
    const { container } = render(<LineChart dates={dates} series={series} format={(v) => String(v)} label="x" />)
    expect(container.querySelector('.is-drawing')).toBeNull()
    restore()
  })
})

describe('LineChart marcas y teclado', () => {
  it('marker_after_last_date_is_clamped_to_last_point', () => {
    const { container } = render(
      <LineChart
        dates={dates}
        series={series}
        format={(v) => String(v)}
        label="x"
        markers={[
          { date: '2026-12-31', label: 'Salida', kind: 'exit' },
          { date: dates[4], label: 'Ref', kind: 'entry' },
        ]}
      />,
    )
    expect(container.querySelector('[data-marker="Salida"]')).not.toBeNull()
    expect(lineX(container, 'Salida')).toBe(lineX(container, 'Ref'))
  })

  it('markers_in_alt_text', () => {
    render(
      <LineChart
        dates={dates}
        series={series}
        format={(v) => String(v)}
        label="Precio de X"
        markers={[
          { date: '2026-10-02', label: 'Entrada', kind: 'entry' },
          { date: '2026-10-04', label: 'Salida', kind: 'exit' },
        ]}
      />,
    )
    const alt = screen.getByRole('img').getAttribute('aria-label')!
    expect(alt).toContain('Precio de X')
    expect(alt).toContain('Entrada')
    expect(alt).toContain('Salida')
  })

  it('close_markers_do_not_overlap', () => {
    const many = Array.from({ length: 30 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`)
    const { container } = render(
      <LineChart
        dates={many}
        series={[{ id: 'a', label: 'A', color: 'var(--series-1)', values: many.map((_, i) => i) }]}
        format={(v) => String(v)}
        label="x"
        markers={[
          { date: '2026-10-10', label: 'Entrada', kind: 'entry' },
          { date: '2026-10-11', label: 'Salida', kind: 'exit' },
        ]}
      />,
    )
    const ys = ['Entrada', 'Salida'].map((n) => container.querySelector(`[data-marker="${n}"] text`)!.getAttribute('y'))
    expect(ys[0]).not.toBe(ys[1])
    const cls = ['Entrada', 'Salida'].map((n) => container.querySelector(`[data-marker="${n}"] text`)!.getAttribute('class'))
    expect(cls[0]).not.toBe(cls[1])
  })

  it('series_selectable_with_keyboard', () => {
    const onSeriesClick = vi.fn()
    render(<LineChart dates={dates} series={series} format={(v) => String(v)} label="x" onSeriesClick={onSeriesClick} selectedSeries="a" />)
    const btn = screen.getByRole('button', { name: 'A' })
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    btn.focus()
    fireEvent.keyDown(btn, { key: 'Enter' })
    fireEvent.click(btn) // el navegador convierte Enter en click sobre un botón
    expect(onSeriesClick).toHaveBeenCalledWith('a')
  })
})

describe('LineChart velas y marcas', () => {
  const candles = [
    { open: 1, high: 2, low: 0.5, close: 1.5 },
    { open: 2, high: 2.5, low: 1, close: 1.2 },
    { open: null, high: null, low: null, close: null },
    { open: 3, high: 9, low: 2.5, close: 3 },
    { open: 3, high: 4, low: 2, close: 3.5 },
  ]
  const fmt = (v: number) => String(v)
  const zone = { kind: 'zone', id: 'z1', low: 2, high: 3, role: 'support', strength: 1, badge: 'S', title: 'Soporte', priority: 2, edgePrice: 3 } as const
  const box = { kind: 'box', id: 'p1', start: '2026-10-02', end: '2026-10-04', low: 2, high: 4, number: 1, title: 'Doble suelo' } as const
  const level = { kind: 'level', id: 'p1-c', value: 4, start: '2026-10-02', badge: 'Conf.', title: 'Confirma', priority: 1, style: 'confirm' } as const
  const gap = { kind: 'gap', id: 'g1', date: '2026-10-03', low: 2, high: 3 } as const

  it('draws_candles_instead_of_close_line', () => {
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" candles={candles} />)
    const els = container.querySelectorAll('[data-candle]')
    expect(els.length).toBe(4)
    expect(els[0].classList.contains('is-up')).toBe(true)
    expect(els[1].classList.contains('is-down')).toBe(true)
    expect(container.querySelector('path.is-drawing')).toBeNull()
  })

  it('draws_overlays', () => {
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" overlays={[zone, box, level, gap]} />)
    for (const id of ['z1', 'p1', 'p1-c', 'g1']) expect(container.querySelectorAll(`[data-overlay="${id}"]`).length).toBe(1)
  })

  it('skips_overlays_outside_window', () => {
    const old = { ...box, id: 'old', start: '2025-01-01', end: '2025-02-01' }
    const late = { ...gap, id: 'late', date: '2027-01-01' }
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" overlays={[old, late, zone]} />)
    expect(container.querySelector('[data-overlay="old"]')).toBeNull()
    expect(container.querySelector('[data-overlay="late"]')).toBeNull()
    expect(container.querySelector('[data-overlay="z1"]')).not.toBeNull()
  })

  it('y_scale_covers_highs', () => {
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" candles={candles} height={320} />)
    const wick = container.querySelectorAll('[data-candle]')[3].querySelector('line')!
    const top = Math.min(Number(wick.getAttribute('y1')), Number(wick.getAttribute('y2')))
    expect(top).toBeGreaterThanOrEqual(12)
  })

  it('overlay_hover_reports_id', () => {
    const onOverlayHover = vi.fn()
    const { container, rerender } = render(<LineChart dates={dates} series={series} format={fmt} label="x" overlays={[zone]} onOverlayHover={onOverlayHover} />)
    const hit = container.querySelector('rect.hit')!
    // y(2,5) con la escala de la serie 1-5 en 320 px de alto
    fireEvent.pointerMove(hit, { clientX: 100, clientY: 292 - ((2.5 - 0.76) / 4.48) * 280 })
    expect(onOverlayHover).toHaveBeenCalledWith('z1')
    fireEvent.pointerLeave(hit)
    expect(onOverlayHover).toHaveBeenLastCalledWith(null)
    rerender(<LineChart dates={dates} series={series} format={fmt} label="x" overlays={[zone]} highlight="z1" />)
    expect(container.querySelector('[data-overlay="z1"]')!.classList.contains('is-highlight')).toBe(true)
  })

  it('highlighting_a_pattern_highlights_its_levels', () => {
    const lv = { ...level, id: 'p1:confirm' }
    const { container } = render(
      <LineChart dates={dates} series={series} format={fmt} label="x" overlays={[zone, box, lv]} highlight="p1" />,
    )
    expect(container.querySelector('[data-overlay="p1"]')!.classList.contains('is-highlight')).toBe(true)
    expect(container.querySelector('[data-overlay="p1:confirm"]')!.classList.contains('is-highlight')).toBe(true)
    expect(container.querySelector('[data-overlay="z1"]')!.classList.contains('is-highlight')).toBe(false)
  })

  it('hover_prefers_the_smaller_shape_over_a_full_width_zone', () => {
    // Zona 2-4 de todo el ancho con una caja (2,5-3,5) y un nivel (3,2) dentro
    const wide = { ...zone, low: 2, high: 4 }
    const inner = { ...box, low: 2.5, high: 3.5 }
    const lv = { ...level, id: 'p1:confirm', value: 3.2 }
    const onOverlayHover = vi.fn()
    const { container } = render(
      <LineChart dates={dates} series={series} format={fmt} label="x" overlays={[wide, inner, lv]} onOverlayHover={onOverlayHover} />,
    )
    const hit = container.querySelector('rect.hit')!
    // y(v) = 292 - (v - 0,76) / 4,48 * 280 ; x de la sesión i = 56 + i / 4 * 632
    const y = (v: number) => 292 - ((v - 0.76) / 4.48) * 280
    fireEvent.pointerMove(hit, { clientX: 372, clientY: y(2.7) })
    expect(onOverlayHover).toHaveBeenLastCalledWith('p1')
    fireEvent.pointerMove(hit, { clientX: 372, clientY: y(3.2) })
    expect(onOverlayHover).toHaveBeenLastCalledWith('p1:confirm')
    fireEvent.pointerMove(hit, { clientX: 100, clientY: y(3.8) })
    expect(onOverlayHover).toHaveBeenLastCalledWith('z1')
  })

  it('partial_candle_draws_flat_tick', () => {
    const full = { open: 1, high: 2, low: 0.5, close: 1.5 }
    const cs = [full, { open: null, high: null, low: null, close: 10 }, full, full, full]
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" candles={cs} />)
    const els = container.querySelectorAll('[data-candle]')
    expect(els.length).toBe(5)
    expect(els[1].classList.contains('is-flat')).toBe(true)
    const tick = els[1].querySelector('line')!
    expect(tick.getAttribute('y1')).toBe(tick.getAttribute('y2'))
    expect(tick.getAttribute('x1')).not.toBe(tick.getAttribute('x2'))
    expect(tick.getAttribute('stroke-width')).toBe('2')
  })

  it('up_candles_are_hollow_down_candles_filled', () => {
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" candles={candles} />)
    const els = container.querySelectorAll('[data-candle]')
    const up = els[0].querySelector('rect')!
    expect(up.getAttribute('fill')).toBe('none')
    expect(up.getAttribute('stroke')).toBe('var(--up)')
    expect(els[1].querySelector('rect')!.getAttribute('fill')).toBe('var(--down)')
  })

  it('hollow_candle_wick_does_not_cross_body', () => {
    const cs = dates.map(() => ({ open: 10, high: 13, low: 9, close: 12 }))
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" candles={cs} />)
    const g = container.querySelectorAll('[data-candle]')[0]
    const rect = g.querySelector('rect')!
    const top = Number(rect.getAttribute('y'))
    const bottom = top + Number(rect.getAttribute('height'))
    const lines = Array.from(g.querySelectorAll('line'))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) {
      const ys = [Number(l.getAttribute('y1')), Number(l.getAttribute('y2'))]
      const above = Math.max(...ys) <= top + 1e-6
      const below = Math.min(...ys) >= bottom - 1e-6
      expect(above || below).toBe(true)
    }
  })

  it('zone_border_differs_by_role', () => {
    const res = { ...zone, id: 'z2', role: 'resistance' } as const
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" overlays={[zone, res]} />)
    const sup = container.querySelector('[data-overlay="z1"] line')!
    const rs = container.querySelector('[data-overlay="z2"] line')!
    expect(sup.hasAttribute('stroke-dasharray')).toBe(false)
    expect(rs.hasAttribute('stroke-dasharray')).toBe(true)
  })

  it('falls_back_to_close_line_when_candles_have_no_ohlc', () => {
    const empty = dates.map((_, i) => ({ open: null, high: null, low: null, close: i + 1 }))
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" candles={empty} />)
    expect(container.querySelector('[data-candle]')).toBeNull()
    expect(container.querySelector('path[stroke="var(--series-1)"]')).not.toBeNull()
  })

  it('weekly_candles_in_two_years_keep_year_labels', () => {
    const weeks = Array.from({ length: 104 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i * 7)).toISOString().slice(0, 10))
    const vals = weeks.map((_, i) => 10 + i / 10)
    const { container } = render(
      <LineChart dates={weeks} series={[{ id: 'a', label: 'A', color: 'var(--series-1)', values: vals }]} format={fmt} label="x" />,
    )
    const texts = [...container.querySelectorAll('text.axis')].map((t) => t.textContent)
    expect(texts).toContain('2025')
  })
})

describe('LineChart eje X de rangos cortos', () => {
  const fmt = (v: number) => String(v)
  const draw = (ds: string[]) => {
    const { container } = render(
      <LineChart dates={ds} series={[{ id: 'a', label: 'A', color: 'var(--series-1)', values: ds.map((_, i) => 10 + i) }]} format={fmt} label="x" />,
    )
    return [...container.querySelectorAll('text.axis')].map((t) => t.textContent ?? '')
  }
  const bars = (day: string, n: number, step: number) =>
    Array.from({ length: n }, (_, k) => new Date(Date.parse(`${day}T14:30:00Z`) + k * step * 60_000).toISOString().slice(0, 16) + 'Z')

  it('one_session_labels_hours', () => {
    // Cierre de ayer y una sesión de 5 minutos
    const texts = draw(['2026-11-04T20:55Z', ...bars('2026-11-05', 78, 5)])
    expect(texts.filter((t) => /^\d\d:\d\d$/.test(t)).length).toBeGreaterThanOrEqual(3)
  })

  it('several_sessions_label_days', () => {
    const ds = ['2026-10-29T19:30Z', ...['2026-10-30', '2026-11-02', '2026-11-03'].flatMap((d) => bars(d, 13, 30))]
    const texts = draw(ds)
    expect(texts.some((t) => /lun/.test(t))).toBe(true)
    expect(texts.some((t) => /:/.test(t))).toBe(false)
  })

  it('one_month_labels_weeks', () => {
    const days = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 9, 6 + i)).toISOString().slice(0, 10))
    const texts = draw(days)
    expect(texts).toContain('12 oct')
  })
})

// Escala de la serie 1-5 en 320 px de alto (ancho 800): y(v) = 292 - (v - 0,76) / 4,48 * 280
const hitOf = (c: HTMLElement) => c.querySelector('rect.hit')!

describe('LineChart insignias del margen derecho', () => {
  const fmt2 = (v: number) => v.toFixed(2).replace('.', ',')
  const big = [10, 10.5, 11, 11.5, 12]
  const bigSeries = [{ id: 'a', label: 'A', color: 'var(--series-1)', values: big }]
  const zoneAt = (id: string, low: number, high: number, extra: object = {}) =>
    ({ kind: 'zone', id, low, high, role: 'support', strength: 1, badge: 'S', title: `Zona ${id}`, priority: 2, edgePrice: high, ...extra }) as const
  const box = { kind: 'box', id: 'p1', start: '2026-10-02', end: '2026-10-04', low: 10.4, high: 11.2, number: 1, title: 'Doble suelo' } as const
  const lvl = (id: string, value: number, priority = 1) =>
    ({ kind: 'level', id, value, start: '2026-10-02', badge: 'Conf.', title: id, priority, style: 'confirm' }) as const
  const narrowRO = () =>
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
  const badgeY = (c: HTMLElement) =>
    [...c.querySelectorAll('[data-badge]')].map((g) => ({ id: g.getAttribute('data-badge')!, y: Number(g.getAttribute('data-y')), text: g.textContent ?? '' }))

  it('no_text_inside_plot_area', () => {
    let rightM = M.right
    const { container } = render(
      <LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[zoneAt('z1', 10.2, 10.82), box, lvl('p1:confirm', 11.6)]} onMargins={(m) => (rightM = m.right)} />,
    )
    const iw = 800 - M.left - rightM
    const texts = [...container.querySelectorAll('text')].filter((t) => !t.classList.contains('axis') && !t.classList.contains('overlay-number'))
    expect(texts.length).toBeGreaterThan(0)
    for (const t of texts) {
      const x = Number(t.getAttribute('x'))
      expect(x < M.left || x >= M.left + iw, t.textContent ?? '').toBe(true)
    }
  })

  it('zone_badge_in_right_column', () => {
    let rightM = M.right
    const { container } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[zoneAt('z1', 10.2, 10.82)]} onMargins={(m) => (rightM = m.right)} />)
    const g = container.querySelector('[data-badge="z1"]')!
    expect(g).not.toBeNull()
    expect(g.querySelector('text')!.textContent).toBe('S 10,82')
    expect(Number(g.querySelector('rect')!.getAttribute('x'))).toBeGreaterThanOrEqual(M.left + (800 - M.left - rightM))
    expect(g.querySelector('title')!.textContent).toBe('Zona z1')
  })

  it('pattern_number_in_box', () => {
    const { container } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[box]} />)
    const t = container.querySelector('[data-overlay="p1"] text')!
    expect(t.textContent).toBe('1')
    expect(t.getAttribute('paint-order')).toBe('stroke')
  })

  it('offscale_zone_badge_on_edge', () => {
    const above = zoneAt('z1', 14, 14.4, { role: 'resistance', badge: 'R', edgePrice: 14.2 })
    const { container, rerender } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[above]} />)
    const g = container.querySelector('[data-badge="z1"]')!
    expect(g.querySelector('text')!.textContent).toBe('R 14,20 ↑')
    expect(Number(g.getAttribute('data-y'))).toBeCloseTo(M.top + 10, 5)
    expect(container.querySelector('[data-overlay="z1"]')).toBeNull()
    const inside = zoneAt('z1', 11.2, 11.6, { role: 'resistance', badge: 'R', edgePrice: 11.2 })
    rerender(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[inside]} />)
    expect(container.querySelector('[data-badge="z1"] text')!.textContent).toBe('R 11,20')
  })

  it('badges_never_overlap_in_short_chart', () => {
    const three = [
      { id: 'close', label: 'Precio', badge: 'Precio', priority: 0, color: 'var(--series-1)', values: big },
      { id: 'ma50', label: 'Media 50', badge: 'M50', priority: 3, color: 'var(--series-2)', values: big.map((v) => v - 0.1) },
      { id: 'ma200', label: 'Media 200', badge: 'M200', priority: 3, color: 'var(--series-3)', values: big.map((v) => v - 0.2) },
    ]
    const zones = [0, 1, 2, 3, 4, 5].map((k) => zoneAt(`z${k}`, 10.5 + k * 0.2, 10.6 + k * 0.2, { priority: k < 2 ? 2 : 4 }))
    const levels = [0, 1, 2, 3].map((k) => lvl(`l${k}`, 10.9 + k * 0.05, k < 2 ? 1 : 5))
    const { container } = render(<LineChart dates={dates} series={three} format={fmt2} label="x" height={200} overlays={[...zones, ...levels]} />)
    const bs = badgeY(container).sort((a, b) => a.y - b.y)
    expect(bs.length).toBeGreaterThan(3)
    expect(bs.length).toBeLessThan(13)
    for (let k = 1; k < bs.length; k++) expect(bs[k].y - bs[k - 1].y, `${bs[k - 1].text} / ${bs[k].text}`).toBeGreaterThanOrEqual(16)
    expect(bs.some((b) => b.text.startsWith('Precio'))).toBe(true)
  })

  it('guide_when_displaced', () => {
    const one = zoneAt('z1', 10.2, 10.82)
    const { container, rerender } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[one]} />)
    expect(container.querySelector('[data-guide]')).toBeNull()
    const two = zoneAt('z2', 10.3, 10.83)
    rerender(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[one, two]} />)
    expect(container.querySelectorAll('[data-guide]').length).toBeGreaterThanOrEqual(1)
  })

  it('price_zone_neutral_without_badge', () => {
    const zp = zoneAt('zp', 10.6, 10.8, { role: 'price', badge: null, priority: 4 })
    const { container } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[zp]} />)
    const rect = container.querySelector('[data-overlay="zp"] rect')!
    expect(rect.getAttribute('fill')).toBe('var(--muted)')
    expect(container.querySelector('[data-badge="zp"]')).toBeNull()
  })

  it('narrow_shows_only_figures', () => {
    narrowRO()
    const { container } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[zoneAt('z1', 10.2, 10.82), zoneAt('z2', 10.9, 11, { priority: 4 })]} />)
    expect(container.querySelector('[data-badge="z1"] text')!.textContent).toBe('10,82')
    expect(container.querySelector('[data-badge="z2"]')).toBeNull()
  })

  const fmtBig = (v: number) => v.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' })
  const thousands = [{ id: 'a', label: 'A', color: 'var(--series-1)', values: [1000, 1100, 1200, 1234.56, 1300] }]
  // Sin getBBox (jsdom) manda la estimación por carácter: el fondo cubre el texto y cabe en el SVG
  const expectRectsFit = (container: HTMLElement, svgWidth: number, perChar: number, pad: number) => {
    const withRect = [...container.querySelectorAll('[data-badge]')].filter((g) => g.querySelector('rect'))
    expect(withRect.length).toBeGreaterThan(0)
    for (const g of withRect) {
      const rect = g.querySelector('rect')!
      const text = g.querySelector('text')!.textContent ?? ''
      const x = Number(rect.getAttribute('x'))
      const w = Number(rect.getAttribute('width'))
      expect(w, text).toBeGreaterThanOrEqual(perChar * text.length + pad - 1e-6)
      expect(x + w, text).toBeLessThanOrEqual(svgWidth)
    }
  }

  it('wide_badge_background_covers_long_text', () => {
    const { container } = render(<LineChart dates={dates} series={thousands} format={fmtBig} label="x" overlays={[lvl('p1:confirm', 1250)]} />)
    expect(container.querySelector('[data-badge="p1:confirm"] text')!.textContent).toBe('Conf. 1.250,00')
    const long = { ...lvl('p2:confirm', 1150), badge: 'Rupt. sup.' } as const
    const r = render(<LineChart dates={dates} series={thousands} format={fmtBig} label="x" overlays={[long]} />)
    expect(r.container.querySelector('[data-badge="p2:confirm"] text')!.textContent).toBe('Rupt. sup. 1.150,00')
    expectRectsFit(r.container, 800, 6.2, 12)
  })

  it('narrow_badge_background_covers_long_figure', () => {
    narrowRO()
    const up = zoneAt('z1', 20000, 21000, { role: 'resistance', badge: 'R', edgePrice: 12345.67 })
    const { container } = render(<LineChart dates={dates} series={thousands} format={fmtBig} label="x" overlays={[up]} />)
    expect(container.querySelector('[data-badge="z1"] text')!.textContent).toBe('12.345,67 ↑')
    expectRectsFit(container, 400, 5.6, 8)
  })

  it('narrow_shows_badge_of_highlighted_element', () => {
    narrowRO()
    const weak = zoneAt('z2', 10.9, 11, { priority: 4 })
    const { container, rerender } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[zoneAt('z1', 10.2, 10.82), weak]} />)
    expect(container.querySelector('[data-badge="z2"]')).toBeNull()
    rerender(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[zoneAt('z1', 10.2, 10.82), weak]} highlight="z2" />)
    expect(container.querySelector('[data-badge="z2"] text')!.textContent).toBe('11,00')
  })

  it('highlighted_zone_border_is_opaque', () => {
    const z1 = zoneAt('z1', 10.2, 10.82)
    const z2 = zoneAt('z2', 11.2, 11.6)
    const op = (c: HTMLElement, id: string) => c.querySelector(`[data-overlay="${id}"] line`)!.getAttribute('stroke-opacity')
    const { container, rerender } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[z1, z2]} highlight="z1" />)
    expect(op(container, 'z1')).toBe('1')
    expect(op(container, 'z2')).toBe('0.4')
    rerender(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[z1, z2]} />)
    expect(op(container, 'z1')).toBe('0.8')
  })

  it('band_opacity_follows_strength_with_floor', () => {
    const weak = zoneAt('w', 10.2, 10.4, { strength: 0 })
    const strong = zoneAt('s', 11.2, 11.4, { strength: 1 })
    const { container } = render(<LineChart dates={dates} series={bigSeries} format={fmt2} label="x" overlays={[weak, strong]} />)
    const fo = (id: string) => Number(container.querySelector(`[data-overlay="${id}"] rect`)!.getAttribute('fill-opacity'))
    expect(fo('w')).toBeCloseTo(0.03, 5)
    expect(fo('s')).toBeCloseTo(0.07, 5)
  })
})

describe('LineChart velas parciales y tooltip', () => {
  const fmt2 = (v: number) => v.toFixed(2).replace('.', ',')
  const full = { open: 10, high: 13, low: 9, close: 12 }

  it('candle_without_open_keeps_its_range', () => {
    const cs = [full, { open: null, high: 12, low: 8, close: 10 }, full, full, full]
    const { container } = render(<LineChart dates={dates} series={series} format={fmt2} label="x" candles={cs} />)
    const g = container.querySelectorAll('[data-candle]')[1]
    // Escala: mínimo 1 (serie), máximo 13; relleno del 6 %
    const lo = 1 - 12 * 0.06
    const hi = 13 + 12 * 0.06
    const y = (v: number) => 12 + 280 - ((v - lo) / (hi - lo)) * 280
    const lines = g.querySelectorAll('line')
    expect(lines.length).toBe(2)
    const wick = lines[0]
    expect(wick.getAttribute('x1')).toBe(wick.getAttribute('x2'))
    expect(Number(wick.getAttribute('y1'))).toBeCloseTo(y(12), 5)
    expect(Number(wick.getAttribute('y2'))).toBeCloseTo(y(8), 5)
    const tick = lines[1]
    expect(Number(tick.getAttribute('y1'))).toBeCloseTo(y(10), 5)
    expect(Number(tick.getAttribute('y2'))).toBeCloseTo(y(10), 5)
    expect(tick.getAttribute('stroke-width')).toBe('2')
  })

  it('tooltip_full_ohlc_labels', () => {
    const cs = [{ open: 1, high: 2, low: 0.5, close: 1.5 }, full, full, full, full]
    const { container } = render(<LineChart dates={dates} series={series} format={fmt2} label="x" candles={cs} />)
    fireEvent.pointerMove(hitOf(container), { clientX: 56, clientY: 100 })
    const text = container.querySelector('.tip-ohlc')!.textContent!
    expect(text).toContain('Máximo 2,00')
    expect(text).toContain('Mínimo 0,50')
  })

  it('tooltip_partial_candle_shows_ohl', () => {
    const cs = [{ open: 1, high: 2, low: 0.5, close: null }, full, full, full, full]
    const { container } = render(<LineChart dates={dates} series={series} format={fmt2} label="x" candles={cs} />)
    fireEvent.pointerMove(hitOf(container), { clientX: 56, clientY: 100 })
    expect(container.querySelector('.tip-ohlc')!.textContent).toBe('Apertura 1,00 · Máximo 2,00 · Mínimo 0,50 · Cierre —')
  })

  it('tooltip_shows_ohlc_with_candles', () => {
    const cs = [{ open: 1, high: 2, low: 0.5, close: 1.5 }, full, full, full, full]
    const s = [{ id: 'a', label: 'Precio', color: 'var(--series-1)', values: [1, 2, 3, 4, 5] }]
    const { container, rerender } = render(<LineChart dates={dates} series={s} format={fmt2} label="x" candles={cs} />)
    fireEvent.pointerMove(hitOf(container), { clientX: 56, clientY: 100 })
    expect(container.querySelector('.tip-ohlc')!.textContent).toBe('Apertura 1,00 · Máximo 2,00 · Mínimo 0,50 · Cierre 1,50')
    expect(container.querySelector('.tooltip')!.textContent).not.toContain('Precio')
    rerender(<LineChart dates={dates} series={s} format={fmt2} label="x" />)
    expect(container.querySelector('.tip-ohlc')).toBeNull()
    expect(container.querySelector('.tooltip')!.textContent).toContain('Precio')
  })
})

describe('LineChart puntero y fechas', () => {
  const fmt = (v: number) => String(v)

  it('touch_ya_no_fija_el_punto', () => {
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" />)
    fireEvent.pointerDown(hitOf(container), { pointerType: 'touch', clientX: 200, clientY: 100 })
    expect(container.querySelector('.tooltip')).toBeNull()
  })

  it('mouse_leave_clears_tooltip', () => {
    const { container } = render(<LineChart dates={dates} series={series} format={fmt} label="x" />)
    const hit = hitOf(container)
    fireEvent.pointerMove(hit, { pointerType: 'mouse', clientX: 200, clientY: 100 })
    expect(container.querySelector('.tooltip')).not.toBeNull()
    fireEvent.pointerLeave(hit, { pointerType: 'mouse' })
    expect(container.querySelector('.tooltip')).toBeNull()
  })

  it('tooltip_date_ignores_local_timezone', () => {
    const d = ['2026-03-02', '2026-03-03', '2026-03-04']
    const { container } = render(
      <LineChart dates={d} series={[{ id: 'a', label: 'A', color: 'var(--series-1)', values: [1, 2, 3] }]} format={fmt} label="x" />,
    )
    fireEvent.pointerMove(hitOf(container), { clientX: 56, clientY: 100 })
    expect(container.querySelector('.tip-date')!.textContent).toBe('2 mar 2026')
  })
})

describe('LineChart etiquetas de niveles (tarea 5)', () => {
  const fmt2 = (v: number) => v.toFixed(2).replace('.', ',')
  const vals = [200, 205, 210, 215, 220]
  const one = [{ id: 'a', label: 'A', color: 'var(--series-1)', values: vals }]
  const zone = { kind: 'zone', id: 'z1', low: 216.4, high: 218, role: 'resistance', strength: 1, badge: 'R1', title: 'Resistencia', priority: 2, edgePrice: 216.4 } as const

  it('zone_badge_shows_number_and_edge_price', () => {
    const { container } = render(<LineChart dates={dates} series={one} format={fmt2} label="x" overlays={[zone]} />)
    expect(container.querySelector('[data-badge="z1"] text')!.textContent).toBe('R1 216,40')
  })

  it('badges_are_at_least_20px_tall_with_11px_text', () => {
    const { container } = render(<LineChart dates={dates} series={one} format={fmt2} label="x" overlays={[zone]} />)
    const g = container.querySelector('[data-badge="z1"]')!
    expect(Number(g.querySelector('rect')!.getAttribute('height'))).toBeGreaterThanOrEqual(20)
    expect(g.querySelector('text')!.getAttribute('font-size')).toBe('11')
  })

  it('right_margin_follows_series_labels_without_analysis', () => {
    const seen: { left: number; right: number }[] = []
    render(<LineChart dates={dates} series={one} format={fmt2} label="x" onMargins={(m) => seen.push(m)} />)
    const right = seen[seen.length - 1].right
    expect(right).not.toBe(112)
    expect(right).toBeLessThan(100)
    expect(right).toBeGreaterThan(20)
  })

  it('narrow_right_margin_is_not_fixed_56', () => {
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
    const seen: { left: number; right: number }[] = []
    render(<LineChart dates={dates} series={one} format={fmt2} label="x" onMargins={(m) => seen.push(m)} />)
    expect(seen[seen.length - 1].right).not.toBe(56)
  })

  it('zone_band_does_not_cover_candles', () => {
    const { container } = render(<LineChart dates={dates} series={one} format={fmt2} label="x" overlays={[zone]} />)
    const band = container.querySelector('[data-overlay="z1"] rect')!
    expect(Number(band.getAttribute('fill-opacity'))).toBeLessThanOrEqual(0.08)
  })

  it('band_paints_filled_path_in_series_color_with_low_opacity', () => {
    const withBand = [{ ...one[0], band: { low: [0, 1, 2, null, 4], high: [2, 3, 4, null, 6] } }]
    const { container } = render(<LineChart dates={dates} series={withBand} format={fmt2} label="x" />)
    const band = container.querySelector('path[data-band="a"]')!
    expect(band).not.toBeNull()
    expect(band.getAttribute('fill')).toBe('var(--series-1)')
    expect(Number(band.getAttribute('fill-opacity'))).toBeLessThanOrEqual(0.2)
    expect(band.getAttribute('d')!.match(/M/g)!.length).toBe(2)
    expect(container.querySelector('[data-badge="a"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-badge]').length).toBe(1)
  })

  it('without_band_draws_no_band_path', () => {
    const { container } = render(<LineChart dates={dates} series={one} format={fmt2} label="x" />)
    expect(container.querySelector('path[data-band]')).toBeNull()
  })
})

describe('LineChart marca de evento', () => {
  it('marker event dibuja línea vertical con etiqueta', () => {
    const { container } = render(
      <LineChart dates={dates} series={series} format={(v) => String(v)} label="x" markers={[{ date: dates[3], label: 'R · resultados jue 12', kind: 'event' }]} />,
    )
    const g = container.querySelector('[data-marker="R · resultados jue 12"]')!
    expect(g).not.toBeNull()
    expect(g.getAttribute('data-kind')).toBe('event')
    const line = g.querySelector('line.marker-event')!
    expect(line.getAttribute('x1')).toBe(line.getAttribute('x2'))
    expect(g.querySelector('text.marker-event')!.textContent).toBe('R · resultados jue 12')
  })
})
