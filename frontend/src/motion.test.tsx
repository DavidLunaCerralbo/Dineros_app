import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCountUp, useEntrance } from './motion'

const original = window.matchMedia

function normalMotion() {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

afterEach(() => {
  window.matchMedia = original
  vi.useRealTimers()
})

describe('motion con movimiento reducido (setup)', () => {
  it('count_up_reduced_returns_final', () => {
    const { result } = renderHook(() => useCountUp(42))
    expect(result.current).toBe(42)
  })

  it('count_up_null_stays_null', () => {
    const { result } = renderHook(() => useCountUp(null))
    expect(result.current).toBeNull()
  })

  it('entrance_reduced_never_enters', () => {
    const { result } = renderHook(() => useEntrance(true))
    expect(result.current.className).toBe('stage')
  })
})

describe('motion con movimiento normal', () => {
  beforeEach(() => {
    normalMotion()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] })
  })

  it('count_up_retarget_ends_at_new_value', () => {
    const { result, rerender } = renderHook(({ v }) => useCountUp(v), { initialProps: { v: 10 as number | null } })
    act(() => { vi.advanceTimersByTime(450) })
    rerender({ v: 50 })
    act(() => { vi.advanceTimersByTime(3000) })
    expect(result.current).toBe(50)
  })

  it('entrance_replays_on_reactivation', () => {
    const { result, rerender } = renderHook(({ a }) => useEntrance(a), { initialProps: { a: false } })
    expect(result.current.className).toBe('stage')
    rerender({ a: true })
    expect(result.current.className).toContain('is-entering')
    act(() => { vi.advanceTimersByTime(2000) })
    expect(result.current.className).toBe('stage')
    rerender({ a: false })
    rerender({ a: true })
    expect(result.current.className).toContain('is-entering')
  })

  it('entrance_lets_late_mounted_item_finish', async () => {
    function Probe({ late }: { late: boolean }) {
      const e = useEntrance(true)
      return <div data-testid="s" className={e.className} ref={e.ref}>{late && <div className="enter-item" />}</div>
    }
    const { container, rerender } = render(<Probe late={false} />)
    const stage = () => container.firstElementChild as HTMLElement
    expect(stage().className).toContain('is-entering')
    act(() => { vi.advanceTimersByTime(1200) })
    rerender(<Probe late />)
    await act(async () => {})
    // el elemento lleva 1,4 s animando (menos que su tope de ~1,5 s): no se le quita la entrada
    act(() => { vi.advanceTimersByTime(1400) })
    expect(stage().className).toContain('is-entering')
    act(() => { vi.advanceTimersByTime(400) })
    expect(stage().className).toBe('stage')
  })
})
