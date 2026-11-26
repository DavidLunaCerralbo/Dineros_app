import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUndoDelete } from './useUndoDelete'

const MS = 5000

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

// Resuelve true si la promesa ya se ha asentado tras vaciar las microtareas
async function settled(p: Promise<unknown>) {
  let done = false
  void p.then(() => {
    done = true
  })
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return done
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useUndoDelete: restore', () => {
  it('restore anula el borrado pendiente y devuelve true sin enviar', async () => {
    const send = vi.fn()
    const { result } = renderHook(() => useUndoDelete<string>(send, MS, (s) => s))
    act(() => result.current.schedule('A'))
    let ok: boolean | undefined
    await act(async () => {
      ok = await result.current.restore('A')
    })
    expect(ok).toBe(true)
    expect(result.current.undo).toBeNull()
    await act(async () => {
      vi.advanceTimersByTime(MS * 2)
    })
    expect(send).not.toHaveBeenCalled()
  })

  it('restore espera al envío en vuelo de esa clave y devuelve false', async () => {
    const d = deferred()
    const send = vi.fn(() => d.promise)
    const { result } = renderHook(() => useUndoDelete<string>(send, MS, (s) => s))
    act(() => result.current.schedule('A'))
    await act(async () => {
      vi.advanceTimersByTime(MS)
    })
    expect(send).toHaveBeenCalledWith('A', false)
    const p = result.current.restore('A')
    expect(await settled(p)).toBe(false)
    d.resolve()
    let ok: boolean | undefined
    await act(async () => {
      ok = await p
    })
    expect(ok).toBe(false)
  })

  it('restore de otra clave devuelve false sin esperar', async () => {
    const d = deferred()
    const send = vi.fn(() => d.promise)
    const { result } = renderHook(() => useUndoDelete<string>(send, MS, (s) => s))
    act(() => result.current.schedule('A'))
    await act(async () => {
      vi.advanceTimersByTime(MS)
    })
    const p = result.current.restore('B').then((v) => v)
    expect(await settled(p)).toBe(true)
    expect(await p).toBe(false)
    d.resolve()
  })

  it('un send que devuelve promesa se suelta del vuelo al terminar', async () => {
    const d = deferred()
    const send = vi.fn(() => d.promise)
    const { result } = renderHook(() => useUndoDelete<string>(send, MS, (s) => s))
    act(() => result.current.schedule('A'))
    await act(async () => {
      vi.advanceTimersByTime(MS)
    })
    expect(await settled(result.current.restore('A'))).toBe(false)
    await act(async () => {
      d.resolve()
      await d.promise
    })
    const p = result.current.restore('A')
    expect(await settled(p)).toBe(true)
    expect(await p).toBe(false)
  })

  it('sin keyOf se comporta como antes', async () => {
    const send = vi.fn()
    const { result } = renderHook(() => useUndoDelete<string>(send, MS))
    act(() => result.current.schedule('A'))
    expect(result.current.undo).toBe('A')
    await act(async () => {
      vi.advanceTimersByTime(MS)
    })
    expect(send).toHaveBeenCalledWith('A', false)
    expect(result.current.undo).toBeNull()
    act(() => result.current.schedule('B'))
    let item: string | null = null
    act(() => {
      item = result.current.cancel()
    })
    expect(item).toBe('B')
  })
})
