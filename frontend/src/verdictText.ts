// Los textos del veredicto. Quién gana, pierde o se mantiene lo decide el servidor: aquí solo se pinta.
export type Verdict = 'wins' | 'loses' | 'same' | 'few' | 'few_periods' | 'untested'
export type Holds = 'yes' | 'no' | 'unknown'

export const VERDICT_TEXT: Record<Verdict, string> = {
  wins: 'Gana al azar',
  loses: 'Pierde frente al azar',
  same: 'No se distingue',
  few: 'Pocos casos',
  few_periods: 'Pocos periodos',
  untested: 'Sin probar',
}

export const VERDICT_ORDER: Verdict[] = ['wins', 'same', 'few', 'few_periods', 'loses', 'untested']
