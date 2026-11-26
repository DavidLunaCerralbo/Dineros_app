import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import BacktestGroups from './BacktestGroups'
import type { GroupHorizon, GroupResult } from './backtestApi'
import type { Verdict } from './verdictText'

const sp = (s: string | null) => (s ?? '').replace(/\s/g, ' ')

// Lo que el servidor pone en cada fila; aquí solo para armar los datos de las pruebas, el cliente no lo calcula
const withVerdict = (h: Omit<GroupHorizon, 'verdict'> & { verdict?: Verdict }): GroupHorizon => ({
  ...h,
  verdict: h.verdict ?? (h.n < 30 ? 'few' : h.blocks != null && h.blocks < 20 ? 'few_periods' : h.distinct && (h.edge ?? 0) > 0 ? 'wins' : h.distinct && (h.edge ?? 0) < 0 ? 'loses' : 'same'),
})

const group = (name: string, key: string | null, h20: object = {}, symbols = 4): GroupResult => ({
  key, name, symbols,
  horizons: [
    { days: 5, n: 99, mean: 0.5, random_mean: 0.5, edge: 0.5, edge_low: 0.4, edge_high: 0.6, distinct: true },
    { days: 20, n: 52, mean: 0.031, random_mean: 0.012, edge: 0.019, edge_low: 0.006, edge_high: 0.032, distinct: true, ...h20 },
  ].map(withVerdict),
})
const sectors = [
  group('Technology', 'technology'),
  group('Energy', 'energy', { mean: 0.004, random_mean: 0.006, edge: -0.002, edge_low: -0.012, edge_high: 0.008, distinct: false, n: 41 }, 7),
]
const industries = [group('Software', 'software'), group('Banks - Regional', 'banks-regional', { edge: -0.02, edge_low: -0.03, edge_high: -0.01 })]

const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)

describe('BacktestGroups', () => {
  it('una fila por grupo con las cifras del plazo', () => {
    render(<BacktestGroups bySector={sectors} byIndustry={industries} days={20} />)
    const [tech, energy] = bodyRows()
    const t = Array.from(tech.querySelectorAll('th,td')).map((c) => sp(c.textContent))
    expect(t[0]).toBe('Technology')
    expect(t[1]).toBe('4')
    expect(t[2]).toBe('52')
    expect(t[3]).toBe('+3,1 %')
    expect(t[4]).toBe('+1,2 %')
    expect(t[5]).toContain('+1,9 p.')
    expect(t[5]).toContain('+0,6 a +3,2 p.')
    expect(t[6]).toBe('Sí')
    expect(Array.from(energy.querySelectorAll('th,td')).map((c) => sp(c.textContent))[6]).toBe('No')
    expect(sp(energy.textContent)).toContain('−1,2 a +0,8 p.')
  })

  it('el color solo si el intervalo no toca 0', () => {
    render(<BacktestGroups bySector={sectors} byIndustry={industries} days={20} />)
    const [tech, energy] = bodyRows()
    expect(within(tech).getByText(/\+1,9 p\./).closest('td')).toHaveClass('pos')
    const cls = within(energy).getByText(/−0,2 p\./).closest('td')!.className
    expect(cls).toMatch(/\bmuted\b/)
    expect(cls).not.toMatch(/\b(pos|neg)\b/)
  })

  it('el selector cambia entre sector e industria', async () => {
    const user = userEvent.setup()
    render(<BacktestGroups bySector={sectors} byIndustry={industries} days={20} />)
    expect(screen.getByRole('button', { name: 'Por sector' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Technology')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Por industria' }))
    expect(screen.getByRole('button', { name: 'Por industria' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Banks - Regional')).toBeInTheDocument()
    expect(screen.queryByText('Technology')).toBeNull()
    expect(within(bodyRows()[1]).getByText(/−2,0 p\./).closest('td')).toHaveClass('neg')
  })

  it('el desglose por sector dice «Pocos periodos» (gris) donde la tabla por plazo lo dice', () => {
    const few = group('Utilities', 'utilities', { n: 40, blocks: 9, distinct: true })
    render(<BacktestGroups bySector={[few, sectors[0]]} days={20} />)
    const [fewRow, techRow] = bodyRows()
    const cell = within(fewRow).getByText('Pocos periodos')
    expect(cell).toHaveClass('muted')
    expect(within(techRow).queryByText('Pocos periodos')).toBeNull()
    expect(within(techRow).getByText('Sí')).toBeInTheDocument()
  })

  it('«Pocos periodos» sale del verdict de la fila', () => {
    // n y blocks no lo justifican: manda lo que dice el servidor
    const served = group('Utilities', 'utilities', { n: 400, blocks: 38, distinct: true, verdict: 'few_periods' })
    render(<BacktestGroups bySector={[served, sectors[0]]} days={20} />)
    const [servedRow, techRow] = bodyRows()
    expect(within(servedRow).getByText('Pocos periodos')).toHaveClass('muted')
    expect(within(techRow).queryByText('Pocos periodos')).toBeNull()
  })

  it('sin grupos no sale', () => {
    const { container, rerender } = render(<BacktestGroups days={20} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<BacktestGroups bySector={[]} byIndustry={[]} days={20} />)
    expect(container).toBeEmptyDOMElement()
  })
})
