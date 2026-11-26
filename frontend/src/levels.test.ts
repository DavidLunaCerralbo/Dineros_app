import { describe, expect, it } from 'vitest'
import type { AnalysisZone } from './analysisApi'
import { nearLevels, numberLevels } from './levels'

const z = (id: string, role: AnalysisZone['role'], low: number, high: number): AnalysisZone => ({
  id,
  role,
  low,
  high,
  touches: 2,
  strength: 1,
  last_touch: null,
  broken_at: null,
  flipped: false,
  extreme: null,
  distance_atr: null,
})

describe('numberLevels', () => {
  it('numbers_by_closeness_to_price', () => {
    const zones = [
      z('r2', 'resistance', 204, 211),
      z('s2', 'support', 166, 172),
      z('r1', 'resistance', 192, 198),
      z('s1', 'support', 173, 179),
    ]
    const { labels: m, ordered } = numberLevels(zones, 186.64)
    expect(m.get('s1')).toBe('S1')
    expect(m.get('s2')).toBe('S2')
    expect(m.get('r1')).toBe('R1')
    expect(m.get('r2')).toBe('R2')
    expect(m.size).toBe(4)
    expect(ordered.support.map((x) => x.id)).toEqual(['s1', 's2'])
    expect(ordered.resistance.map((x) => x.id)).toEqual(['r1', 'r2'])
  })

  it('empty_without_zones', () => {
    const n = numberLevels([], 10)
    expect(n.labels.size).toBe(0)
    expect(n.ordered).toEqual({ support: [], resistance: [] })
  })
})

describe('nearLevels', () => {
  it('nearLevels deja las zonas a menos del 20 % y cuenta las ocultas', () => {
    // Precio 100: el centro en 119,9 entra; en 120,0 no
    const zones = [z('r1', 'resistance', 119.8, 120), z('r2', 'resistance', 119.9, 120.1), z('s1', 'support', 79, 81), z('s2', 'support', 99, 101)]
    const { shown, hidden } = nearLevels(zones, 100)
    expect(shown.map((x) => x.id).sort()).toEqual(['r1', 's2'])
    expect(hidden).toBe(2)
  })

  it('sin cercanas en un lado, entra la más fuerte de ese lado', () => {
    const zones = [
      { ...z('r1', 'resistance', 150, 160), strength: 1 },
      { ...z('r2', 'resistance', 170, 180), strength: 3 },
      { ...z('s1', 'support', 99, 101), strength: 1 },
    ]
    const { shown, hidden } = nearLevels(zones, 100)
    expect(shown.map((x) => x.id).sort()).toEqual(['r2', 's1'])
    expect(hidden).toBe(1)
  })

  it('con precio nulo entran todas', () => {
    const zones = [z('r1', 'resistance', 500, 510), z('s1', 'support', 1, 2)]
    expect(nearLevels(zones, null)).toEqual({ shown: zones, hidden: 0 })
  })
})
