import { describe, expect, it } from 'vitest'
import { staleNote } from './staleNote'

describe('staleNote', () => {
  it('vacía o sin lista: null', () => {
    expect(staleNote([])).toBeNull()
    expect(staleNote(undefined)).toBeNull()
  })

  it('hasta diez: lista de símbolos', () => {
    expect(staleNote(['SAN.MC'])).toBe('Precios sin actualizar de: SAN.MC (Yahoo no respondió; se usan los guardados).')
    expect(staleNote(['SAN.MC', 'BBVA.MC'])).toBe('Precios sin actualizar de: SAN.MC, BBVA.MC (Yahoo no respondió; se usan los guardados).')
    const diez = Array.from({ length: 10 }, (_, i) => `S${i}`)
    expect(staleNote(diez)).toBe(`Precios sin actualizar de: ${diez.join(', ')} (Yahoo no respondió; se usan los guardados).`)
  })

  it('once o más: recuento en valores', () => {
    const once = ['^GSPC', ...Array.from({ length: 10 }, (_, i) => `S${i}`)]
    expect(staleNote(once)).toBe('Precios sin actualizar de 11 valores (Yahoo no respondió; se usan los guardados).')
  })
})
