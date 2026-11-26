import { describe, expect, it } from 'vitest'
import { VERDICT_ORDER, VERDICT_TEXT } from './verdictText'

describe('verdictText', () => {
  it('VERDICT_TEXT y VERDICT_ORDER', () => {
    expect(VERDICT_TEXT).toEqual({
      wins: 'Gana al azar',
      loses: 'Pierde frente al azar',
      same: 'No se distingue',
      few: 'Pocos casos',
      few_periods: 'Pocos periodos',
      untested: 'Sin probar',
    })
    expect(VERDICT_ORDER).toEqual(['wins', 'same', 'few', 'few_periods', 'loses', 'untested'])
  })
})
