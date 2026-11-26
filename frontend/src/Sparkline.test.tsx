import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import Sparkline from './Sparkline'

describe('Sparkline', () => {
  it('con cierres que suben pinta un svg con la clase up, oculto a lectores', () => {
    const { container } = render(<Sparkline closes={[1, 2, 3]} />)
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg).toHaveClass('spark', 'up')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
  })
  it('con cierres que bajan lleva la clase down', () => {
    const { container } = render(<Sparkline closes={[3, 2, 1]} />)
    expect(container.querySelector('svg')).toHaveClass('down')
  })
  it('con dir manda sobre el primer y el último cierre', () => {
    const { container, rerender } = render(<Sparkline closes={[1, 2, 3]} dir="down" />)
    expect(container.querySelector('svg')).toHaveClass('down')
    expect(container.querySelector('svg')).not.toHaveClass('up')
    rerender(<Sparkline closes={[3, 2, 1]} dir="up" />)
    expect(container.querySelector('svg')).toHaveClass('up')
    rerender(<Sparkline closes={[1, 2, 3]} dir="" />)
    expect(container.querySelector('svg')).not.toHaveClass('up')
    expect(container.querySelector('svg')).not.toHaveClass('down')
  })
  it('con null pinta una raya', () => {
    const { container } = render(<Sparkline closes={null} />)
    expect(screen.getByText('—')).toHaveClass('spark-empty')
    expect(container.querySelector('svg')).toBeNull()
  })
  it('con un solo punto pinta una raya', () => {
    render(<Sparkline closes={[5]} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})
