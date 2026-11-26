/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import StatusNotice from './StatusNotice'

describe('StatusNotice', () => {
  it('el role status existe antes de tener texto, y con children es el mismo nodo', () => {
    const { rerender } = render(<StatusNotice />)
    const node = screen.getByRole('status')
    expect(node).toHaveClass('notice')
    expect(node).toBeEmptyDOMElement()
    rerender(<StatusNotice>Quitado de tu lista</StatusNotice>)
    expect(screen.getByRole('status')).toBe(node)
    expect(node).toHaveTextContent('Quitado de tu lista')
  })

  it('la hoja de estilos no oculta con display:none el aviso vacío (saldría del árbol de accesibilidad)', () => {
    const baseCss = readFileSync('src/styles/base.css', 'utf8')
    expect(baseCss.length).toBeGreaterThan(100)
    expect(baseCss).not.toMatch(/\.notice[^{]*\{[^}]*display:\s*none/)
  })
})
