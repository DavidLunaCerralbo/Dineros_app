import type { Condition, Definition } from './backtestApi'
import { HOLDOUT_YEARS } from './backtestApi'
import { lowerFirst } from './format'

// ---- Catálogo de condiciones (spec «Catálogo de condiciones»); los porcentajes se editan en % y viajan como fracción ----

export interface Field {
  key: string
  label: string
  as: 'pct' | 'number' | 'text'
  def: string
  options?: [string, string][]
  before?: string
  after?: string
}
export interface Kind {
  type: string
  group: string
  name: string
  fields: Field[]
  phrase: (c: Condition) => string // la condición dentro de la frase «Compra ficticia cuando …»
}

const MA: Field = { key: 'ma', label: 'Media', as: 'number', def: '50', options: [['50', 'MM50'], ['200', 'MM200']] }
const pct = (def: string, label = 'Porcentaje'): Field => ({ key: 'pct', label, as: 'pct', def, after: '%' })
const sessions: Field = { key: 'sessions', label: 'Sesiones', as: 'number', def: '5', before: 'en', after: 'sesiones' }
const opts = (key: string, label: string, options: [string, string][]): Field => ({ key, label, as: 'text', def: options[0][0], options })
const dir = opts('direction', 'Dirección', [['up', 'hacia arriba'], ['down', 'hacia abajo']])
const gapDir = opts('direction', 'Dirección', [['up', 'al alza'], ['down', 'a la baja']])

// Piezas de la frase: un número que no se puede leer sale «—», nunca 0
const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== '' ? String(Number(v)).replace('.', ',') : '—')
const pctTxt = (v: unknown) => (Number.isFinite(Number(v)) && v !== '' ? `${toPct(Number(v))} %` : '— %')
const pick = (v: unknown, options: [string, string][]) => options.find(([k]) => k === String(v))?.[1] ?? '—'
const sesTxt = (v: unknown) => `${num(v)} ${Number(v) === 1 ? 'sesión' : 'sesiones'}`

export const PATTERNS: [string, string][] = [
  ['double_bottom', 'Doble suelo'], ['triple_bottom', 'Triple suelo'], ['double_top', 'Doble techo'], ['triple_top', 'Triple techo'],
  ['head_shoulders', 'Hombro-cabeza-hombro'], ['inverse_head_shoulders', 'HCH invertido'], ['triangle', 'Triángulo'],
  ['rectangle', 'Rectángulo'], ['high_tight_flag', 'Bandera alta y estrecha'],
]

export const KINDS: Kind[] = [
  { type: 'drop_pct', group: 'Caídas y subidas', name: 'Cae más de', fields: [pct('5'), sessions], phrase: (c) => `cae más de ${pctTxt(c.pct)} en ${sesTxt(c.sessions)}` },
  { type: 'rise_pct', group: 'Caídas y subidas', name: 'Sube más de', fields: [pct('5'), sessions], phrase: (c) => `sube más de ${pctTxt(c.pct)} en ${sesTxt(c.sessions)}` },
  { type: 'below_high', group: 'Caídas y subidas', name: 'Está por debajo del máximo de 52 semanas más de', fields: [pct('20')], phrase: (c) => `está más de ${pctTxt(c.pct)} por debajo de su máximo de 52 semanas` },
  { type: 'new_high', group: 'Caídas y subidas', name: 'Marca un nuevo máximo de 52 semanas', fields: [], phrase: () => 'marca un nuevo máximo de 52 semanas' },
  {
    type: 'vs_index', group: 'Caídas y subidas', name: 'Frente a su índice en 12 meses',
    fields: [opts('side', 'Lado', [['above', 'mejor que'], ['below', 'peor que']]), pct('10')],
    phrase: (c) => `rinde ${pctTxt(c.pct)} ${c.side === 'below' ? 'peor' : 'mejor'} que su índice en 12 meses`,
  },
  { type: 'touch_ma', group: 'Medias', name: 'Toca la media', fields: [MA], phrase: (c) => `toca la MM${num(c.ma)}` },
  { type: 'cross_ma', group: 'Medias', name: 'Cruza la media', fields: [MA, dir], phrase: (c) => `cruza la MM${num(c.ma)} ${pick(c.direction, dir.options!)}` },
  {
    type: 'ma_cross', group: 'Medias', name: 'Cruce de medias',
    fields: [opts('direction', 'Cruce', [['golden', 'dorado: MM50 sobre MM200'], ['death', 'de la muerte: MM50 bajo MM200']])],
    phrase: (c) => (c.direction === 'death' ? 'se da el cruce de la muerte (MM50 bajo MM200)' : 'se da el cruce dorado (MM50 sobre MM200)'),
  },
  {
    type: 'dist_ma', group: 'Medias', name: 'Precio a más de',
    fields: [pct('10'), opts('side', 'Lado', [['above', 'por encima de'], ['below', 'por debajo de']]), MA],
    phrase: (c) => `el precio está a más de ${pctTxt(c.pct)} ${c.side === 'below' ? 'por debajo de' : 'por encima de'} la MM${num(c.ma)}`,
  },
  {
    type: 'rsi', group: 'Osciladores', name: 'RSI(14)',
    fields: [opts('side', 'Lado', [['below', 'por debajo de'], ['above', 'por encima de']]), { key: 'threshold', label: 'Umbral', as: 'number', def: '30' }],
    phrase: (c) => `RSI(14) ${c.side === 'above' ? 'por encima de' : 'por debajo de'} ${num(c.threshold)}`,
  },
  { type: 'macd_cross', group: 'Osciladores', name: 'MACD cruza su línea suavizada', fields: [dir], phrase: (c) => `el MACD cruza su línea suavizada ${pick(c.direction, dir.options!)}` },
  {
    type: 'bollinger', group: 'Osciladores', name: 'Cierre fuera de Bollinger',
    fields: [opts('side', 'Lado', [['below', 'por debajo de la banda inferior'], ['above', 'por encima de la banda superior']])],
    phrase: (c) => `cierra ${c.side === 'above' ? 'por encima de la banda superior' : 'por debajo de la banda inferior'} de Bollinger`,
  },
  {
    type: 'rel_volume', group: 'Volumen y riesgo', name: 'Volumen mayor de',
    fields: [{ key: 'mult', label: 'Veces', as: 'number', def: '2', after: 'veces su media de 50 sesiones' }],
    phrase: (c) => `el volumen supera ${num(c.mult)} veces su media de 50 sesiones`,
  },
  {
    type: 'volatility', group: 'Volumen y riesgo', name: 'Volatilidad de 63 sesiones en el tercio',
    fields: [opts('level', 'Nivel', [['high', 'alto'], ['low', 'bajo']])],
    phrase: (c) => `la volatilidad de 63 sesiones está en el tercio ${c.level === 'low' ? 'bajo' : 'alto'}`,
  },
  {
    type: 'atr_move', group: 'Volumen y riesgo', name: 'Movimiento diario mayor de',
    fields: [
      { key: 'mult', label: 'Veces', as: 'number', def: '2', after: 'veces su ATR' },
      opts('direction', 'Dirección', [['up', 'al alza'], ['down', 'a la baja'], ['any', 'cualquiera']]),
    ],
    phrase: (c) => `se mueve ${c.direction === 'down' ? 'a la baja' : c.direction === 'any' ? 'en cualquier dirección' : 'al alza'} más de ${num(c.mult)} veces su ATR`,
  },
  {
    type: 'momentum', group: 'Momentum', name: 'Momentum 12-1',
    fields: [opts('side', 'Lado', [['above', 'mayor que'], ['below', 'menor que']]), pct('0')],
    phrase: (c) => `el momentum 12-1 es ${c.side === 'below' ? 'menor' : 'mayor'} que ${pctTxt(c.pct)}`,
  },
  { type: 'touch_support', group: 'Soportes, patrones y huecos', name: 'Toca soporte', fields: [], phrase: () => 'toca un soporte' },
  { type: 'break_resistance', group: 'Soportes, patrones y huecos', name: 'Rompe resistencia', fields: [], phrase: () => 'rompe una resistencia' },
  {
    type: 'pattern_confirmed', group: 'Soportes, patrones y huecos', name: 'Se confirma un patrón',
    fields: [opts('pattern', 'Patrón', PATTERNS)],
    phrase: (c) => `se confirma un patrón: ${lowerFirst(pick(c.pattern, PATTERNS))}`,
  },
  { type: 'gap', group: 'Soportes, patrones y huecos', name: 'Hueco sin cerrar', fields: [gapDir], phrase: (c) => `deja un hueco sin cerrar ${pick(c.direction, gapDir.options!)}` },
]
export const GROUPS = [...new Set(KINDS.map((k) => k.group))]
export const kindOf = (type: string) => KINDS.find((k) => k.type === type)

// ---- Borrador del montaje ----

export interface Row {
  id: number
  type: string // '' = aún sin elegir
  params: Record<string, string>
}
export interface Draft {
  symbols: string[]
  universes: string[]
  sectors: string[] // filtro «Solo…»: claves de sector e industria; vacíos = sin filtro
  industries: string[]
  groups: Row[][]
  start: string
  end: string
  horizons: string
  cost: string // en %
  cooldown: string
  holdout: string // años reservados al final
}

let nextId = 1
export const newRow = (type = '', params: Record<string, string> = {}): Row => ({ id: nextId++, type, params })
export const defaults = (kind: Kind) => Object.fromEntries(kind.fields.map((f) => [f.key, f.def]))

export const DEFAULTS = { horizons: '1, 5, 10, 20, 60, 120, 250', cost: '0,2', cooldown: '5', holdout: String(HOLDOUT_YEARS) }
// Fechas por defecto visibles: hoy − 10 años y hoy, en ISO y hora local (decisión 18)
const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const defaultDates = () => {
  const now = new Date()
  return { start: isoLocal(new Date(now.getFullYear() - 10, now.getMonth(), now.getDate())), end: isoLocal(now) }
}
export const emptyDraft = (symbols: string[] = []): Draft => ({
  symbols, universes: [], sectors: [], industries: [], groups: [[newRow()]], ...defaultDates(), ...DEFAULTS,
})

export const parseNum = (s: string) => (s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')))
const fromPct = (s: string) => Number((parseNum(s) / 100).toFixed(8))
const toPct = (v: number) => String(Number((v * 100).toFixed(4))).replace('.', ',')

export function parseHorizons(s: string): number[] | null {
  const list = s.split(/[,\s]+/).filter(Boolean).map(Number)
  return list.length > 0 && list.every((n) => Number.isInteger(n) && n >= 1) ? [...new Set(list)].sort((a, b) => a - b) : null
}

// Condiciones del borrador tal como viajarán; `bad` si algún número no se lee
export function draftGroups(d: Draft): { groups: Condition[][]; bad: boolean } {
  const groups: Condition[][] = []
  let bad = false
  for (const g of d.groups) {
    const conds: Condition[] = []
    for (const r of g) {
      const kind = kindOf(r.type)
      if (!kind) continue
      const c: Condition = { type: kind.type }
      for (const f of kind.fields) {
        const raw = r.params[f.key] ?? f.def
        if (f.as === 'text') c[f.key] = raw
        else {
          const v = f.as === 'pct' ? fromPct(raw) : parseNum(raw)
          if (!Number.isFinite(v)) bad = true
          c[f.key] = v
        }
      }
      conds.push(c)
    }
    if (conds.length) groups.push(conds)
  }
  return { groups, bad }
}

// Definición para el servidor, o lo que falta para poder lanzarla
export function buildDefinition(d: Draft): { definition: Definition | null; missing: string[] } {
  const missing: string[] = []
  if (d.symbols.length === 0 && d.universes.length === 0) missing.push('una acción')
  const { groups, bad } = draftGroups(d)
  if (groups.length === 0) missing.push('una condición')
  if (bad) missing.push('un número válido en las condiciones')
  const horizons = parseHorizons(d.horizons)
  const cost = parseNum(d.cost)
  const cooldown = parseNum(d.cooldown)
  const holdout = parseNum(d.holdout)
  if (!horizons || !Number.isFinite(cost) || !Number.isInteger(cooldown) || cooldown < 0 || !Number.isInteger(holdout) || holdout < 0 || holdout > 5) missing.push('un valor válido en los ajustes')
  if (missing.length || !horizons) return { definition: null, missing }
  const filter = { ...(d.sectors.length ? { sectors: d.sectors } : {}), ...(d.industries.length ? { industries: d.industries } : {}) }
  return {
    // Las fechas por defecto (hoy − 10 años y hoy) viajan como null: «hasta hoy» en cada ejecución, no el día de guardarla
    definition: { symbols: d.symbols, universes: d.universes, start: d.start && d.start !== defaultDates().start ? d.start : null, end: d.end && d.end !== defaultDates().end ? d.end : null, horizons, cost: Number((cost / 100).toFixed(8)), cooldown, holdout_years: holdout, groups, ...filter },
    missing,
  }
}

export function draftFromDefinition(def: Definition): Draft {
  const groups = def.groups
    .map((g) =>
      g.flatMap((c) => {
        const kind = kindOf(c.type)
        if (!kind) return []
        const params = defaults(kind)
        for (const f of kind.fields) if (c[f.key] != null) params[f.key] = f.as === 'pct' ? toPct(Number(c[f.key])) : String(c[f.key])
        return [newRow(kind.type, params)]
      }),
    )
    .filter((g) => g.length > 0)
  return {
    symbols: [...def.symbols], universes: [...def.universes], sectors: [...(def.sectors ?? [])], industries: [...(def.industries ?? [])], groups: groups.length ? groups : [[newRow()]],
    start: def.start ?? defaultDates().start, end: def.end ?? defaultDates().end, horizons: def.horizons.join(', '), cost: toPct(def.cost), cooldown: String(def.cooldown),
    holdout: String(def.holdout_years ?? HOLDOUT_YEARS),
  }
}

// La frase en piezas: las condiciones van en negrita y lo demás en texto normal
export function phraseParts(groups: Condition[][], scope = ''): { text: string; bold: boolean }[] {
  const parts: { text: string; bold: boolean }[] = []
  groups.forEach((g, gi) => {
    parts.push({ text: gi === 0 ? 'Compra ficticia cuando ' : ', o cuando ', bold: false })
    g.forEach((c, ci) => {
      if (ci > 0) parts.push({ text: ' y ', bold: false })
      parts.push({ text: kindOf(c.type)?.phrase(c) ?? '', bold: true })
    })
  })
  if (parts.length) parts.push({ text: `${scope}.`, bold: false })
  return parts
}

export const conditionPhrase = (groups: Condition[][]): string => phraseParts(groups).map((p) => p.text).join('')

export const UNIVERSES = [['ibex35', 'IBEX 35'], ['sp500', 'S&P 500']] as const
