import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BacktestBuilder from './BacktestBuilder'
import { buildDefinition, conditionPhrase, draftFromDefinition, emptyDraft, type Draft } from './BacktestBuilder.helpers'
import type { Definition, Groups } from './backtestApi'
import { useEvidence, type Evidence, type EvidenceCondition } from './evidenceApi'
import { searchSymbols, type SymbolHit } from './symbolsApi'

vi.mock('./symbolsApi')
vi.mock('./evidenceApi', async (orig) => ({ ...(await orig<typeof import('./evidenceApi')>()), useEvidence: vi.fn() }))

const cond = (evidence: EvidenceCondition['evidence']) => ({ evidence }) as EvidenceCondition
const evidenceOf = (u: Partial<Record<'ibex35' | 'sp500', Record<string, EvidenceCondition['evidence']>>>): Evidence => ({
  version: 1, generated_at: null, seed: null,
  universes: Object.fromEntries(
    Object.entries(u).map(([k, conds]) => [k, { symbols: 1, data_until: '', start: '', conditions: Object.fromEntries(Object.entries(conds!).map(([c, e]) => [c, cond(e)])), detection: {} }]),
  ),
})

beforeEach(() => {
  vi.mocked(useEvidence).mockReturnValue(null)
})

const hit = (symbol: string, name: string): SymbolHit => ({
  symbol, name, exchange: 'Nasdaq', type: 'EQUITY', in_watchlist: false, in_portfolio: false,
})

let last: Draft

function Harness({ initial }: { initial?: Draft }) {
  const [draft, setDraft] = useState<Draft>(initial ?? emptyDraft(['AAPL']))
  useEffect(() => {
    last = draft
  })
  return <BacktestBuilder draft={draft} setDraft={setDraft} />
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const norm = (s: string | null) => (s ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()

async function pick(user: ReturnType<typeof userEvent.setup>, index: number, type: string) {
  await user.selectOptions(screen.getAllByLabelText('Condición')[index], type)
}

describe('BacktestBuilder', () => {
  it('groups_are_cards_with_visible_and', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: '+ Añadir condición (y)' }))
    const g1 = screen.getByRole('group', { name: 'Grupo 1' })
    expect(within(g1).getByText('y')).toBeInTheDocument()
    expect(screen.queryByText('o')).toBeNull()
    await user.click(screen.getByRole('button', { name: '+ Añadir alternativa (o)' }))
    expect(screen.getAllByRole('group', { name: /Grupo/ })).toHaveLength(2)
    expect(screen.getAllByText('o')).toHaveLength(1)
  })

  it('add_buttons_have_text', () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: '+ Añadir condición (y)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Añadir alternativa (o)' })).toBeInTheDocument()
  })

  it('phrase_reads_condition', () => {
    const txt = conditionPhrase([[{ type: 'drop_pct', pct: 0.05, sessions: 5 }, { type: 'rsi', side: 'below', threshold: 30 }], [{ type: 'touch_ma', ma: 50 }]])
    expect(norm(txt)).toBe('Compra ficticia cuando cae más de 5 % en 5 sesiones y RSI(14) por debajo de 30, o cuando toca la MM50.')
  })

  it('phrase_updates_on_edit', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'drop_pct')
    const phrase = screen.getByTestId('bt-condition-phrase')
    expect(norm(phrase.textContent)).toContain('cae más de 5 % en 5 sesiones')
    const input = screen.getByLabelText('Porcentaje')
    await user.clear(input)
    await user.type(input, '8')
    expect(norm(phrase.textContent)).toContain('cae más de 8 % en 5 sesiones')
    expect(phrase.querySelector('strong')).not.toBeNull()
  })

  it('new_conditions_build_definition', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const cases: [string, Record<string, unknown>][] = [
      ['touch_support', { type: 'touch_support' }],
      ['break_resistance', { type: 'break_resistance' }],
      ['pattern_confirmed', { type: 'pattern_confirmed', pattern: 'double_bottom' }],
      ['gap', { type: 'gap', direction: 'up' }],
      ['vs_index', { type: 'vs_index', side: 'above', pct: 0.1 }],
      ['atr_move', { type: 'atr_move', mult: 2, direction: 'up' }],
    ]
    for (const [type, expected] of cases) {
      await pick(user, 0, type)
      expect(buildDefinition(last).definition?.groups[0][0]).toEqual(expected)
    }
    await pick(user, 0, 'pattern_confirmed')
    expect(within(screen.getByLabelText('Patrón')).getAllByRole('option')).toHaveLength(9)
    const names = within(screen.getByLabelText('Patrón')).getAllByRole('option').map((o) => o.textContent)
    expect(names).toEqual(expect.arrayContaining(['Triple suelo', 'Triple techo', 'Rectángulo']))
  })

  it('triple suelo, triple techo y rectángulo van junto a sus parejas', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'pattern_confirmed')
    const names = within(screen.getByLabelText('Patrón')).getAllByRole('option').map((o) => o.textContent)
    expect(names).toEqual([
      'Doble suelo', 'Triple suelo', 'Doble techo', 'Triple techo', 'Hombro-cabeza-hombro', 'HCH invertido', 'Triángulo', 'Rectángulo', 'Bandera alta y estrecha',
    ])
  })

  it('«Reservar los últimos» sigue el patrón etiqueta sobre campo', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Cambiar' }))
    const input = screen.getByLabelText('Reservar los últimos años')
    const label = input.closest('label')!
    expect(label.parentElement).toHaveClass('bt-fields')
    // Como «Desde» o «Comisión»: el texto de la etiqueta primero y el campo después, sin texto suelto tras el campo
    expect(label.firstChild?.textContent).toBe('Reservar los últimos años')
    expect(label.lastChild).toBe(input)
  })

  it('default_dates_visible', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const today = new Date()
    const from = new Date(today.getFullYear() - 10, today.getMonth(), today.getDate())
    expect(last.start).toBe(iso(from))
    expect(last.end).toBe(iso(today))
    await user.click(screen.getByRole('button', { name: 'Cambiar' }))
    expect(screen.getByLabelText('Desde')).toHaveValue(iso(from))
    expect(screen.getByLabelText('Hasta')).toHaveValue(iso(today))
    expect(screen.getByText(/ – /)).toBeInTheDocument()
  })

  it('default_dates_travel_as_null', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'drop_pct')
    // Con las fechas por defecto la prueba guardada sigue siendo «los últimos 10 años hasta hoy»
    expect(buildDefinition(last).definition).toMatchObject({ start: null, end: null })
    // Una fecha elegida a mano viaja tal cual; la otra, que sigue siendo la de por defecto, no
    expect(buildDefinition({ ...last, start: '2018-03-01' }).definition).toMatchObject({ start: '2018-03-01', end: null })
    expect(buildDefinition({ ...last, end: '2024-06-30' }).definition).toMatchObject({ start: null, end: '2024-06-30' })
    // Los campos siguen enseñando las fechas
    await user.click(screen.getByRole('button', { name: 'Cambiar' }))
    expect(screen.getByLabelText('Desde')).toHaveValue(last.start)
    expect(screen.getByLabelText('Hasta')).toHaveValue(last.end)
  })

  it('old_saved_fills_dates', () => {
    const def: Definition = {
      symbols: ['AAPL'], universes: [], start: null, end: null, horizons: [5], cost: 0.002, cooldown: 5,
      groups: [[{ type: 'rsi', side: 'below', threshold: 30 }]],
    }
    const d = draftFromDefinition(def)
    expect(d.start).toBe(emptyDraft().start)
    expect(d.end).toBe(emptyDraft().end)
    expect(d.start).not.toBe('')
  })

  it('remove_buttons_44px', () => {
    render(<Harness />)
    for (const b of screen.getAllByRole('button', { name: /^Quitar/ })) expect(b).toHaveClass('bt-hit')
  })

  describe('buscador de símbolos', () => {
    beforeEach(() => {
      vi.mocked(searchSymbols).mockReset()
      vi.mocked(searchSymbols).mockImplementation(async (q: string) =>
        ['apple', 'aple'].includes(q.toLowerCase()) ? [hit('AAPL', 'Apple')] : [])
    })

    it('añade eligiendo una sugerencia', async () => {
      const user = userEvent.setup()
      render(<Harness initial={emptyDraft([])} />)
      await user.type(screen.getByLabelText('Añadir símbolo'), 'apple')
      await user.click(await screen.findByRole('option', { name: /Apple/ }))
      expect(within(screen.getByLabelText('Acciones elegidas')).getByText('AAPL')).toBeInTheDocument()
      expect(last.symbols).toEqual(['AAPL'])
    })

    it('varios símbolos de una vez', async () => {
      const user = userEvent.setup()
      render(<Harness initial={emptyDraft([])} />)
      await user.type(screen.getByLabelText('Añadir símbolo'), 'AAPL, MSFT{Enter}')
      expect(last.symbols).toEqual(['AAPL', 'MSFT'])
    })

    it('nombre sin coincidencia', async () => {
      const user = userEvent.setup()
      render(<Harness initial={emptyDraft([])} />)
      await user.type(screen.getByLabelText('Añadir símbolo'), 'aple{Enter}')
      expect(await screen.findByText('¿Querías decir…?')).toBeInTheDocument()
      expect(last.symbols).toEqual([])
    })
  })

  describe('filtro por sector e industria', () => {
    const groups = (pending = false): Groups => ({
      sectors: [
        {
          key: 'financial-services', name: 'Financial Services', count: 20, symbols: ['JPM', 'BAC', 'RF', 'KEY', 'ZZZ'],
          industries: [{ key: 'banks-regional', name: 'Banks - Regional', count: 14, symbols: ['RF', 'KEY', 'ZZZ'] }],
        },
        { key: 'technology', name: 'Technology', count: 80, symbols: ['MSFT'], industries: [{ key: 'software', name: 'Software', count: 80, symbols: ['MSFT'] }] },
      ],
      unclassified: ['FISV'],
      pending,
    })
    let responses: Groups[]
    let urls: string[]

    beforeEach(() => {
      urls = []
      responses = [groups()]
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        urls.push(String(url))
        const body = responses.length > 1 ? responses.shift() : responses[0]
        return new Response(JSON.stringify(body), { status: 200 })
      }))
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    const withIndex = (symbols: string[] = []) => ({ ...emptyDraft(symbols), universes: ['sp500'] })

    it('sin índice no hay filtro', () => {
      render(<Harness initial={emptyDraft(['AAPL'])} />)
      expect(screen.queryByRole('button', { name: /^Solo/ })).toBeNull()
      expect(urls).toEqual([])
    })

    it('lista sectores con sus industrias y número', async () => {
      const user = userEvent.setup()
      render(<Harness initial={withIndex()} />)
      await user.click(await screen.findByRole('button', { name: /^Solo/ }))
      expect(urls[0]).toBe('/api/classification/groups/?universes=sp500')
      expect(screen.getByLabelText('Financial Services · 20')).toBeInTheDocument()
      expect(screen.getByLabelText('Banks - Regional · 14')).toBeInTheDocument()
      expect(screen.getByLabelText('Technology · 80')).toBeInTheDocument()
    })

    it('marcar una industria la añade como chip quitable y cuenta solo las del filtro', async () => {
      const user = userEvent.setup()
      render(<Harness initial={withIndex(['AAPL', 'RF'])} />)
      await user.click(await screen.findByRole('button', { name: /^Solo/ }))
      await user.click(screen.getByLabelText('Banks - Regional · 14'))
      const chips = screen.getByLabelText('Acciones elegidas')
      expect(within(chips).getByText('Banks - Regional')).toBeInTheDocument()
      expect(last.industries).toEqual(['banks-regional'])
      // RF, KEY y ZZZ son de la industria y están en la prueba (por el índice)
      expect(screen.getByText(/3 acciones de Banks - Regional/)).toBeInTheDocument()
      expect(norm(screen.getByTestId('bt-condition-phrase').textContent)).toBe('Elige una condición y aquí se leerá la compra ficticia completa.')
      await user.click(within(chips).getByRole('button', { name: 'Quitar Banks - Regional' }))
      expect(last.industries).toEqual([])
      expect(screen.queryByText(/de Banks - Regional/)).toBeNull()
    })

    it('la frase de la prueba dice el filtro', async () => {
      const user = userEvent.setup()
      render(<Harness initial={withIndex()} />)
      await pick(user, 0, 'new_high')
      await user.click(await screen.findByRole('button', { name: /^Solo/ }))
      await user.click(screen.getByLabelText('Banks - Regional · 14'))
      expect(norm(screen.getByTestId('bt-condition-phrase').textContent)).toBe('Compra ficticia cuando marca un nuevo máximo de 52 semanas, sobre 3 acciones de Banks - Regional.')
    })

    it('las casillas de «Solo…» salen en español y lo que se guarda son las claves inglesas', async () => {
      responses = [{
        sectors: [{
          key: 'technology', name: 'Tecnología', name_en: 'Technology', count: 80, symbols: ['MSFT'],
          industries: [{ key: 'software-application', name: 'Software - Aplicaciones', name_en: 'Software - Application', count: 40, symbols: ['MSFT'] }],
        }],
        unclassified: [],
        pending: false,
      }]
      const user = userEvent.setup()
      render(<Harness initial={withIndex()} />)
      await user.click(await screen.findByRole('button', { name: /^Solo/ }))
      expect(screen.queryByLabelText('Technology · 80')).toBeNull()
      await user.click(screen.getByLabelText('Tecnología · 80'))
      await user.click(screen.getByLabelText('Software - Aplicaciones · 40'))
      expect(last.sectors).toEqual(['technology'])
      expect(last.industries).toEqual(['software-application'])
    })

    it('un sector marcado va en sectors', async () => {
      const user = userEvent.setup()
      render(<Harness initial={withIndex()} />)
      await user.click(await screen.findByRole('button', { name: /^Solo/ }))
      await user.click(screen.getByLabelText('Technology · 80'))
      expect(last.sectors).toEqual(['technology'])
      await pick(user, 0, 'new_high')
      expect(buildDefinition(last).definition).toMatchObject({ sectors: ['technology'] })
    })

    it('la definición enviada lleva industries y sin filtro queda como hoy', async () => {
      const user = userEvent.setup()
      render(<Harness initial={withIndex()} />)
      await pick(user, 0, 'new_high')
      expect(buildDefinition(last).definition).not.toHaveProperty('sectors')
      expect(buildDefinition(last).definition).not.toHaveProperty('industries')
      await user.click(await screen.findByRole('button', { name: /^Solo/ }))
      await user.click(screen.getByLabelText('Banks - Regional · 14'))
      expect(buildDefinition(last).definition).toMatchObject({ industries: ['banks-regional'] })
      expect(buildDefinition(last).definition).not.toHaveProperty('sectors')
    })

    it('una prueba guardada antigua deja el filtro vacío', () => {
      const def: Definition = {
        symbols: ['AAPL'], universes: ['sp500'], start: null, end: null, horizons: [5], cost: 0.002, cooldown: 5,
        groups: [[{ type: 'rsi', side: 'below', threshold: 30 }]],
      }
      const d = draftFromDefinition(def)
      expect(d.sectors).toEqual([])
      expect(d.industries).toEqual([])
      expect(buildDefinition(d).definition).not.toHaveProperty('industries')
      expect(draftFromDefinition({ ...def, sectors: ['energy'], industries: ['oil-gas-e-p'] })).toMatchObject({ sectors: ['energy'], industries: ['oil-gas-e-p'] })
    })

    it('pending avisa y vuelve a pedir a los 3 s', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      responses = [groups(true), groups(false)]
      render(<Harness initial={withIndex()} />)
      expect(await screen.findByText('Leyendo sectores de Yahoo…')).toBeInTheDocument()
      expect(urls).toHaveLength(1)
      await act(async () => { await vi.advanceTimersByTimeAsync(3100) })
      expect(urls).toHaveLength(2)
      expect(screen.queryByText('Leyendo sectores de Yahoo…')).toBeNull()
    })
  })

  it('holdout_field_after_until_default_3', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Cambiar' }))
    const labels = Array.from(document.querySelectorAll('.bt-fields label')).map((l) => norm(l.textContent))
    expect(labels.indexOf('Reservar los últimos años')).toBe(labels.indexOf('Hasta') + 1)
    expect(screen.getByLabelText('Reservar los últimos años')).toHaveValue('3')
    expect(emptyDraft().holdout).toBe('3')
  })

  it('holdout_travels_as_number', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'drop_pct')
    expect(buildDefinition(last).definition?.holdout_years).toBe(3)
    expect(buildDefinition({ ...last, holdout: '2' }).definition?.holdout_years).toBe(2)
    expect(buildDefinition({ ...last, holdout: '0' }).definition?.holdout_years).toBe(0)
  })

  it('holdout_invalid_is_missing', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'drop_pct')
    for (const bad of ['6', '-1', '1,5', '', 'x']) {
      expect(buildDefinition({ ...last, holdout: bad })).toEqual({ definition: null, missing: ['un valor válido en los ajustes'] })
    }
  })

  it('holdout_in_settings_phrase', () => {
    render(<Harness initial={{ ...emptyDraft(['AAPL']), holdout: '3' }} />)
    expect(norm(document.querySelector('.bt-phrase')?.textContent ?? '')).toMatch(/· reserva 3 años/)
  })

  it('holdout_zero_says_nothing', () => {
    render(<Harness initial={{ ...emptyDraft(['AAPL']), holdout: '0' }} />)
    expect(document.querySelector('.bt-phrase')?.textContent).not.toMatch(/reserva/)
  })

  it('old_saved_loads_holdout_3', () => {
    const def: Definition = {
      symbols: ['AAPL'], universes: [], start: null, end: null, horizons: [5], cost: 0.002, cooldown: 5,
      groups: [[{ type: 'rsi', side: 'below', threshold: 30 }]],
    }
    expect(draftFromDefinition(def).holdout).toBe('3')
    expect(draftFromDefinition({ ...def, holdout_years: 1 }).holdout).toBe('1')
  })

  it('la frase de un patrón con sigla conserva sus mayúsculas', () => {
    expect(conditionPhrase([[{ type: 'pattern_confirmed', pattern: 'inverse_head_shoulders' }]])).toContain('se confirma un patrón: HCH invertido')
  })

  it('la línea sin evidencia dice «lo que sigue no ha superado la medición contra el azar a 20 sesiones»', async () => {
    for (const kind of ['no', 'unconfirmed'] as const) {
      vi.mocked(useEvidence).mockReturnValue(evidenceOf({ ibex35: { 'pattern:double_bottom': kind }, sp500: { 'pattern:double_bottom': kind } }))
      const user = userEvent.setup()
      const { unmount } = render(<Harness />)
      await pick(user, 0, 'pattern_confirmed')
      expect(screen.getByText('Sin evidencia en el IBEX 35 y el S&P 500: lo que sigue no ha superado la medición contra el azar a 20 sesiones.')).toBeInTheDocument()
      unmount()
    }
  })

  it('evidence_line_names_both_universes', async () => {
    vi.mocked(useEvidence).mockReturnValue(evidenceOf({ ibex35: { 'pattern:double_bottom': 'no' }, sp500: { 'pattern:double_bottom': 'no' } }))
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'pattern_confirmed')
    expect(screen.getByText(/^Sin evidencia en el IBEX 35 y el S&P 500: /)).toBeInTheDocument()
    expect(document.querySelector('p.bt-sub')).not.toBeNull()
  })

  it('evidence_line_names_only_universes_in_file', async () => {
    vi.mocked(useEvidence).mockReturnValue(evidenceOf({ ibex35: { 'pattern:double_bottom': 'no' } }))
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'pattern_confirmed')
    expect(screen.getByText(/^Sin evidencia en el IBEX 35: lo que sigue no ha superado/)).toBeInTheDocument()
  })

  it('evidence_line_absent_if_any_universe_yes', async () => {
    vi.mocked(useEvidence).mockReturnValue(evidenceOf({ ibex35: { 'pattern:double_bottom': 'no' }, sp500: { 'pattern:double_bottom': 'yes' } }))
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'pattern_confirmed')
    expect(screen.queryByText(/Sin evidencia/)).toBeNull()
  })

  it('evidence_touch_support_uses_zone_key', async () => {
    vi.mocked(useEvidence).mockReturnValue(evidenceOf({ ibex35: { 'zone:touch_support': 'no' }, sp500: { 'zone:touch_support': 'no' } }))
    const user = userEvent.setup()
    render(<Harness />)
    await pick(user, 0, 'touch_support')
    expect(screen.getByText(/^Sin evidencia en el IBEX 35 y el S&P 500/)).toBeInTheDocument()
  })
})
