const pct = new Intl.NumberFormat('es-ES', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' })
const pctPlain = new Intl.NumberFormat('es-ES', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
const num = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const wholeFmt = new Intl.NumberFormat('es-ES', { useGrouping: 'always', maximumFractionDigits: 0 } as Intl.NumberFormatOptions)
const tenthFmt = new Intl.NumberFormat('es-ES', { useGrouping: 'always', minimumFractionDigits: 1, maximumFractionDigits: 1 } as Intl.NumberFormatOptions)

export const DASH = '–'

export function fmtPct(v: number | null | undefined, signed = true) {
  if (v == null) return DASH
  return (signed ? pct : pctPlain).format(v)
}

export function fmtNum(v: number | null | undefined) {
  return v == null ? DASH : num.format(v)
}

export function fmtPrice(v: number | undefined, currency: string) {
  if (v == null) return DASH
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: currency || 'USD', currencyDisplay: 'narrowSymbol', useGrouping: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
}

const units = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 6 })

export function fmtUnits(v: number | null | undefined) {
  return v == null ? DASH : units.format(v)
}

// Cifras grandes: menos de 1 millón, entero con miles; hasta 999,9 millones, «M»; desde 1.000 millones, «mil M».
// El redondeo que cruza el límite sube de unidad (999.950.000 → «1,0 mil M»).
export function compactFigure(v: number): string {
  const a = Math.abs(v)
  if (Math.round(a) < 1e6) return wholeFmt.format(v)
  if (Math.round(a / 1e5) < 10000) return `${tenthFmt.format(v / 1e6)} M`
  return `${tenthFmt.format(v / 1e9)} mil M`
}

export function fmtCap(v: number | null) {
  return v == null ? DASH : compactFigure(v)
}

// Importes de la ficha de empresa: en la moneda del valor y con su código (EUR, USD, CAD…), sin convertir.
// Sin moneda conocida sale la cifra sola; un dato ausente sale «—».
const moneyFmt = new Map<string, { f: Intl.NumberFormat; suffix: boolean }>()
export function fmtMoney(v: number | null | undefined, currency: string | null | undefined, compact = false) {
  if (v == null) return EMDASH
  // Tres letras todas en minúsculas son un ISO mal escrito; las mezcladas (GBp, ZAc) se respetan
  if (currency && /^[a-z]{3}$/.test(currency)) currency = currency.toUpperCase()
  // La forma compacta es nuestra, no la de Intl: la cifra y luego el código
  if (compact) return currency ? `${compactFigure(v)} ${currency}` : compactFigure(v)
  const key = currency ?? ''
  let entry = moneyFmt.get(key)
  if (!entry) {
    const base: Intl.NumberFormatOptions = { useGrouping: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2 }
    // Un código que no es ISO de tres mayúsculas (GBp…) sale tal cual tras la cifra
    entry = { f: new Intl.NumberFormat('es-ES', base), suffix: !!currency }
    if (currency && /^[A-Z]{3}$/.test(currency)) {
      entry = { f: new Intl.NumberFormat('es-ES', { ...base, style: 'currency', currency, currencyDisplay: 'code' }), suffix: false }
    }
    moneyFmt.set(key, entry)
  }
  const out = entry.f.format(v)
  return entry.suffix ? `${out} ${currency}` : out
}

// Importe sin moneda (barras de dividendos): miles siempre, 2 decimales; un importe minúsculo conserva 2 cifras significativas
const amount2 = new Intl.NumberFormat('es-ES', { useGrouping: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const amountTiny = new Intl.NumberFormat('es-ES', { useGrouping: 'always', maximumSignificantDigits: 2 })
export function fmtAmount(v: number): string {
  const a = Math.abs(v)
  return a > 0 && a < 0.005 ? amountTiny.format(v) : amount2.format(v)
}

export function tone(v: number | null | undefined): 'up' | 'down' | '' {
  if (v == null || v === 0) return ''
  return v > 0 ? 'up' : 'down'
}

// Mi cartera: importes en euros y fechas. La raya larga es distinta de DASH, que usa Seguimiento.
export const EMDASH = '—'

const intFmt = new Intl.NumberFormat('es-ES', { useGrouping: 'always' } as Intl.NumberFormatOptions)
export const fmtInt = (v: number) => intFmt.format(v)
const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const eurSigned = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })
export const eurAxis = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always', maximumFractionDigits: 0 })
// Fecha ISO de día (sin hora) tal cual, sin que la zona horaria la mueva; sin fecha sale «—»
export const dayUtcFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
// Fechas de sesión (AAAA-MM-DD): `dayFmt` va en UTC. Los instantes (`tested_at`…) van en hora local con `instantDay`
export const dayFmt = dayUtcFmt
// Sin `timeZone` toma la de quien mira; el formateador se crea al usarlo para que siga a la zona vigente
export const instantDay = (iso: string, timeZone?: string): string =>
  new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', ...(timeZone ? { timeZone } : {}) }).format(new Date(iso))
export const dayUtc = (iso: string | null | undefined) => (iso ? dayUtcFmt.format(new Date(iso)) : EMDASH)
// Fecha y hora de una barra intradía («2026-11-05T14:30Z»), en la hora de quien mira
export const timeFmt = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' })
export const dayShortFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })
export const dayTime = (iso: string) => `${dayShortFmt.format(new Date(iso))}, ${timeFmt.format(new Date(iso))}`
// Fecha de un punto: con hora si es intradía
export const pointDate = (iso: string) => (iso.includes('T') ? dayTime(iso) : dayUtc(iso))

export const fmtEur = (v: number | null | undefined) => (v == null ? EMDASH : eur.format(v))
export const fmtEurSigned = (v: number | null | undefined) => (v == null ? EMDASH : eurSigned.format(v))
export const fmtPctD = (v: number | null | undefined) => (v == null ? EMDASH : fmtPct(v))
export const fmtPctPlainD = (v: number | null | undefined) => (v == null ? EMDASH : fmtPct(v, false))

const WORDS_M = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez']

// Del 0 al 10 en letra, desde 11 en cifra; «una» en femenino
export function countWord(n: number, gender: 'm' | 'f' = 'm', capital = false): string {
  let w = n >= 0 && n <= 10 && Number.isInteger(n) ? WORDS_M[n] : String(n)
  if (n === 1 && gender === 'f') w = 'una'
  return capital ? w.charAt(0).toUpperCase() + w.slice(1) : w
}

// «mar. 2024»: el ICU de es-ES no siempre pone el punto de la abreviatura; «mayo» no se abrevia
const monthYearFmt = new Intl.DateTimeFormat('es-ES', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export function shortMonthYear(iso: string): string {
  return monthYearFmt
    .formatToParts(new Date(`${iso}T00:00:00Z`))
    .map((p) => (p.type === 'month' && !p.value.endsWith('.') && p.value !== 'mayo' ? `${p.value}.` : p.value))
    .join('')
}

// Añadidos de una zona, en la frase del panel y en el título de la gráfica: «, máximo de 10 años, antes soporte»
export const extremeNote = (extreme: 'max' | 'min' | 'ath' | null): string =>
  extreme === 'ath' ? ', máximo histórico' : extreme === 'max' ? ', máximo de 10 años' : extreme === 'min' ? ', mínimo de 10 años' : ''

const ptsNum = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero' })
export const signed = (v: number) => ptsNum.format(v).replace('-', '−')
// «+0,3 p.»: la ventaja es una diferencia de porcentajes, se cuenta en puntos
export const fmtPts = (v: number | null | undefined) => (v == null ? EMDASH : `${signed(v * 100)} p.`)

// Primera letra en minúscula, salvo que la primera palabra sea una sigla («HCH invertido» se queda)
export const lowerFirst = (text: string): string => (/^[A-ZÁÉÍÓÚÑ]{2,}(?![a-záéíóúñ])/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1))

export function zoneNotes(z: { role: 'support' | 'resistance'; extreme: 'max' | 'min' | 'ath' | null; flipped: boolean; broken_at?: string | null }): string {
  const broken = z.broken_at ? ` (rota en ${shortMonthYear(z.broken_at)})` : ''
  const flipped = z.flipped ? `, antes ${z.role === 'support' ? 'resistencia' : 'soporte'}${broken}` : ''
  return extremeNote(z.extreme) + flipped
}
