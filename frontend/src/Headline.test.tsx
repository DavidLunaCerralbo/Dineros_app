import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import Headline from './Headline'

describe('Headline', () => {
  it('headline_has_accessible_title_and_both_lines', () => {
    const { container } = render(<Headline title="Mi cartera" line1="Tu cartera vale 1.000 €" line2="y gana un 5 %." />)
    expect(screen.getByRole('heading', { name: 'Mi cartera' })).toBeInTheDocument()
    const text = container.querySelector('.headline')!.textContent!.replace(/\s+/g, ' ')
    expect(text).toContain('Tu cartera vale 1.000 €')
    expect(text).toContain('y gana un 5 %.')
  })

  it('headline_null_line1_renders_loading_gap_without_text', () => {
    const { container } = render(<Headline title="Mi cartera" line1={null} line2={null} />)
    const h = container.querySelector('.headline')!
    expect(h).toHaveClass('is-loading')
    expect(h.textContent).toBe('')
  })
})
