import { describe, expect, it } from 'vitest'
import { stackLabels, type StackItem } from './labelStack'

const GAP = 2

function visibles(items: StackItem[], res: Map<string, number | null>) {
  return items.filter((i) => res.get(i.id) != null).map((i) => ({ item: i, y: res.get(i.id) as number }))
}

function expectNoOverlap(items: StackItem[], res: Map<string, number | null>) {
  const v = visibles(items, res)
  for (let a = 0; a < v.length; a++) {
    for (let b = a + 1; b < v.length; b++) {
      const min = (v[a].item.h + v[b].item.h) / 2 + GAP
      expect(Math.abs(v[a].y - v[b].y)).toBeGreaterThanOrEqual(min - 1e-9)
    }
  }
}

describe('stackLabels', () => {
  it('keeps_positions_without_overlap', () => {
    const items: StackItem[] = [
      { id: 'a', y: 50, h: 16, priority: 0 },
      { id: 'b', y: 100, h: 16, priority: 1 },
      { id: 'c', y: 200, h: 16, priority: 2 },
    ]
    const res = stackLabels(items, 0, 300)
    expect(res.get('a')).toBe(50)
    expect(res.get('b')).toBe(100)
    expect(res.get('c')).toBe(200)
  })

  it('anchor_never_moves', () => {
    const items: StackItem[] = [
      { id: 'p', y: 100, h: 16, priority: 0, anchor: true },
      { id: 'u', y: 101, h: 16, priority: 1 },
      { id: 'd', y: 99, h: 16, priority: 2 },
    ]
    const res = stackLabels(items, 0, 300)
    expect(res.get('p')).toBe(100)
    const ys = [res.get('u') as number, res.get('d') as number].sort((x, y) => x - y)
    expect(ys[0]).toBeLessThanOrEqual(100 - 18)
    expect(ys[1]).toBeGreaterThanOrEqual(100 + 18)
  })

  it('pushes_group_inside_bounds', () => {
    const items: StackItem[] = Array.from({ length: 5 }, (_, i) => ({ id: `l${i}`, y: 5, h: 16, priority: i }))
    const res = stackLabels(items, 0, 200)
    for (const { y } of visibles(items, res)) {
      expect(y).toBeGreaterThanOrEqual(8)
      expect(y).toBeLessThanOrEqual(200 - 8)
    }
    expect(visibles(items, res)).toHaveLength(5)
    expectNoOverlap(items, res)
  })

  it('hides_lowest_priority_when_full', () => {
    const items: StackItem[] = Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, y: 50, h: 16, priority: i }))
    const res = stackLabels(items, 0, 100)
    const hidden = items.filter((i) => res.get(i.id) === null)
    expect(hidden.length).toBeGreaterThan(0)
    expect(res.get('l0')).not.toBeNull()
    const maxVisible = Math.max(...visibles(items, res).map((v) => v.item.priority))
    const minHidden = Math.min(...hidden.map((i) => i.priority))
    expect(minHidden).toBeGreaterThan(maxVisible)
    expectNoOverlap(items, res)
  })

  it('no_overlap_property', () => {
    let s = 12345
    const rnd = () => {
      s = (s * 1664525 + 1013904223) % 4294967296
      return s / 4294967296
    }
    for (let c = 0; c < 200; c++) {
      const n = 1 + Math.floor(rnd() * 12)
      const items: StackItem[] = Array.from({ length: n }, (_, i) => ({
        id: `i${i}`,
        y: rnd() * 300,
        h: 10 + Math.floor(rnd() * 10),
        priority: i,
        anchor: i === 0 && rnd() < 0.5 ? true : undefined,
      }))
      const res = stackLabels(items, 0, 300)
      expectNoOverlap(items, res)
    }
  })
})

describe('stackLabels con insignias de 20 px', () => {
  it('keeps_lowest_priority_numbers_and_never_overlaps', () => {
    const items: StackItem[] = Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, y: 100 + i, h: 20, priority: i }))
    const res = stackLabels(items, 0, 120)
    const kept = items.filter((i) => res.get(i.id) != null)
    expect(kept.length).toBeLessThan(items.length)
    expect(kept.length).toBeGreaterThan(0)
    const maxKept = Math.max(...kept.map((i) => i.priority))
    for (const i of items) if (res.get(i.id) == null) expect(i.priority).toBeGreaterThan(maxKept)
    expectNoOverlap(items, res)
  })
})
