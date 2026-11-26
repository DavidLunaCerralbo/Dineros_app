import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Analysis } from './analysisApi'
import AnalysisPanel from './AnalysisPanel'
import { fmtMoney, shortMonthYear } from './format'
import type { Evidence, EvidenceCondition } from './evidenceApi'

const ev = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('./evidenceApi', async (orig) => ({ ...(await orig<typeof import('./evidenceApi')>()), useEvidence: () => ev.value }))

export const analysis: Analysis = {
  symbol: 'BBVA.MC',
  currency: 'EUR',
  as_of: '2026-11-04',
  benchmark: { symbol: '^IBEX', name: 'IBEX 35' },
  summary: {
    price: 9.2,
    momentum_12_1: 0.18,
    last_month: -0.02,
    ma200: 8.6,
    dist_ma200: 0.07,
    high_52w: 9.9,
    dist_high_52w: -0.07,
    volatility: 0.24,
    volatility_pct: 0.3,
    volatility_level: 'baja',
    atr_pct: 0.021,
    drawdown: -0.07,
    max_drawdown: -0.38,
    max_drawdown_date: '2020-03-16',
    days_below_high: 34,
    beta: 1.2,
    rel_strength_12m: 0.05,
    rel_volume: 2.3,
    ath: null,
    ath_date: null,
    history_from: null,
  },
  zones: [{ id: 'z1', role: 'support', low: 8.05, high: 8.15, touches: 4, strength: 1, last_touch: '2026-03-12', flipped: false, broken_at: null, extreme: null, distance_atr: 1.4 }],
  price_zone: null,
  patterns: [
    { id: 'p1', type: 'double_bottom', label: 'Doble suelo', start: '2026-06-02', end: '2026-09-20', low: 7.9, high: 8.95, status: 'sin confirmar', status_date: null, broke: null, confirm: 8.95, invalidate: 7.9 },
  ],
  gaps: [{ id: 'g1', date: '2026-10-12', direction: 'up', low: 8.6, high: 8.8 }],
}

const nulls: Analysis = {
  ...analysis,
  summary: Object.fromEntries(Object.keys(analysis.summary).map((k) => [k, null])) as unknown as Analysis['summary'],
  zones: [],
  patterns: [],
  gaps: [],
}

const zone = (id: string, role: 'support' | 'resistance', low: number, high: number, touches = 3) => ({
  id,
  role,
  low,
  high,
  touches,
  strength: 1,
  last_touch: '2026-03-12',
  broken_at: null,
  flipped: false,
  extreme: null,
  distance_atr: 1.4,
})

const full: Analysis = {
  ...analysis,
  summary: { ...analysis.summary, price: 186.64 },
  currency: 'EUR',
  zones: [
    zone('r2', 'resistance', 204, 211, 2),
    zone('s2', 'support', 166, 172, 1),
    zone('r1', 'resistance', 192, 198, 5),
    zone('s1', 'support', 173, 179, 4),
  ],
}

const region = (name: string) => screen.getByRole('region', { name })

describe('AnalysisPanel', () => {
  it('panel_has_three_regions_in_order', () => {
    render(<AnalysisPanel data={full} />)
    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-labelledby') && document.getElementById(r.getAttribute('aria-labelledby')!)?.textContent)
    expect(regions).toEqual(['Patrones', 'Soportes', 'Resistencias'])
  })

  it('levels_are_rows_with_number_range_and_touches', () => {
    render(<AnalysisPanel data={full} />)
    const supports = within(region('Soportes')).getAllByRole('listitem')
    expect(supports).toHaveLength(2)
    expect(supports[0].textContent).toMatch(/^S1.*173,00–179,00\sEUR.*· 4 toques/)
    expect(supports[1].textContent).toMatch(/^S2.*166,00–172,00\sEUR.*· 1 toque\b/)
    const res = within(region('Resistencias')).getAllByRole('listitem')
    expect(res[0].textContent).toMatch(/^R1.*192,00–198,00\sEUR.*· 5 toques/)
    expect(res[1].textContent).toMatch(/^R2.*204,00–211,00\sEUR.*· 2 toques/)
  })

  it('price_zone_has_own_row_before_columns_without_number', () => {
    const price_zone = { id: 'zp' as const, touches: 3, low: 181, high: 186, extreme: null }
    const { container } = render(<AnalysisPanel data={{ ...full, price_zone }} />)
    const row = container.querySelector('.an-pricezone') as HTMLElement
    expect(row.textContent).toMatch(/El precio está .* zona tocada 3 veces/)
    expect(row.textContent).not.toMatch(/\b[SR]\d\b/)
    const cols = container.querySelector('.an-columns') as HTMLElement
    expect(row.compareDocumentPosition(cols) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(cols.contains(row)).toBe(false)
  })

  it('support_column_says_none_when_empty', () => {
    render(<AnalysisPanel data={{ ...full, zones: full.zones.filter((z) => z.role === 'resistance') }} />)
    expect(within(region('Soportes')).getByText('Sin soportes cercanos')).toBeTruthy()
    expect(within(region('Soportes')).queryAllByRole('listitem')).toHaveLength(0)
  })

  it('resistance_column_says_none_when_empty', () => {
    render(<AnalysisPanel data={{ ...full, zones: [] }} />)
    expect(within(region('Resistencias')).getByText('Sin resistencias cercanas')).toBeTruthy()
  })

  it('figure_sections_remain', () => {
    render(<AnalysisPanel data={full} />)
    const names = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(names).toEqual(['Patrones', 'Soportes', 'Resistencias', 'Tendencia', 'Posición', 'Riesgo', 'Mercado', 'Volumen'])
    for (const l of ['Momentum 12-1', 'Precio frente a su media', 'Frente al máximo de 52 semanas', 'Último mes', 'Volatilidad', 'ATR', 'Caída desde el máximo de 10 años', 'Caída máxima (10 años)', 'Sesiones bajo el máximo de 10 años', 'Beta', 'Fuerza relativa a 12 meses', 'Última sesión']) {
      expect(screen.getByText(l)).toBeTruthy()
    }
    expect(screen.getByText(/Datos al cierre del/)).toBeTruthy()
    expect(screen.getByText(/Describe la gráfica, no predice el precio\./)).toBeTruthy()
  })

  it('panel_shows_dash_for_nulls', () => {
    const { container } = render(<AnalysisPanel data={nulls} />)
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(10)
    expect(container.textContent).not.toMatch(/(^|[^\d,.])0([,.]0+)?\s?(%|×)/)
    expect(container.textContent).not.toMatch(/×\s?0/)
  })

  it('panel_names_benchmark', () => {
    render(<AnalysisPanel data={analysis} />)
    expect(screen.getByText(/frente al IBEX 35/)).toBeTruthy()
    expect(screen.getByText(/no incluye dividendos/)).toBeTruthy()
  })

  it('panel_no_patterns_text', () => {
    render(<AnalysisPanel data={{ ...analysis, patterns: [], gaps: [] }} />)
    expect(within(region('Patrones')).getByText('Sin patrones claros en los últimos meses')).toBeTruthy()
  })

  it('hover_on_level_row_reports_zone_id', async () => {
    const onHover = vi.fn()
    render(<AnalysisPanel data={full} onHover={onHover} />)
    const row = within(region('Soportes')).getAllByRole('listitem')[0]
    await userEvent.hover(row)
    expect(onHover).toHaveBeenCalledWith('s1')
    await userEvent.unhover(row)
    expect(onHover).toHaveBeenLastCalledWith(null)
  })

  it('hover_on_pattern_and_price_zone_reports_id', async () => {
    const onHover = vi.fn()
    const price_zone = { id: 'zp' as const, touches: 3, low: 181, high: 186, extreme: null }
    const { container } = render(<AnalysisPanel data={{ ...full, price_zone }} onHover={onHover} />)
    await userEvent.hover(screen.getByText(/Doble suelo sin confirmar/))
    expect(onHover).toHaveBeenCalledWith('p1')
    await userEvent.hover(container.querySelector('.an-pricezone') as HTMLElement)
    expect(onHover).toHaveBeenCalledWith('zp')
  })

  it('highlight_marks_row', () => {
    render(<AnalysisPanel data={full} highlight="r1" />)
    expect(within(region('Resistencias')).getAllByRole('listitem')[0].className).toMatch(/is-highlight/)
  })

  it('rows_are_not_focusable', () => {
    const { container } = render(<AnalysisPanel data={full} />)
    const items = container.querySelectorAll('.an-columns li')
    expect(items.length).toBeGreaterThan(0)
    items.forEach((li) => expect(li.hasAttribute('tabindex')).toBe(false))
  })

  it('pattern_and_gap_phrases_use_currency', () => {
    render(<AnalysisPanel data={analysis} />)
    expect(screen.getByText(/1 · Doble suelo sin confirmar: confirma en 8,95.*se anula bajo 7,90/)).toBeTruthy()
    expect(within(region('Patrones')).getByText('Hueco al alza sin cerrar del 12 oct.')).toBeTruthy()
  })

  it('gap_phrase_adds_year_when_not_current', () => {
    const old = { id: 'g1', date: '2025-03-12', direction: 'down' as const, low: 8.6, high: 8.8, sessions_ago: 160 }
    render(<AnalysisPanel data={{ ...analysis, gaps: [old] }} />)
    expect(within(region('Patrones')).getByText('Hueco a la baja sin cerrar del 12 mar. 2025')).toBeTruthy()
  })

  it('level_row_shows_break_date', () => {
    const z = { ...zone('z8', 'support', 8.05, 8.15, 5), flipped: true, broken_at: '2026-03-20' }
    render(<AnalysisPanel data={{ ...analysis, zones: [z] }} />)
    expect(within(region('Soportes')).getByRole('listitem').textContent).toMatch(/antes resistencia \(rota en mar\. 2026\)/)
  })

  it('level_row_shows_extreme_and_flipped_notes', () => {
    const z = { ...zone('z9', 'resistance', 11.44, 11.58, 5), flipped: true, extreme: 'max' as const }
    render(<AnalysisPanel data={{ ...analysis, zones: [z] }} />)
    expect(within(region('Resistencias')).getByRole('listitem').textContent).toMatch(/máximo de 10 años, antes soporte/)
  })

  it('level_row_title_keeps_full_phrase', () => {
    const { container } = render(<AnalysisPanel data={analysis} />)
    const li = container.querySelector('.an-columns li[title]') as HTMLElement
    expect((li.getAttribute('title') ?? '').replace(/\s/g, ' ')).toBe('Soporte en 8,05–8,15 EUR (4 toques, último en mar. 2026), a 1,4 ATR del precio')
  })

  it('zona en el máximo histórico', () => {
    const price_zone = { id: 'zp' as const, low: 10.67, high: 10.82, touches: 0, extreme: 'ath' as const }
    const { container } = render(<AnalysisPanel data={{ ...analysis, summary: { ...analysis.summary, price: 10.7 }, price_zone }} />)
    const text = (container.querySelector('.an-pricezone')?.textContent ?? '').replace(/\s/g, ' ')
    expect(text).toBe('El precio está en su máximo histórico (10,67–10,82 EUR)')
  })

  it('fila máximo histórico', () => {
    const summary = { ...analysis.summary, ath: 21.4, ath_date: '2018-10-02', history_from: '1998-06-26' }
    const { container, unmount } = render(<AnalysisPanel data={{ ...analysis, summary }} />)
    const labels = Array.from(container.querySelectorAll('dt')).map((e) => e.textContent)
    expect(labels.indexOf('Máximo histórico')).toBeGreaterThan(-1)
    expect(labels.indexOf('Máximo histórico')).toBe(labels.indexOf('Caída desde el máximo de 10 años') - 1)
    const dd = Array.from(container.querySelectorAll('dt')).find((e) => e.textContent === 'Máximo histórico')!.nextElementSibling!
    expect(dd.textContent!.replace(/\s/g, ' ')).toBe(`${fmtMoney(21.4, 'EUR')} (${shortMonthYear('2018-10-02')}) datos desde 1998`.replace(/\s/g, ' '))
    expect(dd.textContent).toContain('oct. 2018')
    unmount()
    const r2 = render(<AnalysisPanel data={{ ...analysis, summary: { ...analysis.summary, ath: null } }} />)
    const dt = Array.from(r2.container.querySelectorAll('dt')).find((e) => e.textContent === 'Máximo histórico')!
    expect(dt.nextElementSibling!.textContent).toBe('—')
  })

  it('price_zone_phrase_variants', () => {
    const phrase = (price: number | null, zp: { touches: number; extreme: 'max' | 'min' | null }) => {
      const price_zone = { id: 'zp' as const, low: 10.67, high: 10.82, ...zp }
      const { container, unmount } = render(<AnalysisPanel data={{ ...analysis, summary: { ...analysis.summary, price }, price_zone }} />)
      const text = (container.querySelector('.an-pricezone')?.textContent ?? '').replace(/\s/g, ' ')
      unmount()
      return text
    }
    expect(phrase(10.7, { touches: 0, extreme: 'max' })).toBe('El precio está en su máximo de 10 años (10,67–10,82 EUR)')
    expect(phrase(10.7, { touches: 0, extreme: 'min' })).toBe('El precio está en su mínimo de 10 años (10,67–10,82 EUR)')
    expect(phrase(10.7, { touches: 0, extreme: null })).toBe('El precio está dentro de una zona (10,67–10,82 EUR)')
    expect(phrase(10.9, { touches: 0, extreme: null })).toBe('El precio está junto a una zona (10,67–10,82 EUR)')
    expect(phrase(10.9, { touches: 1, extreme: null })).toBe('El precio está junto a una zona tocada 1 vez (10,67–10,82 EUR)')
    expect(phrase(10.82, { touches: 2, extreme: 'max' })).toBe('El precio está dentro de una zona tocada 2 veces (10,67–10,82 EUR), máximo de 10 años')
  })

  it('los extremos de 10 años no se llaman históricos (solo la fila del máximo histórico)', () => {
    const zs = [
      { ...zone('z8', 'support', 8.05, 8.15, 4), extreme: 'min' as const, flipped: true },
      { ...zone('z9', 'resistance', 11.44, 11.58, 5), extreme: 'max' as const },
    ]
    const price_zone = { id: 'zp' as const, low: 10.67, high: 10.82, touches: 0, extreme: 'max' as const }
    const { container } = render(<AnalysisPanel data={{ ...analysis, zones: zs, price_zone }} />)
    const todo = (container.textContent ?? '') + Array.from(container.querySelectorAll('[title]')).map((e) => e.getAttribute('title')).join(' ')
    expect(todo.toLowerCase().replace('máximo histórico', '')).not.toContain('histórico')
  })

  it('panel_has_no_trade_words', () => {
    const { container } = render(<AnalysisPanel data={full} />)
    const text = (container.textContent ?? '').toLowerCase()
    for (const w of ['compra', 'vende', 'señal', 'momento']) expect(text).not.toContain(w)
  })

  it('panel_symmetric_breakouts_do_not_say_annulled', () => {
    for (const type of ['rectangle', 'triangle_sym'] as const) {
      const label = type === 'rectangle' ? 'Rectángulo' : 'Triángulo simétrico'
      const pattern = { ...analysis.patterns[0], type, label, confirm: 9, invalidate: 8, status: 'sin confirmar' as const }
      const { container, unmount } = render(<AnalysisPanel data={{ ...analysis, patterns: [pattern] }} />)
      expect(screen.getByText(new RegExp(`${label} sin confirmar: rompe sobre 9,00.*o bajo 8,00`))).toBeTruthy()
      expect(container.textContent).not.toMatch(/se anula/)
      unmount()
      const done = { ...pattern, status: 'confirmado' as const }
      const r = render(<AnalysisPanel data={{ ...analysis, patterns: [done] }} />)
      expect(screen.getByText(new RegExp(`${label} confirmado`))).toBeTruthy()
      expect(r.container.textContent).not.toMatch(/se anula|anulado/)
      r.unmount()
    }
  })

  describe('estado con memoria', () => {
    const base = analysis.patterns[0]
    const phrase = (p: Partial<Analysis['patterns'][number]>) => {
      const { container, unmount } = render(<AnalysisPanel data={{ ...analysis, patterns: [{ ...base, ...p }] }} />)
      const text = (container.querySelector('.an-columns li')?.textContent ?? '').replace(/\s/g, ' ')
      unmount()
      return text
    }

    it('confirmado con fecha', () => {
      expect(phrase({ status: 'confirmado', status_date: '2026-10-28', broke: 'up', confirm: 17.64, invalidate: 16.46 })).toBe('1 · Doble suelo confirmado el 28 oct.: cerró sobre 17,64 EUR')
    })

    it('anulado con fecha', () => {
      expect(phrase({ status: 'anulado', status_date: '2026-09-11', broke: 'down', confirm: 17.64, invalidate: 16.46 })).toBe('1 · Doble suelo anulado el 11 sept.: cerró bajo 16,46 EUR')
    })

    it('rectángulo confirmado por abajo', () => {
      expect(phrase({ type: 'rectangle', label: 'Rectángulo', status: 'confirmado', status_date: '2026-11-03', broke: 'down', confirm: 16.87, invalidate: 16.85 })).toBe('1 · Rectángulo confirmado el 3 nov.: rompió bajo 16,85 EUR')
    })

    it('rectángulo confirmado por arriba', () => {
      expect(phrase({ type: 'rectangle', label: 'Rectángulo', status: 'confirmado', status_date: '2026-11-03', broke: 'up', confirm: 16.87, invalidate: 16.85 })).toBe('1 · Rectángulo confirmado el 3 nov.: rompió sobre 16,87 EUR')
    })

    it('fecha de otro año lleva el año', () => {
      expect(phrase({ status: 'confirmado', status_date: '2025-12-28', broke: 'up', confirm: 17.64, invalidate: 16.46 })).toBe('1 · Doble suelo confirmado el 28 dic. 2025: cerró sobre 17,64 EUR')
    })

    it('sin confirmar no cambia', () => {
      expect(phrase({})).toBe('1 · Doble suelo sin confirmar: confirma en 8,95 EUR, se anula bajo 7,90 EUR')
      expect(phrase({ type: 'rectangle', label: 'Rectángulo', confirm: 9, invalidate: 8 })).toBe('1 · Rectángulo sin confirmar: rompe sobre 9,00 EUR o bajo 8,00 EUR')
    })
  })

  describe('sin evidencia', () => {
    const cond = (label: string, evidence: EvidenceCondition['evidence'], n: number, edge: number, reserved: Partial<EvidenceCondition['reserved']> = {}): EvidenceCondition => ({
      type: 'x',
      label,
      real_per_1000: 5,
      shuffled_per_1000: 5,
      fit: { days: 20, n, blocks: 80, edge, edge_low: -0.01, edge_high: 0.01, distinct: false, verdict: 'same' },
      reserved: { days: 20, n: 100, blocks: 30, edge: 0, edge_low: null, edge_high: null, distinct: false, holds: 'yes', ...reserved },
      shuffled: { verdict: 'same' },
      evidence,
    })
    const evidence = (conditions: Record<string, EvidenceCondition>, key: 'ibex35' | 'sp500' = 'ibex35', holdout_years = 3): Evidence => ({
      version: 1,
      generated_at: '2026-11-08T08:00:00Z',
      seed: 20261110,
      universes: { [key]: { symbols: 35, data_until: '2026-11-07', start: '2016-11-07', holdout_years, conditions, detection: { any: { real: 0.941, shuffled: 0.933 } } } },
    })
    const patternLine = 'Sin evidencia en el IBEX 35: tras confirmarse, el doble suelo no se distingue del azar (331 casos, −0,1 p. a 20 sesiones). El detector encuentra alguna figura en el 94 % de los momentos, también en series barajadas (93 %).'
    const flat = (el: Element | null) => (el?.textContent ?? '').replace(/\s/g, ' ')

    it('marca y línea bajo Patrones', () => {
      ev.value = evidence({ 'pattern:double_bottom': cond('Doble suelo', 'no', 331, -0.001) })
      const { container } = render(<AnalysisPanel data={analysis} />)
      const li = container.querySelector('.an-columns li') as HTMLElement
      expect(flat(li)).toMatch(/· sin evidencia$/)
      expect(li.querySelector('span.an-note')?.textContent).toBe('· sin evidencia')
      const line = Array.from(container.querySelectorAll('p.an-note.an-note-block')).find((e) => flat(e).startsWith('Sin evidencia')) as HTMLElement
      expect(flat(line)).toBe(`${patternLine} Medido con datos hasta el 7 nov 2026`)
    })

    it('líneas bajo Soportes y Resistencias', () => {
      ev.value = evidence({ 'zone:touch_support': cond('Toca soporte', 'no', 2207, 0.001), 'zone:break_resistance': cond('Rompe resistencia', 'no', 419, -0.006) })
      render(<AnalysisPanel data={full} />)
      expect(within(region('Soportes')).getByText('Sin evidencia en el IBEX 35: tocar un soporte no se distingue del azar (2.207 casos, +0,1 p. a 20 sesiones).')).toBeTruthy()
      expect(within(region('Resistencias')).getByText('Sin evidencia en el IBEX 35: romper una resistencia no se distingue del azar (419 casos, −0,6 p. a 20 sesiones).')).toBeTruthy()
      expect(within(region('Patrones')).queryByText(/Sin evidencia/)).toBeNull()
    })

    it('unconfirmed con holds unknown dice que hay pocos casos para comprobar si se mantiene', () => {
      ev.value = evidence({ 'pattern:double_bottom': cond('Doble suelo', 'unconfirmed', 331, -0.001, { holds: 'unknown' }) })
      const { container } = render(<AnalysisPanel data={analysis} />)
      expect(container.textContent).toContain('Sin evidencia en el IBEX 35: tras confirmarse, el doble suelo se distinguió del azar en el montaje (331 casos, −0,1 p. a 20 sesiones), pero en los últimos 3 años hay pocos casos para comprobar si se mantiene.')
    })

    it('unconfirmed con holds no dice que no se mantuvo', () => {
      ev.value = evidence({ 'pattern:double_bottom': cond('Doble suelo', 'unconfirmed', 331, -0.001, { holds: 'no', n: 120, edge: -0.012 }) })
      const { container } = render(<AnalysisPanel data={analysis} />)
      expect(flat(container)).toContain('el doble suelo se distinguió del azar en el montaje (331 casos, −0,1 p. a 20 sesiones), pero no se mantuvo en los últimos 3 años (120 casos, −1,2 p.).')
    })

    it('con holdout_years 1 dice «el último año»', () => {
      for (const holds of ['unknown', 'no'] as const) {
        ev.value = evidence({ 'pattern:double_bottom': cond('Doble suelo', 'unconfirmed', 331, -0.001, { holds }) }, 'ibex35', 1)
        const { container, unmount } = render(<AnalysisPanel data={analysis} />)
        const text = flat(container)
        expect(text).toContain('el último año')
        expect(text).not.toContain('los últimos')
        unmount()
      }
    })

    it('evidence no no cambia', () => {
      ev.value = evidence({ 'pattern:double_bottom': cond('Doble suelo', 'no', 331, -0.001) })
      const { container } = render(<AnalysisPanel data={analysis} />)
      expect(flat(container)).toContain('el doble suelo no se distingue del azar (331 casos, −0,1 p. a 20 sesiones).')
    })

    it('artículo por familia', () => {
      const cases: [string, string, string, string][] = [
        ['high_tight_flag', 'Bandera alta y estrecha', 'high_tight_flag', 'la bandera alta y estrecha'],
        ['double_bottom', 'Doble suelo', 'double_bottom', 'el doble suelo'],
        ['triangle_asc', 'Triángulo ascendente', 'triangle', 'el triángulo'],
      ]
      for (const [type, plabel, family, expected] of cases) {
        ev.value = evidence({ [`pattern:${family}`]: cond(family === 'triangle' ? 'Triángulo' : plabel, 'no', 120, 0.002) })
        const p = { ...analysis.patterns[0], type, label: plabel }
        const { container, unmount } = render(<AnalysisPanel data={{ ...analysis, patterns: [p] }} />)
        expect(flat(container)).toContain(`tras confirmarse, ${expected} no se distingue`)
        unmount()
      }
    })

    it('la fecha de los datos va como texto an-note al final de la línea «Sin evidencia…»', () => {
      ev.value = evidence({ 'pattern:double_bottom': cond('Doble suelo', 'no', 331, -0.001) })
      const { container } = render(<AnalysisPanel data={analysis} />)
      const line = Array.from(container.querySelectorAll('p.an-note.an-note-block')).find((e) => flat(e).startsWith('Sin evidencia')) as HTMLElement
      const note = line.querySelector('span.an-note') as HTMLElement
      expect(note.textContent).toBe('Medido con datos hasta el 7 nov 2026')
      expect(line.lastElementChild).toBe(note)
      expect(line.hasAttribute('title')).toBe(false)
    })

    it('Máximo histórico lleva «datos desde» en un span propio', () => {
      const summary = { ...analysis.summary, ath: 21.4, ath_date: '2018-10-02', history_from: '1998-06-26' }
      const { container } = render(<AnalysisPanel data={{ ...analysis, summary }} />)
      const dd = Array.from(container.querySelectorAll('dt')).find((e) => e.textContent === 'Máximo histórico')!.nextElementSibling!
      expect(dd.querySelector('span.an-since')?.textContent).toBe('datos desde 1998')
    })

    it('un patrón sin status_date ni con status confirmado no rompe patternPhrase', () => {
      ev.value = null
      const base = analysis.patterns[0]
      const { container } = render(<AnalysisPanel data={{ ...analysis, patterns: [{ ...base, status: 'confirmado', status_date: null, broke: null }] }} />)
      expect(flat(container.querySelector('.an-columns li'))).toBe('1 · Doble suelo confirmado: confirmó en 8,95 EUR, se anula bajo 7,90 EUR')
    })

    it('con yes o few no hay marca ni línea', () => {
      for (const k of ['yes', 'few'] as const) {
        ev.value = evidence({ 'pattern:double_bottom': cond('Doble suelo', k, 331, -0.001), 'zone:touch_support': cond('Toca soporte', k, 10, 0) })
        const { container, unmount } = render(<AnalysisPanel data={analysis} />)
        expect(container.textContent).not.toMatch(/[Ss]in evidencia/)
        unmount()
      }
    })

    it('sin evidencia cargada no hay marca ni línea', () => {
      for (const v of [null, { version: 1, generated_at: null, seed: null, universes: {} }]) {
        ev.value = v
        const { container, unmount } = render(<AnalysisPanel data={analysis} />)
        expect(container.textContent).not.toMatch(/[Ss]in evidencia/)
        unmount()
      }
    })

    it('otro mercado usa el S&P 500', () => {
      ev.value = evidence({ 'zone:touch_support': cond('Toca soporte', 'no', 2207, 0.001) }, 'sp500')
      render(<AnalysisPanel data={{ ...full, benchmark: { symbol: '^STOXX50E', name: 'Euro Stoxx 50' } }} />)
      expect(within(region('Soportes')).getByText(/^Sin evidencia en el S&P 500: tocar un soporte/)).toBeTruthy()
    })

    it('el IBEX no usa el universo del S&P 500', () => {
      ev.value = evidence({ 'zone:touch_support': cond('Toca soporte', 'no', 2207, 0.001) }, 'sp500')
      const { container } = render(<AnalysisPanel data={full} />)
      expect(container.textContent).not.toMatch(/Sin evidencia/)
    })

    it('el triángulo ascendente toma la evidencia de triangle', () => {
      ev.value = evidence({ 'pattern:triangle': cond('Triángulo', 'no', 120, 0.002) })
      const p = { ...analysis.patterns[0], type: 'triangle_asc', label: 'Triángulo ascendente' }
      const { container } = render(<AnalysisPanel data={{ ...analysis, patterns: [p] }} />)
      expect(flat(container.querySelector('.an-columns li'))).toMatch(/· sin evidencia$/)
      expect(container.textContent).toContain('el triángulo no se distingue del azar (120 casos, +0,2 p. a 20 sesiones)')
    })
  })
})
