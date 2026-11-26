import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BacktestResult from './BacktestResult'
import { resultHeadline } from './BacktestResult.helpers'
import type { CaseRow, GroupHorizon, GroupResult, HorizonResult, RunResult, Stats } from './backtestApi'
import { fmtPctD } from './format'
import type { Holds, Verdict } from './verdictText'

// Lo que el servidor pone en cada fila; aquí solo para armar los datos de las pruebas, el cliente no lo calcula
const serverVerdict = (h: { n: number; blocks?: number | null; edge: number | null; distinct: boolean }): Verdict =>
  h.n < 30 ? 'few' : h.blocks != null && h.blocks < 20 ? 'few_periods' : h.distinct && h.edge != null && h.edge > 0 ? 'wins' : h.distinct && h.edge != null && h.edge < 0 ? 'loses' : 'same'
const serverHolds = (edge: number | null, ho?: { n: number; edge: number | null }): Holds =>
  !ho || ho.n < 30 || ho.edge == null || !edge ? 'unknown' : ho.edge !== 0 && ho.edge > 0 === edge > 0 ? 'yes' : 'no'
const gh = (h: Omit<GroupHorizon, 'verdict'> & { verdict?: Verdict }): GroupHorizon => ({ ...h, verdict: h.verdict ?? serverVerdict(h) })

// Intl pone espacios duros; el DOM de las pruebas los normaliza a espacios normales
const sp = (s: string | null) => (s ?? '').replace(/ /g, ' ')

const stats = (over: Partial<Stats> = {}): Stats => ({
  n: 4980, mean: 0.015, median: 0.013, pct_positive: 0.601, p10: -0.06, p25: -0.024, p75: 0.052, p90: 0.09, min: -0.35, max: 0.4, ...over,
})
const horizon = (days: number, over: Partial<HorizonResult> = {}): HorizonResult => {
  const h = {
  days, n: 143, mean: 0.018, median: 0.012, pct_positive: 0.58, p10: -0.061, p25: -0.021, p75: 0.05, p90: 0.094, min: -0.31, max: 0.42,
  edge: 0.003, edge_low: -0.004, edge_high: 0.011, distinct: false, random: stats(), ...over,
  }
  return { verdict: serverVerdict(h), holds: 'unknown', ...over, ...h }
}
const aapl: CaseRow = { symbol: 'AAPL', date: '2020-03-12', price: 62.06, returns: { '1': -0.02, '5': 0.041, '20': 0.083 } }

function result(over: Partial<RunResult> = {}): RunResult {
  const r: RunResult = {
    symbols_ok: 2, symbols_missing: [], used_universes: [], data_until: '2026-11-04', start: '2016-11-05', end: '2026-11-04',
    horizons: [horizon(1), horizon(20), horizon(60, { min: -0.5, max: 0.77 })],
    by_symbol: [{ symbol: 'AAPL', n: 70, means: { '1': 0.002, '20': 0.021, '60': 0.03 }, random_means: { '1': 0.001, '20': 0.012, '60': 0.02 } }],
    cases_total: 1, cases: [aapl], min_cases: 30, min_blocks: 20, ...over,
  }
  // «se mantiene» de cada plazo del montaje con la fila reservada del mismo plazo, salvo el que el test fija a mano
  const rows = r.holdout?.horizons ?? []
  return { ...r, horizons: r.horizons.map((h) => (h.holds === 'unknown' ? { ...h, holds: serverHolds(h.edge, rows.find((x) => x.days === h.days)) } : h)) }
}

const open = vi.fn()
const view = (r: RunResult) => render(<BacktestResult r={r} onOpenCase={open} />)
const rows = (c: HTMLElement) => Array.from(c.querySelectorAll('svg[aria-label*="ventaja" i] g[data-edge-row]'))
const edgeSvg = (c: HTMLElement) => c.querySelector('svg[data-chart="edge"]') as SVGElement

describe('BacktestResult', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
  })

  it('edge_rows_per_horizon', () => {
    const { container } = view(result({ horizons: [horizon(1), horizon(20), horizon(60)] }))
    const rs = Array.from(edgeSvg(container).querySelectorAll('g[data-edge-row]'))
    expect(rs).toHaveLength(3)
    for (const row of rs) expect(sp(row.textContent)).toContain('+0,3 p.')
    expect(sp(rs[0].textContent)).toContain('1 ses.')
    expect(sp(rs[1].textContent)).toContain('20 ses.')
  })

  it('not_distinct_is_gray', () => {
    const { container } = view(result({ horizons: [horizon(20, { distinct: false })] }))
    const fig = Array.from(edgeSvg(container).querySelectorAll('text')).find((t) => sp(t.textContent) === '+0,3 p.')!
    expect(fig.getAttribute('class')).toMatch(/\bmuted\b/)
    expect(fig.getAttribute('class')).not.toMatch(/\b(pos|neg)\b/)
  })

  it('distinct_is_colored', () => {
    const { container } = view(
      result({ horizons: [horizon(20, { distinct: true, edge: 0.012, edge_low: 0.004, edge_high: 0.02 }), horizon(60, { distinct: true, edge: -0.012, edge_low: -0.02, edge_high: -0.004 })] }),
    )
    const figs = (s: string) => Array.from(edgeSvg(container).querySelectorAll('text')).find((t) => sp(t.textContent) === s)!
    expect(figs('+1,2 p.').getAttribute('class')).toMatch(/\bpos\b/)
    expect(figs('−1,2 p.').getAttribute('class')).toMatch(/\bneg\b/)
  })

  it('breakdown_edge_is_always_muted', () => {
    // Sin margen por acción no se sabe si se distingue del azar: gris aunque n >= 30 y la ventaja sea positiva
    const { container } = view(result())
    const cell = Array.from(container.querySelectorAll('section[aria-label="Desglose"] td.bt-fig')).find((t) => /\+0,9 p\./.test(sp(t.textContent)))!
    expect(cell).toBeTruthy()
    expect(cell.getAttribute('class')).toMatch(/\bmuted\b/)
    expect(cell.getAttribute('class')).not.toMatch(/\b(pos|neg)\b/)
  })

  it('few_cases_gray_no_bar', () => {
    const { container } = view(result({ horizons: [horizon(1), horizon(20, { n: 12, edge_low: null, edge_high: null })] }))
    const rs = Array.from(edgeSvg(container).querySelectorAll('g[data-edge-row]'))
    expect(rs[0].querySelector('[data-bar]')).not.toBeNull()
    expect(rs[1].querySelector('[data-bar]')).toBeNull()
    expect(rs[1].textContent).toContain('Pocos casos')
  })

  it('spread_switches_horizon', async () => {
    const user = userEvent.setup()
    const { container } = view(result())
    const spread = container.querySelector('[data-section="spread"]') as HTMLElement
    // por defecto, el plazo del titular (20)
    expect(within(spread).queryByText(sp(fmtPctD(-0.5)))).toBeNull()
    await user.click(within(spread).getByRole('button', { name: '60' }))
    expect(within(spread).getAllByText(sp(fmtPctD(-0.5))).length).toBeGreaterThan(0)
    expect(within(spread).getAllByText(sp(fmtPctD(0.77))).length).toBeGreaterThan(0)
  })

  it('table_has_margin_and_distinct', () => {
    view(result({ horizons: [horizon(20, { distinct: true, edge_low: 0.001 }), horizon(60, { edge_low: -0.004, edge_high: 0.011 })] }))
    const table = screen.getByRole('table', { name: 'Resumen por plazo' })
    const heads = within(table).getAllByRole('columnheader').map((h) => sp(h.textContent))
    for (const h of ['Plazo', 'Casos', 'Condición', 'Azar', 'Ventaja', 'Margen', '¿Se distingue?']) expect(heads).toContain(h)
    const body = within(table).getAllByRole('row').slice(1)
    expect(sp(body[0].textContent)).toContain('20 sesiones')
    expect(within(body[0]).getByText('Sí')).toBeInTheDocument()
    expect(within(body[1]).getByText('No')).toBeInTheDocument()
    expect(sp(body[1].textContent)).toContain('−0,4 a +1,1 p.')
  })

  it('no_duplicate_not_distinct', () => {
    const r = result({ horizons: [horizon(20, { distinct: false })] })
    const [line1, line2] = resultHeadline(r)
    const { container } = render(
      <>
        <p>{line1}</p>
        <p>{line2}</p>
        <BacktestResult r={r} onOpenCase={open} />
      </>,
    )
    expect(sp(container.textContent).match(/No se distingue del azar/g)).toHaveLength(1)
  })

  it('titular con pocos periodos', () => {
    const [, line2] = resultHeadline(result({ horizons: [horizon(20, { n: 40, blocks: 9, distinct: true })] }))
    expect(line2).toBe('Pocos periodos independientes (9): no se puede distinguir del azar.')
  })

  it('la tabla enseña Periodos y «Pocos periodos»', () => {
    const { container } = view(result({ horizons: [horizon(20, { n: 40, blocks: 9, distinct: true }), horizon(60, { n: 40, blocks: 25, distinct: true })] }))
    const table = screen.getByRole('table', { name: 'Resumen por plazo' })
    const heads = within(table).getAllByRole('columnheader')
    const names = heads.map((h) => sp(h.textContent))
    expect(names.indexOf('Periodos')).toBe(names.indexOf('Casos') + 1)
    expect(heads[names.indexOf('Periodos')].getAttribute('title')).toBe('Tramos de calendario distintos con algún caso. Hacen falta 20 para decir si se distingue.')
    const body = within(table).getAllByRole('row').slice(1)
    expect(within(body[0]).getByText('Pocos periodos')).toBeInTheDocument()
    expect(within(body[0]).getByText('9')).toHaveClass('num')
    expect(within(body[1]).getByText('Sí')).toBeInTheDocument()
    expect(edgeSvg(container).querySelectorAll('g[data-edge-row]')[0].textContent).toContain('Pocos periodos')
    expect(edgeSvg(container).querySelectorAll('g[data-edge-row]')[1].textContent).not.toContain('Pocos periodos')
  })

  it('aviso de pocos periodos', () => {
    view(result({ horizons: [horizon(20, { n: 40, blocks: 9 })] }))
    expect(screen.getByText('Pocos periodos independientes: los casos se concentran en menos de 20 tramos de calendario y la diferencia puede ser casualidad.')).toBeInTheDocument()
  })

  it('aviso de precios sin actualizar con lista', () => {
    view(result({ symbols_stale: ['SAN.MC', 'BBVA.MC'] }))
    expect(screen.getByText('Precios sin actualizar de: SAN.MC, BBVA.MC (Yahoo no respondió; se usan los guardados).')).toBeInTheDocument()
  })

  it('aviso de precios sin actualizar con recuento a partir de 11', () => {
    const many = Array.from({ length: 11 }, (_, i) => `S${i}`)
    view(result({ symbols_stale: many }))
    expect(screen.getByText('Precios sin actualizar de 11 valores (Yahoo no respondió; se usan los guardados).')).toBeInTheDocument()
    expect(screen.queryByText(/S0/)).toBeNull()
  })

  it('un resultado antiguo no enseña periodos ni aviso de precios', () => {
    const r = result()
    const [line1, line2] = resultHeadline(r)
    const { container } = view(r)
    expect(`${line1} ${line2}`).not.toMatch(/periodos/i)
    expect(container.querySelector('.bt-notes')!.textContent).not.toMatch(/periodos|Precios sin actualizar/i)
    const table = screen.getByRole('table', { name: 'Resumen por plazo' })
    const names = within(table).getAllByRole('columnheader').map((h) => sp(h.textContent))
    const cells = within(within(table).getAllByRole('row')[1]).getAllByRole('cell')
    expect(cells[names.indexOf('Periodos') - 1].textContent).toBe('—')
    expect(table.textContent).not.toContain('Pocos periodos')
  })

  it('la tabla de casos abre con 20 filas y «Ver 100 más (N restantes)» suma 100', async () => {
    const user = userEvent.setup()
    const many = Array.from({ length: 150 }, (_, i): CaseRow => ({ ...aapl, symbol: `S${i}` }))
    view(result({ cases_total: 150, cases: many }))
    const count = () => within(screen.getByRole('table', { name: 'Casos' })).getAllByRole('row').length - 1
    expect(count()).toBe(20)
    await user.click(screen.getByRole('button', { name: 'Ver 100 más (130 restantes)' }))
    expect(count()).toBe(120)
    await user.click(screen.getByRole('button', { name: 'Ver 100 más (30 restantes)' }))
    expect(count()).toBe(150)
    expect(screen.queryByRole('button', { name: /Ver 100 más/ })).toBeNull()
  })

  it('el desglose por acción cuenta Casos con ns del plazo elegido', async () => {
    const user = userEvent.setup()
    view(result({ by_symbol: [{ symbol: 'AAPL', n: 70, ns: { '1': 70, '20': 66, '60': 41 }, means: { '1': 0.002, '20': 0.021, '60': 0.03 }, random_means: { '1': 0.001, '20': 0.012, '60': 0.02 } }] }))
    const row = () => within(screen.getByRole('table', { name: 'Desglose por acción' })).getAllByRole('row')[1]
    expect(within(row()).getAllByRole('cell')[0].textContent).toBe('66')
    await user.selectOptions(screen.getByLabelText('Plazo del desglose'), '60')
    expect(within(row()).getAllByRole('cell')[0].textContent).toBe('41')
  })

  it('resultado sin ns pinta n en Casos', () => {
    view(result())
    const row = within(screen.getByRole('table', { name: 'Desglose por acción' })).getAllByRole('row')[1]
    expect(within(row).getAllByRole('cell')[0].textContent).toBe('70')
  })

  it('el subtítulo dice «el último año» con holdout_years 1', () => {
    const h = { years: 1, start: '2025-11-10', end: '2026-11-10', horizons: [] }
    const { container } = view(result({ holdout: h, holdout_skipped: false }))
    const panel = container.querySelector('section[aria-label="Resultado"]') as HTMLElement
    expect(sp(panel.textContent)).toContain('Montaje hasta el 9 nov 2025; el último año se reserva y se enseña abajo.')
    expect(sp(panel.textContent)).not.toContain('los últimos 1 años')
  })

  it('bajo la tabla por plazo: «Periodos: bloques de calendario distintos con casos; hacen falta 20.»', () => {
    view(result())
    const panel = screen.getByRole('region', { name: 'Tabla por plazo' })
    expect(within(panel).getByText('Periodos: bloques de calendario distintos con casos; hacen falta 20.')).toBeInTheDocument()
  })

  it('la nota del tramo cruzado: la celda «—» lleva title y bajo la tabla «—: el plazo acaba dentro del tramo reservado; no cuenta en el montaje.»', () => {
    const NOTE = '—: el plazo acaba dentro del tramo reservado; no cuenta en el montaje.'
    const h = { years: 3, start: '2023-11-10', end: '2026-11-10', horizons: [] }
    const cross: CaseRow = { ...aapl, symbol: 'SAN.MC', date: '2023-11-02', returns: { '1': 0.01, '20': null, '60': null } }
    const { unmount } = view(result({ holdout: h, holdout_skipped: false, cases_total: 1, cases: [cross] }))
    const cell = within(screen.getByRole('table', { name: 'Casos' })).getAllByRole('row')[1].querySelectorAll('td')[3 + 1]
    expect(sp(cell.textContent)).toBe('—')
    expect(cell.getAttribute('title')).toBe('El plazo acaba dentro del tramo reservado; no cuenta en el montaje.')
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    unmount()
    // Sin tramo reservado, una celda vacía no lleva la nota
    view(result({ cases_total: 1, cases: [cross] }))
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  describe('el tramo reservado dice si no hay nada que comprobar', () => {
    const holdout = (n: number) => ({
      years: 3, start: '2023-11-10', end: '2026-11-10',
      horizons: [{ days: 20, n, blocks: 38, mean: 0.012, random_mean: 0.01, edge: 0.002, edge_low: -0.005, edge_high: 0.009, distinct: false }].map(gh),
    })
    const text = (r: RunResult) => {
      const { container } = view(r)
      return sp(Array.from(container.querySelectorAll('p.bt-sub')).find((p) => /Tramo reservado \(/.test(p.textContent ?? ''))?.textContent ?? null)
    }
    it('«Pocos casos para comprobarlo.» solo con pocos casos', () => {
      expect(text(result({ holdout: holdout(12), holdout_skipped: false }))).toMatch(/Pocos casos para comprobarlo\.$/)
    })
    it('con ventaja null o 0 y casos suficientes, «Sin ventaja en el montaje: nada que comprobar.»', () => {
      const zero = text(result({ holdout: holdout(500), holdout_skipped: false, horizons: [horizon(20, { edge: 0 })] }))
      expect(zero).toMatch(/Sin ventaja en el montaje: nada que comprobar\.$/)
      expect(zero).not.toContain('Pocos casos')
    })
    it('con ventaja null también', () => {
      const none = text(result({ holdout: holdout(500), holdout_skipped: false, horizons: [horizon(20, { edge: null, edge_low: null, edge_high: null })] }))
      expect(none).toMatch(/Sin ventaja en el montaje: nada que comprobar\.$/)
    })
  })

  it('case_row_not_clickable', async () => {
    open.mockClear()
    const user = userEvent.setup()
    view(result())
    const row = within(screen.getByRole('table', { name: 'Casos' })).getByText('AAPL').closest('tr')!
    await user.click(within(row).getByText(/12 mar/))
    expect(open).not.toHaveBeenCalled()
    await user.click(within(row).getByRole('button'))
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0].slice(0, 2)).toEqual(['AAPL', '2020-03-12'])
  })

  it('svg_has_no_focusable_children', () => {
    const { container } = view(result())
    const svgs = container.querySelectorAll('svg[role=img]')
    expect(svgs.length).toBeGreaterThan(0)
    for (const s of svgs) {
      expect(s.getAttribute('aria-label')).toBeTruthy()
      expect(s.querySelectorAll('[tabindex]')).toHaveLength(0)
    }
    expect(rows(container).length).toBeGreaterThan(0)
  })

  it('result_sections_stagger_in_order', () => {
    const { container } = view(result())
    const is = Array.from(container.querySelectorAll<HTMLElement>('.bt-result > .enter-item')).map((el) => Number(el.style.getPropertyValue('--i')))
    expect(is).toEqual([2, 3, 4, 5, 6, 7])
  })

  it('old_two_line_chart_gone', () => {
    view(result())
    expect(screen.queryByText('Beneficio medio según el plazo')).toBeNull()
  })

  describe('desglose por sector e industria', () => {
    const grp = (name: string, key: string | null, over: Record<number, object> = {}): GroupResult => ({
      key, name, symbols: 4,
      horizons: [20, 60].map((days) => gh({ days, n: 40, mean: 0.02, random_mean: 0.01, edge: 0.01, edge_low: 0.002, edge_high: 0.018, distinct: true, ...over[days] })),
    })
    const withGroups = () =>
      result({ by_sector: [grp('Technology', 'technology'), grp('Energy', 'energy', { 60: { edge: 0.05, edge_low: 0.03, edge_high: 0.07 } })], by_industry: [grp('Software', 'software')] })

    it('sale junto al desglose por acción y sigue el plazo de las píldoras', async () => {
      const user = userEvent.setup()
      const { container } = view(withGroups())
      const sections = Array.from(container.querySelectorAll('.bt-result > section')).map((e) => e.getAttribute('aria-label'))
      expect(sections.indexOf('Grupos')).toBe(sections.indexOf('Desglose') + 1)
      const groups = container.querySelector('section[aria-label="Grupos"]') as HTMLElement
      const energy = () => within(within(groups).getByText('Energy').closest('tr')!)
      expect(sp(energy().getAllByRole('cell')[4].textContent)).toContain('+1,0 p.')
      await user.click(within(container.querySelector('[data-section="spread"]') as HTMLElement).getByRole('button', { name: '60' }))
      expect(sp(energy().getAllByRole('cell')[4].textContent)).toContain('+5,0 p.')
    })

    it('si el plazo elegido no está en la prueba nueva, vuelve al del titular', async () => {
      const user = userEvent.setup()
      const { container, rerender } = view(withGroups())
      await user.click(within(container.querySelector('[data-section="spread"]') as HTMLElement).getByRole('button', { name: '60' }))
      const next = result({
        horizons: [horizon(1), horizon(20)],
        by_sector: [grp('Technology', 'technology'), grp('Energy', 'energy')], by_industry: [grp('Software', 'software')],
      })
      rerender(<BacktestResult r={next} onOpenCase={open} />)
      expect(container.querySelector('[data-section="spread"]')).not.toBeNull()
      const groups = container.querySelector('section[aria-label="Grupos"]') as HTMLElement
      const energy = within(within(groups).getByText('Energy').closest('tr')!)
      expect(sp(energy.getAllByRole('cell')[4].textContent)).toContain('+1,0 p.')
    })

    it('un resultado antiguo no lo enseña', () => {
      const { container } = view(result())
      expect(container.querySelector('section[aria-label="Grupos"]')).toBeNull()
      view(result({ by_sector: [], by_industry: [] }))
      expect(screen.queryByRole('table', { name: /Desglose por sector/ })).toBeNull()
    })
  })

  describe('tramo reservado', () => {
    const ho = (over: Partial<NonNullable<RunResult['holdout']>> = {}): NonNullable<RunResult['holdout']> => ({
      years: 3, start: '2023-11-10', end: '2026-11-10',
      horizons: [gh({ days: 20, n: 1179, blocks: 38, mean: 0.012, random_mean: 0.01, edge: 0.002, edge_low: -0.005, edge_high: 0.009, distinct: false })], ...over,
    })
    const withHoldout = (h = ho(), over: Partial<RunResult> = {}) => result({ holdout: h, holdout_skipped: false, ...over })
    const line = (c: HTMLElement) => sp(Array.from(c.querySelectorAll('p.bt-sub')).find((p) => /Tramo reservado \(/.test(p.textContent ?? ''))?.textContent ?? null)

    it('el subtítulo dice hasta cuándo llega el montaje', () => {
      const { container } = view(withHoldout())
      const panel = container.querySelector('section[aria-label="Resultado"]') as HTMLElement
      expect(sp(panel.textContent)).toContain('Montaje hasta el 9 nov 2023; los últimos 3 años se reservan y se enseñan abajo.')
    })

    it('la línea del tramo reservado, con la frase de que se mantiene', () => {
      const { container } = view(withHoldout())
      expect(line(container)).toBe('Tramo reservado (10 nov 2023 – 10 nov 2026), sin usar arriba: a 20 sesiones, ventaja de +0,2 p. (de −0,5 a +0,9 p.), 1.179 casos en 38 periodos. Se mantiene el signo de la ventaja.')
    })

    it('la línea dice que no se mantiene si cambia de signo', () => {
      const h = ho({ horizons: [{ ...ho().horizons[0], edge: -0.002 }] })
      const { container } = view(withHoldout(h))
      expect(line(container)).toMatch(/No se mantiene: la ventaja cambia de signo\.$/)
    })

    it('la línea dice que hay pocos casos', () => {
      const h = ho({ horizons: [{ ...ho().horizons[0], n: 29, verdict: 'few' }] })
      const { container } = view(withHoldout(h))
      expect(line(container)).toMatch(/Pocos casos para comprobarlo\.$/)
    })

    it('la tabla por plazo del tramo reservado está plegada', () => {
      const { container } = view(withHoldout())
      const det = Array.from(container.querySelectorAll('details')).find((d) => d.querySelector('summary')?.textContent === 'Tramo reservado por plazo') as HTMLDetailsElement
      expect(det).toBeTruthy()
      expect(det.open).toBe(false)
      det.open = true
      const table = within(det).getByRole('table', { name: 'Tramo reservado por plazo' })
      expect(within(table).getAllByRole('columnheader').map((x) => sp(x.textContent))).toEqual(['Plazo', 'Casos', 'Periodos', 'Ventaja', 'Margen', '¿Se distingue?'])
      const rs = within(table).getAllByRole('row').slice(1)
      expect(rs).toHaveLength(1)
      expect(within(rs[0]).getAllByRole('cell').map((x) => sp(x.textContent))).toEqual(['1179', '38', '+0,2 p.', '−0,5 a +0,9 p.', 'No'])
    })

    it('periodo corto: dice que no se reservó', () => {
      const { container } = view(result({ holdout: null, holdout_skipped: true }))
      expect(sp(container.textContent)).toContain('Periodo demasiado corto para reservar los últimos 3 años: todo el periodo cuenta arriba.')
      expect(container.querySelector('details')).toBeNull()
    })

    it('periodo corto: el aviso dice los años pedidos', () => {
      const { container } = view(result({ holdout: null, holdout_skipped: true, holdout_years: 5 }))
      expect(sp(container.textContent)).toContain('Periodo demasiado corto para reservar los últimos 5 años: todo el periodo cuenta arriba.')
    })

    it('periodo corto con 1 año: dice «el último año»', () => {
      const { container } = view(result({ holdout: null, holdout_skipped: true, holdout_years: 1 }))
      expect(sp(container.textContent)).toContain('Periodo demasiado corto para reservar el último año: todo el periodo cuenta arriba.')
    })

    it('resultado antiguo sin tramo reservado', () => {
      const { container } = view(result())
      const t = sp(container.textContent)
      expect(t).not.toContain('Tramo reservado')
      expect(t).not.toContain('Montaje hasta')
      expect(t).not.toContain('Periodo demasiado corto')
      expect(container.querySelector('details')).toBeNull()
    })

    it('un caso del tramo reservado lleva la marca junto a la fecha', () => {
      const res = withHoldout(ho(), { cases_total: 2, cases: [aapl, { ...aapl, symbol: 'SAN.MC', date: '2025-03-04', reserved: true }] })
      view(res)
      const rowsC = within(screen.getByRole('table', { name: 'Casos' })).getAllByRole('row').slice(1)
      const san = rowsC.find((r) => r.textContent?.includes('SAN.MC'))!
      const old = rowsC.find((r) => r.textContent?.includes('AAPL'))!
      expect(sp(san.textContent)).toContain('reservado')
      expect(sp(old.textContent)).not.toContain('reservado')
    })
  })

  describe('el veredicto lo da el servidor', () => {
    it('lee verdict y holds de las filas', () => {
      // Cifras que por sí solas dirían «gana»; el servidor dice otra cosa y es lo que se pinta
      const head = horizon(20, { n: 143, blocks: 38, distinct: true, edge: 0.012, edge_low: 0.004, edge_high: 0.02, verdict: 'few_periods', holds: 'no' })
      const ho = { years: 3, start: '2023-11-10', end: '2026-11-10', horizons: [{ days: 20, n: 400, blocks: 30, mean: 0.01, random_mean: 0.009, edge: 0.004, edge_low: -0.01, edge_high: 0.018, distinct: false, verdict: 'same' as const }] }
      const { container } = view(result({ horizons: [head], holdout: ho, holdout_skipped: false }))
      const table = screen.getByRole('table', { name: 'Resumen por plazo' })
      expect(within(within(table).getAllByRole('row')[1]).getByText('Pocos periodos')).toBeInTheDocument()
      expect(sp(container.textContent)).toContain('No se mantiene: la ventaja cambia de signo.')
      const [, line2] = resultHeadline(result({ horizons: [head] }))
      expect(line2).toBe('Pocos periodos independientes (38): no se puede distinguir del azar.')
    })

    it('los umbrales de los avisos salen de min_cases y min_blocks', () => {
      const fewCases = horizon(20, { n: 40, verdict: 'same' })
      const fewBlocks = horizon(60, { n: 80, blocks: 22, verdict: 'few_periods' })
      const { container } = view(result({ horizons: [fewCases, fewBlocks], min_cases: 50, min_blocks: 25 }))
      const text = sp(container.textContent)
      expect(text).toContain('Pocos casos: el resultado puede ser casualidad.')
      expect(text).toContain('menos de 25 tramos de calendario')
      expect(text).toContain('hacen falta 25.')
    })

    it('un resultado sin verdict (de un servidor viejo) no revienta', () => {
      const old = result()
      delete old.min_cases
      delete old.min_blocks
      for (const h of old.horizons) { delete (h as Partial<HorizonResult>).verdict; delete (h as Partial<HorizonResult>).holds }
      expect(() => view(old)).not.toThrow()
      expect(screen.getByRole('table', { name: 'Resumen por plazo' })).toBeInTheDocument()
    })
  })
})
