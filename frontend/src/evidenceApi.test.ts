import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const forma = { version: 1, generated_at: '2026-11-08T08:00:00Z', seed: 20261110, universes: {} }
const vacia = { version: 1, generated_at: null, seed: null, universes: {} }

describe('fetchEvidence', () => {
  beforeEach(() => {
    vi.resetModules()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('dos llamadas hacen una sola petición', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(forma), { status: 200 }))
    vi.stubGlobal('fetch', f)
    const { fetchEvidence } = await import('./evidenceApi')
    const [a, b] = await Promise.all([fetchEvidence(), fetchEvidence()])
    expect(f).toHaveBeenCalledTimes(1)
    expect(a).toEqual(forma)
    expect(b).toEqual(forma)
  })

  it('un fallo devuelve la forma vacía y la siguiente llamada vuelve a pedir', async () => {
    const f = vi.fn().mockRejectedValueOnce(new Error('red')).mockResolvedValue(new Response(JSON.stringify(forma), { status: 200 }))
    vi.stubGlobal('fetch', f)
    const { fetchEvidence } = await import('./evidenceApi')
    expect(await fetchEvidence()).toEqual(vacia)
    expect(await fetchEvidence()).toEqual(forma)
    expect(f).toHaveBeenCalledTimes(2)
  })
})

describe('holdout_years', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  it('el universo trae holdout_years', async () => {
    vi.resetModules()
    const universe = { symbols: 35, data_until: '2026-11-07', start: '2016-11-07', holdout_years: 3, conditions: {}, detection: {} }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...forma, universes: { ibex35: universe } }), { status: 200 })))
    const { fetchEvidence } = await import('./evidenceApi')
    const e = await fetchEvidence()
    const years: number | undefined = e.universes.ibex35?.holdout_years
    expect(years).toBe(3)
    const typed: import('./evidenceApi').EvidenceUniverse = universe
    expect(typed.holdout_years).toBe(3)
  })
})

describe('ARTICLE', () => {
  it('la bandera es femenina y el resto masculino', async () => {
    const { ARTICLE } = await import('./evidenceApi')
    expect(ARTICLE.high_tight_flag).toBe('la')
    expect(ARTICLE.double_bottom).toBeUndefined()
  })
})

describe('helpers', () => {
  it('familyOf, universeFor y labeled', async () => {
    const m = await import('./evidenceApi')
    expect(m.familyOf('triangle_asc')).toBe('triangle')
    expect(m.familyOf('triangle_desc')).toBe('triangle')
    expect(m.familyOf('triangle_sym')).toBe('triangle')
    expect(m.familyOf('double_bottom')).toBe('double_bottom')
    expect(m.universeFor('^IBEX')).toBe('ibex35')
    expect(m.universeFor('^GSPC')).toBe('sp500')
    expect(m.universeFor('^STOXX50E')).toBe('sp500')
    expect(m.UNIVERSE_NAME).toEqual({ ibex35: 'IBEX 35', sp500: 'S&P 500' })
    expect(m.labeled(undefined)).toBe(false)
  })
})
