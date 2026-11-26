import { describe, expect, it } from 'vitest'
import { formatRoute, parseHash, TAB_PATH, type Route } from './route'
import { TABS } from './tabs'

describe('route', () => {
  it('parseHash lee las ocho pestañas', () => {
    const paths = ['seguimiento', 'novedades', 'oportunidades', 'cartera', 'historico', 'fondos', 'pruebas', 'comparar']
    expect(TABS).toHaveLength(8)
    TABS.forEach((t, i) => {
      expect(TAB_PATH[t.id]).toBe(paths[i])
      expect(parseHash(`#/${paths[i]}`)).toEqual({ tab: t.id, testId: null, ficha: null })
    })
  })

  it('parseHash lee la ficha con el símbolo decodificado', () => {
    expect(parseHash('#/comparar/ficha/%5EIBEX')).toEqual({ tab: 'compare', testId: null, ficha: { symbol: '^IBEX', date: null } })
  })

  it('parseHash lee la prueba guardada y la ficha de un caso', () => {
    expect(parseHash('#/pruebas/9')).toEqual({ tab: 'tests', testId: 9, ficha: null })
    expect(parseHash('#/pruebas/9/ficha/SAN.MC?fecha=2026-03-04')).toEqual({
      tab: 'tests', testId: 9, ficha: { symbol: 'SAN.MC', date: '2026-03-04' },
    })
  })

  it('parseHash da null con dirección desconocida', () => {
    for (const h of ['#/nada', '#/pruebas/abc', '#/pruebas/0', '#/pruebas/-3', '#/seguimiento/9', '#/seguimiento/ficha', '']) {
      expect(parseHash(h), h).toBeNull()
    }
  })

  it('formatRoute es la inversa de parseHash', () => {
    const routes: Route[] = [
      { tab: 'tracking', testId: null, ficha: null },
      { tab: 'compare', testId: null, ficha: { symbol: '^IBEX', date: null } },
      { tab: 'funds', testId: null, ficha: { symbol: 'A/B', date: null } },
      { tab: 'tests', testId: 9, ficha: null },
      { tab: 'tests', testId: 9, ficha: { symbol: 'SAN.MC', date: '2026-03-04' } },
    ]
    for (const r of routes) expect(parseHash(formatRoute(r))).toEqual(r)
    expect(formatRoute(routes[1])).toBe('#/comparar/ficha/%5EIBEX')
    expect(formatRoute(routes[2])).toBe('#/fondos/ficha/A%2FB')
  })

  it('una ficha de una prueba sin guardar no lleva fecha en la dirección', () => {
    expect(formatRoute({ tab: 'tests', testId: null, ficha: { symbol: 'SAN.MC', date: '2026-03-04' } })).toBe('#/pruebas/ficha/SAN.MC')
  })
})
