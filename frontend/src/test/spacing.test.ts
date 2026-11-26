import { describe, expect, it } from 'vitest'
import { TOKENS, compare, handwritten, readStyle, resolve } from './spacing'

const css = (decl: string) => `a {\n  ${decl};\n}\n`
const ok = (oldDecl: string, newDecl: string) => compare(css(oldDecl), css(newDecl))

describe('spacing', () => {
  it('tokens de base.css', () => {
    const base = readStyle('base.css')
    for (const [name, n] of Object.entries(TOKENS)) {
      expect(base).toContain(`  ${name}: ${n}px;`)
    }
    const declared = [...base.matchAll(/^\s*(--(?:space|pad)-[\w-]+):/gm)].map((m) => m[1])
    expect(declared.sort()).toEqual(Object.keys(TOKENS).sort())
    expect(Object.keys(TOKENS)).toHaveLength(19)
  })

  it('rem a 14 px: 0.5rem solo admite --space-2', () => {
    expect(ok('gap: 0.5rem', 'gap: var(--space-2)')).toEqual([])
    const errs = ok('gap: 0.5rem', 'gap: var(--space-1-5)')
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/^2: /)
  })

  it('rechaza un valor que no es el de la tabla', () => {
    expect(ok('gap: 8px', 'gap: var(--space-3)')).toHaveLength(1)
    expect(ok('gap: 8px', 'gap: var(--space-2)')).toEqual([])
  })

  it('18 px admite 16 o 20, 22 px solo 24', () => {
    expect(ok('padding: 9px 18px', 'padding: var(--pad-control-y) var(--space-4)')).toEqual([])
    expect(ok('padding: 18px', 'padding: var(--space-5)')).toEqual([])
    expect(ok('padding: 18px', 'padding: var(--space-6)')).toHaveLength(1)
    expect(ok('padding: 22px', 'padding: var(--space-6)')).toEqual([])
    expect(ok('padding: 22px', 'padding: var(--space-5)')).toHaveLength(1)
    expect(ok('padding: 22px', 'padding: var(--space-4)')).toHaveLength(1)
  })

  it('negativos con calc', () => {
    expect(resolve('calc(-1 * var(--space-2)) 0')).toBe('-8px 0')
    expect(ok('margin: 0 -0.5rem', 'margin: 0 calc(-1 * var(--space-2))')).toEqual([])
    expect(ok('margin: -8px 0', 'margin: calc(-1 * var(--space-2)) 0')).toEqual([])
    expect(ok('margin: -8px 0', 'margin: calc(-1 * var(--space-3)) 0')).toHaveLength(1)
  })

  it('pad solo en padding', () => {
    expect(ok('padding: 9px 12px', 'padding: var(--pad-control-y) var(--space-3)')).toEqual([])
    expect(ok('margin: 3px 0 0', 'margin: var(--pad-row-y) 0 0')).toHaveLength(1)
    expect(ok('margin: 3px 0 0', 'margin: var(--space-1) 0 0')).toEqual([])
    expect(ok('padding: 9px 12px', 'padding: var(--space-2) var(--space-3)')).toHaveLength(1)
    expect(ok('padding: 3px 12px', 'padding: var(--space-1) var(--space-3)')).toHaveLength(1)
  })

  it('calc existente', () => {
    expect(
      ok(
        'padding-left: calc(16px + var(--lvl, 0) * 22px)',
        'padding-left: calc(var(--space-4) + var(--lvl, 0) * var(--space-6))',
      ),
    ).toEqual([])
    expect(
      ok(
        'padding-left: calc(16px + var(--lvl, 0) * 22px)',
        'padding-left: calc(var(--space-4) + var(--lvl, 0) * var(--space-5))',
      ),
    ).toHaveLength(1)
  })

  it('una línea ajena cambiada es un error', () => {
    const errs = ok('font-size: 12px', 'font-size: 13px')
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatch(/^2: /)
  })

  it('líneas de más o de menos son un error, salvo las de definición de tokens', () => {
    const base = ':root {\n  --a: 1px;\n}\n'
    const tokens = ':root {\n  /* Espaciado */\n  --space-1: 4px;\n  --pad-row-y: 3px;\n  --a: 1px;\n}\n'
    expect(compare(base, tokens)).toEqual([])
    expect(compare(tokens, tokens)).toEqual([])
    expect(compare(tokens, base)).toEqual([])
    expect(compare(base, base.replace('}', '  --b: 2px;\n}'))).toHaveLength(1)
    expect(compare(base.replace('}', '  --b: 2px;\n}'), base)).toHaveLength(1)
  })

  it('valores escritos a mano', () => {
    const src = [
      'a {',
      '  margin: 0 auto;',
      '  padding: var(--space-8) var(--gutter) var(--space-24);',
      '  padding: 0 calc(max(0px, (100% - var(--rail)) / 2) + var(--gutter));',
      '  padding-bottom: 0.08em;',
      '  letter-spacing: 0.08em;',
      '  border-width: 1px;',
      '  padding-top: 1px;',
      '}',
      '',
    ].join('\n')
    expect(handwritten(src)).toEqual([{ line: 8, prop: 'padding-top', value: '1px' }])
  })
})
