import { readFileSync, readdirSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'

export const TOKENS: Record<string, number> = {
  '--space-0-5': 2,
  '--space-1': 4,
  '--space-1-5': 6,
  '--space-2': 8,
  '--space-2-5': 10,
  '--space-3': 12,
  '--space-3-5': 14,
  '--space-4': 16,
  '--space-5': 20,
  '--space-6': 24,
  '--space-7': 28,
  '--space-8': 32,
  '--space-10': 40,
  '--space-12': 48,
  '--space-24': 96,
  '--pad-control-y': 9,
  '--pad-tab-y': 5,
  '--pad-row-y': 3,
  '--pad-badge-y': 1,
}

export interface Decl {
  line: number
  prop: string
  value: string
}

const STYLES_DIR = resolvePath(import.meta.dirname, '../styles')

export const STYLE_FILES: string[] = readdirSync(STYLES_DIR)
  .filter((f) => f.endsWith('.css'))
  .sort()

export function readStyle(name: string): string {
  return readFileSync(resolvePath(STYLES_DIR, name), 'utf8')
}

const DECL_RE = /^(\s+)([a-z-]+):\s*(.*?);(.*)$/
const SPACING_PROP_RE = /^(?:(?:margin|padding)(?:-[a-z]+)*|(?:row-|column-)?gap)$/

function parseLine(text: string) {
  const m = DECL_RE.exec(text)
  if (!m) return null
  return { indent: m[1], prop: m[2], value: m[3], rest: m[4] }
}

export function spacingDecls(css: string): Decl[] {
  const out: Decl[] = []
  css.split('\n').forEach((text, i) => {
    const d = parseLine(text)
    if (d && SPACING_PROP_RE.test(d.prop)) out.push({ line: i + 1, prop: d.prop, value: d.value })
  })
  return out
}

export function resolve(value: string): string {
  return value
    .replace(/var\((--(?:space|pad)-[\w-]+)\)/g, (whole, name: string) =>
      name in TOKENS ? `${TOKENS[name]}px` : whole,
    )
    .replace(/calc\(-1 \* (\d+(?:\.\d+)?)px\)/g, '-$1px')
}

const NUM_RE = /(?<![\w.])-?(?:\d+\.?\d*|\.\d+)(?:px|rem)(?![\w])/g

export function handwritten(css: string): Decl[] {
  return spacingDecls(css).filter((d) => {
    let v = d.value
    for (let prev = ''; prev !== v; ) {
      prev = v
      v = v.replace(/var\([^()]*\)/g, '')
    }
    return (v.match(NUM_RE) ?? []).some((n) => parseFloat(n) !== 0)
  })
}

const REM_TO_PX: Record<string, number> = {
  '0.05': 2,
  '0.1': 2,
  '0.25': 4,
  '0.3': 4,
  '0.35': 4,
  '0.4': 6,
  '0.5': 8,
  '0.75': 10,
  '0.85': 12,
  '0.9': 12,
  '1': 14,
  '1.25': 16,
  '1.5': 20,
  '2.5': 32,
}

// Valores nuevos admitidos (en px) para un número antiguo; el propio valor antiguo siempre vale.
function allowedFor(oldNum: string, prop: string): Set<string> {
  const allowed = new Set<string>([oldNum])
  const neg = oldNum.startsWith('-')
  const abs = neg ? oldNum.slice(1) : oldNum
  const sign = neg ? '-' : ''
  const add = (px: number) => allowed.add(`${sign}${px}px`)
  const m = /^(\d+\.?\d*|\.\d+)(px|rem)$/.exec(abs)
  if (!m) return allowed
  const n = parseFloat(m[1])
  if (m[2] === 'rem') {
    const px = REM_TO_PX[String(n)]
    if (px !== undefined) add(px)
    return allowed
  }
  if (n === 18) {
    add(16)
    add(20)
  } else if (n === 22) add(24)
  else if (n === 7) add(8)
  else if (n === 3 && !prop.startsWith('padding')) add(4)
  return allowed
}

// Palabras separadas por espacios fuera de paréntesis
function words(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of value.trim()) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (/\s/.test(ch) && depth === 0) {
      if (cur) out.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur) out.push(cur)
  return out
}

function compareValues(prop: string, oldValue: string, newValue: string): string | null {
  if (newValue.includes('var(--pad-') && !prop.startsWith('padding')) {
    return `${prop}: --pad-* solo vale en padding`
  }
  const ow = words(oldValue)
  const nw = words(resolve(newValue))
  if (ow.length !== nw.length) {
    return `${prop}: «${oldValue}» → «${newValue}» no tiene el mismo número de valores`
  }
  for (let i = 0; i < ow.length; i++) {
    const oNums = ow[i].match(NUM_RE) ?? []
    const nNums = nw[i].match(NUM_RE) ?? []
    const skel = (w: string) => w.replace(NUM_RE, '#')
    if (skel(ow[i]) !== skel(nw[i]) || oNums.length !== nNums.length) {
      return `${prop}: «${oldValue}» → «${newValue}» cambia algo más que los números`
    }
    for (let j = 0; j < oNums.length; j++) {
      if (!allowedFor(oNums[j], prop).has(nNums[j])) {
        return `${prop}: «${oNums[j]}» no puede pasar a «${nNums[j]}» (${oldValue} → ${newValue})`
      }
    }
  }
  return null
}

const TOKEN_LINE_RE = /^\s*--(?:space|pad)-[\w-]+\s*:/

function withoutTokens(css: string): { text: string; line: number }[] {
  const lines = css.split('\n')
  const drop = new Set<number>()
  lines.forEach((t, i) => {
    if (!TOKEN_LINE_RE.test(t)) return
    drop.add(i)
    const prev = lines[i - 1]?.trim()
    if (prev && prev.startsWith('/*') && prev.endsWith('*/')) drop.add(i - 1)
  })
  return lines.map((text, i) => ({ text, line: i + 1 })).filter((_, i) => !drop.has(i))
}

export function compare(oldCss: string, newCss: string): string[] {
  const a = withoutTokens(oldCss)
  const b = withoutTokens(newCss)
  const errors: string[] = []
  if (a.length !== b.length) {
    const at = b[Math.min(a.length, b.length) - 1]?.line ?? 1
    return [`${at}: el número de líneas no coincide (antes ${a.length}, ahora ${b.length}) sin contar los tokens`]
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i].text === b[i].text) continue
    const line = b[i].line
    const o = parseLine(a[i].text)
    const n = parseLine(b[i].text)
    if (!o || !n || o.prop !== n.prop || o.indent !== n.indent || o.rest !== n.rest || !SPACING_PROP_RE.test(o.prop)) {
      errors.push(`${line}: línea cambiada que no es de espaciado: «${a[i].text.trim()}» → «${b[i].text.trim()}»`)
      continue
    }
    const err = compareValues(o.prop, o.value, n.value)
    if (err) errors.push(`${line}: ${err}`)
  }
  return errors
}
