import { useEffect, useRef } from 'react'

// Píldora que se desliza detrás del botón con aria-pressed="true" del grupo .seg que la contiene.
// Es decorativa: el estado accesible sigue siendo aria-pressed de los botones.
export default function SegPill() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const pill = ref.current
    const seg = pill?.parentElement
    if (!pill || !seg) return
    const state = { placed: false }
    const place = () => {
      const on = seg.querySelector<HTMLElement>('button[aria-pressed="true"]')
      if (!on) {
        pill.style.opacity = '0'
        return
      }
      if (!state.placed) pill.style.transition = 'none'
      pill.style.opacity = '1'
      pill.style.left = `${on.offsetLeft}px`
      pill.style.width = `${on.offsetWidth}px`
      pill.style.top = `${on.offsetTop}px`
      pill.style.height = `${on.offsetHeight}px`
      if (!state.placed) {
        void pill.offsetWidth
        pill.style.transition = ''
        state.placed = true
      }
    }
    place()
    const mo = new MutationObserver(place)
    mo.observe(seg, { attributes: true, attributeFilter: ['aria-pressed'], subtree: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    ro?.observe(seg)
    // Las fuentes web cambian el ancho de los botones al cargar: recoloca.
    const alive = { current: true }
    const fonts = document.fonts
    fonts?.ready?.then(() => {
      if (alive.current) place()
    })
    fonts?.addEventListener?.('loadingdone', place)
    return () => {
      alive.current = false
      fonts?.removeEventListener?.('loadingdone', place)
      mo.disconnect()
      ro?.disconnect()
    }
  }, [])
  return <span ref={ref} className="seg-pill" aria-hidden="true" />
}
