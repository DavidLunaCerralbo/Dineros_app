import { describe, expect, it } from 'vitest'
import { sortRows } from './sort.helpers'

type Row = { ter: number | null }

describe('sortRows', () => {
  it('sortRows keeps nulls last both directions', () => {
    const rows: Row[] = [{ ter: 0.2 }, { ter: null }, { ter: 0.1 }]
    const copy = [...rows]
    expect(sortRows(rows, 'ter', false).map((r) => r.ter)).toEqual([0.1, 0.2, null])
    expect(sortRows(rows, 'ter', true).map((r) => r.ter)).toEqual([0.2, 0.1, null])
    expect(rows).toEqual(copy)
  })
})
