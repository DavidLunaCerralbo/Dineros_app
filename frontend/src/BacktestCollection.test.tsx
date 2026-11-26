import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import BacktestCollection from './BacktestCollection'
import type { Saved, SavedSummary } from './backtestApi'
import type { Holds, Verdict } from './verdictText'

const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').replace(/ /g, ' ').trim()


// Lo que el servidor pone en el resumen; aquí solo para armar los datos de las pruebas, el cliente no lo calcula
const serverVerdict = (h: { n: number; blocks?: number | null; edge: number | null; distinct: boolean }): Verdict =>
  h.n < 30 ? 'few' : h.blocks != null && h.blocks < 20 ? 'few_periods' : h.distinct && h.edge != null && h.edge > 0 ? 'wins' : h.distinct && h.edge != null && h.edge < 0 ? 'loses' : 'same'
const serverHolds = (edge: number | null, ho?: { n: number; edge: number | null } | null): Holds =>
  !ho || ho.n < 30 || ho.edge == null || !edge ? 'unknown' : ho.edge !== 0 && ho.edge > 0 === edge > 0 ? 'yes' : 'no'
const summary = (over: Partial<SavedSummary> = {}): SavedSummary => {
  const s = {
    days: 20, n: 143, edge: 0.012, edge_low: 0.007, edge_high: 0.017, distinct: true, cases_total: 812,
    start: '2016-11-07', end: '2026-11-06', used_universes: ['ibex35'], ...over,
  }
  return { verdict: serverVerdict(s), holds: serverHolds(s.edge, s.holdout), ...s, ...over }
}

const make = (id: number, name: string, over: Partial<Saved> = {}): Saved => ({
  id, name, note: '', watched: false, tested_at: '2026-11-06T10:00:00Z', updated_at: '2026-11-06T10:00:00Z',
  definition: { symbols: [], universes: ['ibex35'], start: null, end: null, horizons: [20], cost: 0.002, cooldown: 5, groups: [[{ type: 'rsi', side: 'below', threshold: 30 }]] },
  summary: summary(), ...over,
})

const wins = make(1, 'Gana RSI', { note: 'Solo funciona en bancos\nsegunda línea' })
const loses = make(2, 'Pierde MACD', { tested_at: '2026-11-04T10:00:00Z', summary: summary({ edge: -0.008, edge_low: -0.012, edge_high: -0.004 }) })
const same = make(3, 'Igual SMA', { tested_at: '2026-11-05T10:00:00Z', summary: summary({ edge: 0.003, edge_low: -0.004, edge_high: 0.011, distinct: false, n: 100 }) })
const few = make(4, 'Pocos caídas', { tested_at: '2026-11-03T10:00:00Z', summary: summary({ edge: 0.01, edge_low: -0.02, edge_high: 0.04, distinct: false, n: 12, days: 10 }) })
const untested = make(5, 'Antigua', { tested_at: null, summary: null })
const all = [untested, few, same, loses, wins]

const props = { saved: all, loading: false, pending: null as 'running' | 'unsaved' | null, onOpen: vi.fn(), onNew: vi.fn(), onResume: vi.fn(), onExample: vi.fn() }
const view = (over: Partial<typeof props> = {}) => render(<BacktestCollection {...props} {...over} />)
const headline = () => norm(document.querySelector('.headline')?.textContent ?? null)
const figs = () => within(screen.getByRole('group', { name: 'Cifras' }))
const figValue = (label: string) => norm(figs().getByText(label).closest('div')?.querySelector('dd')?.textContent ?? null)
const rowOf = (name: string) => within(screen.getByRole('table')).getByText(name).closest('tr') as HTMLElement
const names =() => Array.from(document.querySelectorAll('tbody th .sym')).map((e) => e.textContent)

describe('BacktestCollection', () => {
  it('la fecha «Probada» es la local: 23:30Z en Madrid es el día siguiente', () => {
    const prev = process.env.TZ
    process.env.TZ = 'Europe/Madrid'
    try {
      view({ saved: [make(9, 'De madrugada', { tested_at: '2026-11-10T23:30:00Z' })] })
      expect(norm(rowOf('De madrugada').textContent)).toContain('11 nov 2026')
    } finally {
      if (prev === undefined) delete process.env.TZ
      else process.env.TZ = prev
    }
  })

  it('headline_counts_by_verdict', () => {
    view()
    expect(headline()).toContain('1 de 4 pruebas ganan al azar')
    expect(headline()).toContain('1 pierde y 2 no se distinguen')
  })

  it('figures_and_best_edge', () => {
    view()
    expect(Array.from(document.querySelectorAll('.day-figure dt')).map((e) => e.textContent)).toEqual(['Ganan al azar', 'Mayor ventaja', 'Probadas'])
    expect(figValue('Ganan al azar')).toBe('1')
    expect(figValue('Probadas')).toBe('4 de 5')
    // misma forma que la columna Ventaja: a 20 ses. se omite, sin el margen
    expect(figValue('Mayor ventaja')).toBe('Gana RSI +1,2 p.')
  })

  it('best_edge_names_the_test_in_sans_with_title', () => {
    view()
    const who = figs().getByText('Gana RSI', { selector: '.fig-who' })
    expect(who).toHaveAttribute('title', 'Gana RSI')
    expect(who).not.toHaveClass('mono')
    expect(who.closest('dd')).toHaveClass('up')
    expect(figs().queryByRole('button')).toBeNull()
  })

  it('best_edge_is_a_dash_without_a_winner', () => {
    view({ saved: [loses] })
    expect(figValue('Mayor ventaja')).toBe('—')
    expect(document.querySelector('.fig-who')).toBeNull()
  })

  it('probadas_says_how_many_of_the_saved_ones', () => {
    view({ saved: [wins, loses] })
    expect(figValue('Probadas')).toBe('2 de 2')
  })

  it('best_edge_shows_horizon_when_not_20', () => {
    view({ saved: [make(6, 'Gana 10', { summary: summary({ days: 10 }) })] })
    expect(figValue('Mayor ventaja')).toBe('Gana 10 +1,2 p. a 10 ses.')
  })

  it('gana pero no se mantuvo en el tramo reservado', () => {
    const ho = { days: 20, n: 400, mean: 0.01, random_mean: 0.011, blocks: 30, edge: -0.001, edge_low: -0.01, edge_high: 0.008, distinct: false, verdict: 'same' as const }
    view({ saved: [make(6, 'Gana sin mantener', { summary: summary({ holdout: ho }) })] })
    expect(norm(rowOf('Gana sin mantener').querySelector('.bc-verdict')?.textContent ?? null)).toBe('Gana al azar · no se mantuvo')
  })

  it('« · no se mantuvo» sale en la clase gris, no en la verde', () => {
    const ho = { days: 20, n: 400, mean: 0.01, random_mean: 0.011, blocks: 30, edge: -0.001, edge_low: -0.01, edge_high: 0.008, distinct: false, verdict: 'same' as const }
    view({ saved: [make(6, 'Gana sin mantener', { summary: summary({ holdout: ho }) })] })
    const cell = rowOf('Gana sin mantener').querySelector('.bc-verdict') as HTMLElement
    const note = within(cell).getByText(/no se mantuvo/)
    expect(norm(note.textContent)).toBe('· no se mantuvo')
    expect(note).toHaveClass('bc-gray')
    expect(note.closest('.bc-verdict')).toBe(cell)
    expect(note.className).not.toMatch(/\bpos\b/)
  })

  it('pierde y no se mantuvo en el tramo reservado', () => {
    const ho = { days: 20, n: 40, mean: 0.01, random_mean: 0.005, blocks: 30, edge: 0.005, edge_low: -0.01, edge_high: 0.02, distinct: false, verdict: 'same' as const }
    const lost = make(7, 'Pierde sin mantener', { summary: summary({ edge: -0.008, edge_low: -0.012, edge_high: -0.004, holdout: ho }) })
    view({ saved: [lost] })
    expect(norm(rowOf('Pierde sin mantener').querySelector('.bc-verdict')?.textContent ?? null)).toBe('Pierde frente al azar · no se mantuvo')
  })

  it('gana y se mantiene: sin aviso', () => {
    const ho = { days: 20, n: 400, mean: 0.01, random_mean: 0.011, blocks: 30, edge: 0.004, edge_low: -0.01, edge_high: 0.018, distinct: false, verdict: 'same' as const }
    view({ saved: [make(6, 'Gana y mantiene', { summary: summary({ holdout: ho }) })] })
    expect(norm(rowOf('Gana y mantiene').querySelector('.bc-verdict')?.textContent ?? null)).toBe('Gana al azar')
  })

  it('headline_singular_wins', () => {
    view({ saved: [wins] })
    expect(headline()).toContain('1 de 1 prueba gana al azar')
    expect(headline()).toContain('0 pierden y 0 no se distinguen')
  })

  it('headline_singular_loses', () => {
    view({ saved: [loses, wins] })
    expect(headline()).toContain('1 de 2 pruebas ganan al azar')
    expect(headline()).toContain('1 pierde y 0 no se distinguen')
    view({ saved: [loses] })
    expect(headline()).toContain('1 pierde')
  })

  it('name_and_note_have_full_title', () => {
    const long = make(7, 'Una prueba con un nombre larguísimo que no cabe en la columna', { note: 'Nota muy larga que se corta con puntos suspensivos\nsegunda línea' })
    view({ saved: [long] })
    expect(screen.getByRole('button', { name: long.name })).toHaveAttribute('title', long.name)
    expect(document.querySelector('.bc-note')).toHaveAttribute('title', long.note)
  })

  it('no_winner_message', () => {
    view({ saved: [loses, same] })
    expect(figValue('Mayor ventaja')).toBe('—')
  })

  it('empty_state', async () => {
    const onNew = vi.fn()
    view({ saved: [], onNew })
    expect(headline()).toContain('Aún no hay pruebas guardadas')
    await userEvent.click(screen.getByRole('button', { name: 'Investigar nueva prueba' }))
    expect(onNew).toHaveBeenCalled()
  })

  it('rows_open_test', async () => {
    const onOpen = vi.fn()
    view({ onOpen })
    const row = rowOf('Gana RSI')
    const text = norm(row.textContent)
    expect(text).toContain('Solo funciona en bancos')
    expect(text).not.toContain('segunda línea')
    expect(text).toContain('Compra ficticia cuando')
    expect(text).toContain('Gana al azar')
    expect(text).toContain('+1,2 p. ± 0,5')
    expect(text).toContain('143')
    expect(text).toContain('6 nov 2026')
    expect(text).toContain('IBEX 35')
    expect(text).toContain('2016–2026')
    await userEvent.click(row)
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it('default_sort_tested_desc_untested_last', () => {
    view()
    expect(names()).toEqual(['Gana RSI', 'Igual SMA', 'Pierde MACD', 'Pocos caídas', 'Antigua'])
    const row = rowOf('Antigua')
    expect(norm(row.textContent)).toContain('Sin probar')
  })

  it('sort_by_edge', async () => {
    view()
    await userEvent.click(screen.getByRole('button', { name: 'Ventaja' }))
    expect(names()).toEqual(['Gana RSI', 'Pocos caídas', 'Igual SMA', 'Pierde MACD', 'Antigua'])
  })

  it('gray_unless_distinct', () => {
    view()
    const edge = (name: string) => rowOf(name).querySelector('td.bc-edge') as HTMLElement
    expect(edge('Gana RSI').className).toContain('bc-pos')
    expect(edge('Pierde MACD').className).toContain('bc-neg')
    expect(edge('Igual SMA').className).not.toMatch(/bc-(pos|neg)/)
    expect(edge('Pocos caídas').className).not.toMatch(/bc-(pos|neg)/)
    expect(norm(edge('Pocos caídas').textContent)).toContain('a 10 ses.')
  })

  it('una guardada con pocos periodos sale como «Pocos periodos», sin color', () => {
    const fp = make(6, 'Pocos tramos', { summary: summary({ blocks: 9, n: 42, distinct: false }) })
    view({ saved: [fp] })
    const cell = rowOf('Pocos tramos').querySelector('td.bc-verdict') as HTMLElement
    expect(norm(cell.textContent)).toBe('Pocos periodos')
    expect(cell.className).not.toMatch(/bc-(pos|neg)/)
    expect(screen.getByRole('button', { name: 'Veredicto' })).toHaveAttribute('title', 'Gana al azar, no se distingue, pocos casos, pocos periodos, pierde')
  })

  it('running_line', async () => {
    const onResume = vi.fn()
    view({ pending: 'running', onResume })
    const status = screen.getByRole('status')
    expect(norm(status.textContent)).toContain('Hay una prueba calculándose.')
    await userEvent.click(within(status).getByRole('button', { name: 'Ver' }))
    expect(onResume).toHaveBeenCalled()
  })

  it('unsaved_line', async () => {
    const onResume = vi.fn()
    view({ pending: 'unsaved', onResume })
    const status = screen.getByRole('status')
    expect(norm(status.textContent)).toContain('Hay una prueba sin guardar.')
    await userEvent.click(within(status).getByRole('button', { name: 'Ver' }))
    expect(onResume).toHaveBeenCalled()
  })

  it('no_pending_no_line', () => {
    view()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('disclaimer_visible', () => {
    view()
    expect(screen.getByText(/Resultado pasado, no promesa\./)).toBeTruthy()
  })

  it('la tabla lee verdict y holds del summary', () => {
    // Cifras que dirían «gana»; el servidor dice «pierde» y «no se mantuvo»
    const served = make(6, 'Del servidor', { summary: summary({ verdict: 'loses', holds: 'no' }) })
    const wins2 = make(7, 'Gana del servidor', { summary: summary({ verdict: 'wins', holds: 'yes', edge: 0.001, distinct: false }) })
    view({ saved: [served, wins2] })
    expect(norm(rowOf('Del servidor').querySelector('.bc-verdict')?.textContent ?? null)).toBe('Pierde frente al azar · no se mantuvo')
    expect(norm(rowOf('Gana del servidor').querySelector('.bc-verdict')?.textContent ?? null)).toBe('Gana al azar')
  })

  describe('ejemplos', () => {
    const LABELS = [
      'Cae más de un 10 % en 5 sesiones · IBEX 35',
      'La media de 50 cruza sobre la de 200 · S&P 500',
      'RSI(14) por debajo de 30 · IBEX 35 y S&P 500',
    ]
    const onExample = vi.fn()

    it('sin pruebas guardadas salen los tres ejemplos con su texto literal bajo «Aquí irán las pruebas que guardes…»', () => {
      view({ saved: [], onExample })
      const empty = screen.getByText(/Aquí irán las pruebas que guardes/)
      for (const label of LABELS) {
        const b = screen.getByRole('button', { name: label })
        expect(empty.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    })

    it('con una prueba guardada los ejemplos desaparecen', () => {
      view({ saved: [wins], onExample })
      for (const label of LABELS) expect(screen.queryByRole('button', { name: label })).toBeNull()
    })

    it('mientras carga no salen', () => {
      view({ saved: [], loading: true, onExample })
      for (const label of LABELS) expect(screen.queryByRole('button', { name: label })).toBeNull()
    })

    it('un ejemplo llama a onExample con su definición', async () => {
      const fn = vi.fn()
      view({ saved: [], onExample: fn })
      await userEvent.click(screen.getByRole('button', { name: LABELS[0] }))
      expect(fn).toHaveBeenCalledTimes(1)
      const ex = fn.mock.calls[0][0]
      expect(ex.label).toBe(LABELS[0])
      expect(ex.definition.groups).toEqual([[{ type: 'drop_pct', pct: 0.1, sessions: 5 }]])
      expect(ex.definition.universes).toEqual(['ibex35'])
    })
  })
})
