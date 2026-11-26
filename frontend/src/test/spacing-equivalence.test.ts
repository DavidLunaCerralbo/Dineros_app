import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { STYLE_FILES, compare, readStyle } from './spacing'

const base = process.env.SPACING_BASE as string

function oldVersion(file: string): string {
  try {
    return execFileSync('git', ['show', `${base}:frontend/src/styles/${file}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    })
  } catch (e) {
    const err = e as { stderr?: string; message: string }
    throw new Error(`git show ${base}:frontend/src/styles/${file} falló: ${err.stderr || err.message}`)
  }
}

// Solo corre si se pide (SPACING_BASE=main npx vitest run src/test/spacing-equivalence): compara con una ref de git y rompería la suite en ramas posteriores o clones sin esa ref.
describe.skipIf(!process.env.SPACING_BASE)('equivalencia de espaciados frente a la base', () => {
  it.each(STYLE_FILES)('%s', (file) => {
    expect(compare(oldVersion(file), readStyle(file))).toEqual([])
  })
})
