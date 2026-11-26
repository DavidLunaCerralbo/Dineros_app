import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import SegPill from './SegPill'

function Demo() {
  const [v, setV] = useState('a')
  return (
    <div className="seg" role="group" aria-label="Demo">
      {['a', 'b', 'c'].map((k) => (
        <button key={k} aria-pressed={v === k} onClick={() => setV(k)}>{`Op ${k}`}</button>
      ))}
      <SegPill />
    </div>
  )
}

describe('SegPill', () => {
  it('segpill_exists_hidden_and_keeps_buttons_semantics', () => {
    const { container } = render(<Demo />)
    const pill = container.querySelector('.seg-pill')
    expect(pill).not.toBeNull()
    expect(pill).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Op b' }))
    expect(container.querySelector('.seg-pill')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Op b' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Op a' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByRole('button')).toHaveLength(3)
  })

  it('replaces the pill when fonts finish loading', async () => {
    const original = Object.getOwnPropertyDescriptor(document, 'fonts')
    let resolveReady: () => void = () => {}
    const ready = new Promise<void>((r) => {
      resolveReady = r
    })
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready, addEventListener: () => {}, removeEventListener: () => {} },
    })
    try {
      const { container } = render(<Demo />)
      const pill = container.querySelector<HTMLElement>('.seg-pill')!
      const on = screen.getByRole('button', { name: 'Op a' })
      Object.defineProperty(on, 'offsetLeft', { configurable: true, value: 37 })
      Object.defineProperty(on, 'offsetWidth', { configurable: true, value: 91 })
      resolveReady()
      await act(async () => {
        await ready
      })
      expect(pill.style.left).toBe('37px')
      expect(pill.style.width).toBe('91px')
    } finally {
      if (original) Object.defineProperty(document, 'fonts', original)
      else delete (document as unknown as Record<string, unknown>).fonts
    }
  })
})
