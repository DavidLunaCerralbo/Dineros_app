import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from 'react'

// Borrado con «Deshacer»: la petición no sale hasta que caduca el aviso. Al cerrar o recargar la página
// (pagehide) o al desmontar, el borrado pendiente se envía igualmente; en pagehide con keepalive.
// El aviso no caduca mientras tenga el foco o el ratón encima (`holdProps` va en el elemento del aviso);
// al soltar los dos, el plazo empieza de nuevo.
export function useUndoDelete<T>(
  send: (item: T, keepalive: boolean) => void | Promise<unknown>,
  ms: number,
  keyOf?: (item: T) => string,
) {
  const pending = useRef<{ item: T; timer: ReturnType<typeof setTimeout> } | null>(null)
  const sendRef = useRef(send)
  const keyOfRef = useRef(keyOf)
  useEffect(() => {
    sendRef.current = send
    keyOfRef.current = keyOf
  })
  // Envíos ya salidos que aún no han terminado, por clave (solo con keyOf y un send que devuelve promesa)
  const inflight = useRef(new Map<string, Promise<void>>())
  const holds = useRef({ focus: false, pointer: false })
  const [undo, setUndo] = useState<T | null>(null)

  const flush = useCallback((keepalive = false) => {
    const p = pending.current
    if (!p) return
    clearTimeout(p.timer)
    pending.current = null
    holds.current = { focus: false, pointer: false }
    setUndo(null)
    const result = sendRef.current(p.item, keepalive)
    const key = keyOfRef.current?.(p.item)
    if (key === undefined || !result) return
    const job: Promise<void> = Promise.resolve(result)
      .then(
        () => {},
        () => {},
      )
      .then(() => {
        if (inflight.current.get(key) === job) inflight.current.delete(key)
      })
    inflight.current.set(key, job)
  }, [])

  const schedule = useCallback(
    (item: T) => {
      flush()
      holds.current = { focus: false, pointer: false }
      pending.current = { item, timer: setTimeout(flush, ms) }
      setUndo(item)
    },
    [flush, ms],
  )

  // Anula el borrado pendiente (aún sin enviar) y devuelve el elemento
  const cancel = useCallback((): T | null => {
    const p = pending.current
    if (!p) return null
    clearTimeout(p.timer)
    pending.current = null
    holds.current = { focus: false, pointer: false }
    setUndo(null)
    return p.item
  }, [])

  const hold = useCallback(
    (kind: 'focus' | 'pointer', on: boolean) => {
      holds.current[kind] = on
      const p = pending.current
      if (!p) return
      clearTimeout(p.timer)
      if (!holds.current.focus && !holds.current.pointer) p.timer = setTimeout(flush, ms)
    },
    [flush, ms],
  )

  const holdProps = useMemo(
    () => ({
      onMouseEnter: () => hold('pointer', true),
      onMouseLeave: () => hold('pointer', false),
      onFocus: () => hold('focus', true),
      onBlur: (e: FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold('focus', false)
      },
    }),
    [hold],
  )

  useEffect(() => {
    const onHide = () => flush(true)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      flush()
    }
  }, [flush])

  // Antes de volver a añadir algo: si su borrado está pendiente se anula y no hace falta añadirlo (true);
  // si ya salió, espera a que termine y hay que añadirlo (false)
  const restore = useCallback(
    async (key: string): Promise<boolean> => {
      const p = pending.current
      if (p && keyOfRef.current?.(p.item) === key) {
        cancel()
        return true
      }
      await inflight.current.get(key)
      return false
    },
    [cancel],
  )

  return { undo, schedule, cancel, flush, holdProps, restore }
}
