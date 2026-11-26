import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ZoneFigure, ZoneTag } from './ZoneMark'
import { countInZone, inZone, zoneReasons, zoneThresholds } from './ZoneMark.helpers'
import cases from '../../backend/stocks/tests/fixtures/zone_cases.json'

const thr = { minDrop: 0.15, maxPe: 15 }

describe('zoneReasons', () => {
  it('una caída de 25 % con PER alto da solo drop', () => {
    expect(zoneReasons({ from_52w_high: -0.25, pe: 30 }, thr)).toEqual(['drop'])
  })
  it('PER bajo con poca caída da solo pe', () => {
    expect(zoneReasons({ from_52w_high: -0.05, pe: 11.8 }, thr)).toEqual(['pe'])
  })
  it('las dos razones juntas', () => {
    expect(zoneReasons({ from_52w_high: -0.3, pe: 10 }, thr)).toEqual(['drop', 'pe'])
  })
  it('un PER negativo no cuenta', () => {
    expect(zoneReasons({ from_52w_high: -0.05, pe: -3 }, thr)).toEqual([])
  })
  it('sin umbrales no hay razones', () => {
    expect(zoneReasons({ from_52w_high: -0.5, pe: 5 }, { minDrop: null, maxPe: null })).toEqual([])
  })
  it('sin from_52w_high no cuenta la caída', () => {
    expect(zoneReasons({ pe: 30 }, thr)).toEqual([])
    expect(zoneReasons({ from_52w_high: null, pe: null }, thr)).toEqual([])
  })
})

describe('inZone', () => {
  it('inZone con uno, dos o ningún umbral', () => {
    expect(inZone(['drop', 'pe'], thr)).toBe(true)
    expect(inZone(['drop'], thr)).toBe(false)
    expect(inZone(['pe'], thr)).toBe(false)
    expect(inZone(['drop'], { minDrop: 0.15, maxPe: null })).toBe(true)
    expect(inZone([], { minDrop: 0.15, maxPe: null })).toBe(false)
    expect(inZone(['pe'], { minDrop: null, maxPe: 15 })).toBe(true)
    expect(inZone([], thr)).toBe(false)
    expect(inZone([], { minDrop: null, maxPe: null })).toBe(false)
  })
})

describe('ZoneTag', () => {
  it('la marca dice «cumple tus umbrales»', () => {
    render(<ZoneTag />)
    expect(screen.getByText('cumple tus umbrales')).toHaveClass('zone-tag')
  })
})

describe('ZoneFigure', () => {
  it('recuadra la caída en down y el PER sin color solo si son el motivo', () => {
    const { container } = render(
      <>
        <ZoneFigure kind="drop" row={{ from_52w_high: -0.3 }} zone={['drop']} />
        <ZoneFigure kind="pe" row={{ pe: 10 }} zone={['pe']} />
      </>,
    )
    expect(container.querySelector('.zone-hit.down')).toHaveTextContent('-30,0 %')
    expect(container.querySelectorAll('.zone-hit')).toHaveLength(2)
  })
  it('sin motivo es texto plano y en el máximo dice En máximos', () => {
    const { container } = render(<ZoneFigure kind="drop" row={{ from_52w_high: 0 }} zone={[]} />)
    expect(container.querySelector('.zone-hit')).toBeNull()
    expect(container).toHaveTextContent('En máximos')
  })
})

type ZoneCase = {
  name: string
  min_drop: number | null
  max_pe: number | null
  row: { from_52w_high: number | null; pe: number | null }
  reasons: string[]
  in_zone: boolean
}

describe('casos compartidos con el servidor', () => {
  const all = cases as ZoneCase[]
  it('el fichero trae al menos 8 casos', () => {
    expect(all.length).toBeGreaterThanOrEqual(8)
  })
  it.each(all.map((c) => [c.name, c] as const))('casos compartidos: %s', (_name, c) => {
    const thr = { minDrop: c.min_drop, maxPe: c.max_pe }
    const reasons = zoneReasons(c.row, thr)
    expect(reasons).toEqual(c.reasons)
    expect(inZone(reasons, thr)).toBe(c.in_zone)
  })
  it('casos compartidos: zoneReasons e inZone dan lo del fichero', () => {
    expect(all.length).toBeGreaterThanOrEqual(8)
    for (const c of all) {
      const thr = { minDrop: c.min_drop, maxPe: c.max_pe }
      const reasons = zoneReasons(c.row, thr)
      expect(reasons, c.name).toEqual(c.reasons)
      expect(inZone(reasons, thr), c.name).toBe(c.in_zone)
    }
  })
})

describe('countInZone y zoneThresholds', () => {
  it('countInZone cuenta los in_zone', () => {
    expect(countInZone([])).toBe(0)
    expect(countInZone([{ in_zone: true }, { in_zone: false }, { in_zone: true }])).toBe(2)
  })
  it('zoneThresholds convierte el % a fracción y null a null', () => {
    expect(zoneThresholds({ minDrop: 15, maxPe: 12 })).toEqual({ minDrop: 0.15, maxPe: 12 })
    expect(zoneThresholds({ minDrop: null, maxPe: null })).toEqual({ minDrop: null, maxPe: null })
    expect(zoneThresholds(null)).toEqual({ minDrop: null, maxPe: null })
  })
})
