import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import DayFigures from './DayFigures'

describe('DayFigures', () => {
  it('pinta una etiqueta y una cifra por cada una de las tres cifras', () => {
    const { container } = render(
      <DayFigures figures={[
        { label: 'Mejor hoy', value: 'SAN +2,1 %', tone: 'up' },
        { label: 'Peor hoy', value: 'BBVA −3,0 %', tone: 'down' },
        { label: 'Más lejos de su máximo', value: 'ITX −25 %' },
      ]} />,
    )
    expect(container.querySelectorAll('dt')).toHaveLength(3)
    expect(screen.getByText('Mejor hoy').tagName).toBe('DT')
    expect(screen.getByText('Más lejos de su máximo').tagName).toBe('DT')
    expect(container.querySelector('dl.day-figures')).not.toBeNull()
  })

  it('la cifra con tone down lleva la clase down, y la sin tono ninguna', () => {
    render(
      <DayFigures figures={[
        { label: 'Mejor hoy', value: 'A' },
        { label: 'Peor hoy', value: 'B', tone: 'down' },
        { label: 'Otra', value: 'C', tone: 'up' },
      ]} />,
    )
    expect(screen.getByText('B').closest('dd')).toHaveClass('down')
    expect(screen.getByText('B')).toHaveClass('mono')
    expect(screen.getByText('C').closest('dd')).toHaveClass('up')
    expect(screen.getByText('A').closest('dd')).not.toHaveClass('up')
    expect(screen.getByText('A').closest('dd')).not.toHaveClass('down')
  })

  it('el sujeto va en Plex Sans, recortado y con title; solo la cifra va en Plex Mono', () => {
    const name = 'Vanguard Global Stock Index Fund EUR Acc'
    render(<DayFigures figures={[{ label: 'Mejor a 1 año', who: name, value: '+12,3 %', tone: 'up' }]} />)
    const who = screen.getByText(name)
    expect(who).toHaveAttribute('title', name)
    expect(who).toHaveClass('fig-who')
    expect(who).not.toHaveClass('mono')
    const value = screen.getByText('+12,3 %')
    expect(value).toHaveClass('mono')
    expect(who.closest('dd')).toBe(value.closest('dd'))
    expect(who.closest('dd')).toHaveClass('up')
    expect(who.closest('dd')).toHaveTextContent(`${name} +12,3 %`)
  })

  it('sin sujeto no pinta ningún fig-who', () => {
    const { container } = render(<DayFigures figures={[{ label: 'X', value: 'NVDA +2,8 %' }]} />)
    expect(container.querySelector('.fig-who')).toBeNull()
  })
})
