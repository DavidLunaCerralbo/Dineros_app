import { describe, expect, it } from 'vitest'
import { extremeRow } from './extremeRow'

type R = { id: string; v: number | null; w?: number }
const rows: R[] = [{ id: 'a', v: null }, { id: 'b', v: 2 }, { id: 'c', v: 5 }, { id: 'd', v: 5 }, { id: 'e', v: -1 }]

describe('extremeRow', () => {
  it('devuelve el mayor y el menor saltando los nulos', () => {
    expect(extremeRow(rows, 'v', 'max')?.id).toBe('c')
    expect(extremeRow(rows, 'v', 'min')?.id).toBe('e')
  })
  it('en un empate gana la primera', () => {
    expect(extremeRow([{ id: 'x', v: 1 }, { id: 'y', v: 1 }], 'v', 'min')?.id).toBe('x')
  })
  it('sin ningún valor devuelve null', () => {
    expect(extremeRow([{ id: 'a', v: null }], 'v', 'max')).toBeNull()
    expect(extremeRow<R>([], 'v', 'max')).toBeNull()
    expect(extremeRow(rows, 'w', 'max')).toBeNull()
  })
})
