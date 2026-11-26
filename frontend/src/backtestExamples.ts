import type { Condition, Definition } from './backtestApi'
import { buildDefinition, draftFromDefinition, emptyDraft } from './BacktestBuilder.helpers'

export type Example = { id: string; label: string; definition: Definition }

// Cada ejemplo parte del borrador vacío del constructor (periodo, plazos, comisión y espera de siempre) y pasa por
// `buildDefinition`: así no repite a mano los valores por defecto. Ningún ejemplo usa patrones ni zonas (pueden quedar «sin evidencia»)
const rowsOf = (groups: Condition[][]) =>
  draftFromDefinition({ symbols: [], universes: [], start: null, end: null, horizons: [1], cost: 0, cooldown: 0, groups }).groups
const build = (universes: string[], groups: Condition[][]): Definition =>
  buildDefinition({ ...emptyDraft(), universes, groups: rowsOf(groups) }).definition as Definition

export const EXAMPLES: Example[] = [
  {
    id: 'caida-ibex',
    label: 'Cae más de un 10 % en 5 sesiones · IBEX 35',
    definition: build(['ibex35'], [[{ type: 'drop_pct', pct: 0.1, sessions: 5 }]]),
  },
  {
    id: 'cruce-sp500',
    label: 'La media de 50 cruza sobre la de 200 · S&P 500',
    definition: build(['sp500'], [[{ type: 'ma_cross', direction: 'golden' }]]),
  },
  {
    id: 'rsi-dos',
    label: 'RSI(14) por debajo de 30 · IBEX 35 y S&P 500',
    definition: build(['ibex35', 'sp500'], [[{ type: 'rsi', side: 'below', threshold: 30 }]]),
  },
]
