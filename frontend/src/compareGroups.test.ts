import { describe, expect, it } from 'vitest'
import { loadingText, type CompareItem, type CompareKind } from './compareApi'
import { groupOptions } from './compareGroups'
import type { Groups } from './backtestApi'

const item = (
  id: string,
  kind: CompareKind,
  sector: string | null,
  industry: string | null,
): CompareItem => ({
  id,
  kind,
  name: `N ${id}`,
  currency: null,
  values: [],
  band: null,
  members_in: null,
  members_total: null,
  figures: { total_return: null, annualized: null, volatility: null, max_drawdown: null },
  p25_total: null,
  p75_total: null,
  rank: null,
  ter: null,
  sector: sector ? { key: sector, name: `S ${sector}` } : null,
  industry: industry ? { key: industry, name: `I ${industry}` } : null,
})

const groups = (sectors: Record<string, number>, industries: Record<string, number>): Groups => ({
  sectors: Object.entries(sectors).map(([key, count]) => ({
    key,
    name: key,
    count,
    symbols: [],
    industries: Object.entries(industries).map(([k, c]) => ({ key: k, name: k, count: c, symbols: [] })),
  })),
  unclassified: [],
  pending: false,
})

describe('groupOptions', () => {
  it('une dos acciones del mismo sector con distinta industria', () => {
    const items = [item('s:A', 'EQUITY', 'u', 'u-a'), item('s:B', 'EQUITY', 'u', 'u-b')]
    const r = groupOptions(items, [], null)
    expect(r.sectors).toHaveLength(1)
    expect(r.sectors[0].id).toBe('sector:u')
    expect(r.sectors[0].companies).toEqual([
      { id: 's:A', name: 'N s:A' },
      { id: 's:B', name: 'N s:B' },
    ])
    expect(r.industries.map((o) => o.id)).toEqual(['industry:u-a', 'industry:u-b'])
  })

  it('ignora índices, fondos y acciones sin sector', () => {
    const items = [item('i:X', 'INDEX', 'u', 'u-a'), item('f:Y', 'FUND', 'u', 'u-a'), item('s:Z', 'EQUITY', null, null)]
    expect(groupOptions(items, [], null)).toEqual({ sectors: [], industries: [] })
    expect(groupOptions([], [], null)).toEqual({ sectors: [], industries: [] })
  })

  it('saca count del groups por clave y calcula available', () => {
    const items = [item('s:A', 'EQUITY', 'u', 'u-a'), item('s:B', 'EQUITY', 'v', 'v-b')]
    const g = groups({ u: 5, v: 0 }, { 'u-a': 2 })
    const r = groupOptions(items, [], g)
    expect(r.sectors.map((o) => [o.count, o.available])).toEqual([[5, true], [0, false]])
    expect(r.industries.map((o) => [o.count, o.available])).toEqual([[2, true], [0, false]])
  })

  it('con groups null: count null y available true', () => {
    const r = groupOptions([item('s:A', 'EQUITY', 'u', 'u-a')], [], null)
    expect(r.sectors[0]).toMatchObject({ count: null, available: true })
  })

  it('con groups pending, un recuento 0 o ausente es desconocido y está disponible', () => {
    const items = [item('s:A', 'EQUITY', 'u', 'u-a'), item('s:B', 'EQUITY', 'v', 'v-b'), item('s:C', 'EQUITY', 'w', 'w-c')]
    const g = { ...groups({ u: 5, v: 0 }, { 'u-a': 2 }), pending: true }
    const r = groupOptions(items, [], g)
    expect(r.sectors.map((o) => [o.count, o.available])).toEqual([[5, true], [null, true], [null, true]])
    expect(r.industries.map((o) => [o.count, o.available])).toEqual([[2, true], [null, true], [null, true]])
  })

  it('available es true si el id está seleccionado', () => {
    const r = groupOptions([item('s:A', 'EQUITY', 'v', 'v-b')], ['sector:v'], groups({ u: 5 }, {}))
    expect(r.sectors[0]).toMatchObject({ count: 0, available: true })
    expect(r.industries[0].available).toBe(false)
  })
})

describe('loadingText', () => {
  it('precios', () => {
    expect(loadingText({ done: 3, total: 10, phase: 'prices' })).toBe('Cargando precios 3/10…')
  })
  it('sin fase', () => {
    expect(loadingText({ done: 3, total: 10 })).toBe('Cargando precios 3/10…')
  })
  it('clasificación', () => {
    expect(loadingText({ done: 3, total: 10, phase: 'classification' })).toBe('Leyendo sectores e industrias…')
  })
})
