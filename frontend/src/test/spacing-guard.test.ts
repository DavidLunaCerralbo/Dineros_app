import { describe, expect, it } from 'vitest'
import { STYLE_FILES, handwritten, readStyle } from './spacing'

describe('guarda de espaciados', () => {
  it.each(STYLE_FILES)('ningún espaciado a mano en %s', (f) => {
    const found = handwritten(readStyle(f)).map((d) => `${f}:${d.line} ${d.prop}: ${d.value}`)
    expect(found).toEqual([])
  })
})
