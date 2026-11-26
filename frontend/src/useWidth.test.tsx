import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWidth } from './useWidth'

function Probe() {
  const [ref, width] = useWidth<HTMLDivElement>(640)
  return <div ref={ref} data-testid="ancho">{width}</div>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useWidth', () => {
  it('sin ResizeObserver devuelve el ancho inicial', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    render(<Probe />)
    expect(screen.getByTestId('ancho').textContent).toBe('640')
  })

  it('sigue el ancho que cuenta el observador', () => {
    let callback: ResizeObserverCallback = () => {}
    const disconnect = vi.fn()
    class FakeObserver {
      constructor(cb: ResizeObserverCallback) {
        callback = cb
      }
      observe() {}
      unobserve() {}
      disconnect = disconnect
    }
    vi.stubGlobal('ResizeObserver', FakeObserver)
    const { unmount } = render(<Probe />)
    act(() => {
      callback([{ contentRect: { width: 321 } } as ResizeObserverEntry], {} as ResizeObserver)
    })
    expect(screen.getByTestId('ancho').textContent).toBe('321')
    unmount()
    expect(disconnect).toHaveBeenCalled()
  })
})
