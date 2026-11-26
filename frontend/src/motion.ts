import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'
// Tope de una entrada: retraso (hasta 800 ms) + animación (0,7 s) de un elemento, con un poco de margen
const ENTRANCE_MS = 1600

// Orden de entrada de un elemento (--i) y, si hace falta, su retraso base (--d)
export function stagger(i: number, d?: string): CSSProperties {
  return (d ? { '--i': i, '--d': d } : { '--i': i }) as unknown as CSSProperties
}

// Movimiento reducido: un solo matchMedia y un solo listener para toda la app
let source: typeof window.matchMedia | null = null
let mql: MediaQueryList | null = null
const listeners = new Set<() => void>()

function notify() {
  listeners.forEach((l) => l())
}

function query(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  if (source !== window.matchMedia) {
    // matchMedia cambió (p. ej. un test lo sustituye): se vuelve a leer y a escuchar
    mql?.removeEventListener?.('change', notify)
    source = window.matchMedia
    mql = window.matchMedia(QUERY)
    if (listeners.size) mql.addEventListener?.('change', notify)
  }
  return mql
}

function subscribe(listener: () => void) {
  const q = query()
  if (listeners.size === 0) q?.addEventListener?.('change', notify)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) mql?.removeEventListener?.('change', notify)
  }
}

const reducedNow = () => query()?.matches ?? false

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, reducedNow, () => false)
}

// Un único reloj requestAnimationFrame para todas las cifras que cuentan
type Tick = (now: number) => boolean // true cuando ha terminado
const ticks = new Set<Tick>()
let frame = 0

function loop() {
  const now = performance.now()
  ticks.forEach((t) => {
    if (t(now)) ticks.delete(t)
  })
  frame = ticks.size ? requestAnimationFrame(loop) : 0
}

function addTick(t: Tick) {
  ticks.add(t)
  if (!frame) frame = requestAnimationFrame(loop)
  return () => {
    ticks.delete(t)
    if (ticks.size === 0 && frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
  }
}

// Cuenta desde 0 (o desde el valor mostrado) hasta `value`; con movimiento reducido o sin dato, devuelve `value`
export function useCountUp(value: number | null, duration = 900): number | null {
  const reduced = useReducedMotion()
  const [shown, setShown] = useState(0)
  const current = useRef(0)
  useEffect(() => {
    if (reduced || value === null) return
    const from = current.current
    const t0 = performance.now()
    return addTick((now) => {
      const p = Math.min(1, (now - t0) / duration)
      const v = p >= 1 ? value : from + (value - from) * (1 - Math.pow(1 - p, 4))
      current.current = v
      setShown(v)
      return p >= 1
    })
  }, [value, duration, reduced])
  return reduced || value === null ? value : shown
}

// Contenedor de una pestaña: 'stage is-entering' desde que se activa hasta que acaba la entrada.
// Cada elemento nuevo que monta dentro mientras dura la entrada reinicia la espera, así que el que
// llega tarde (datos que tardan) completa su animación entera antes de que se quite la clase.
export function useEntrance(active: boolean): { className: string; ref: (node: HTMLElement | null) => void } {
  const reduced = useReducedMotion()
  const [prev, setPrev] = useState(active)
  const [entering, setEntering] = useState(active && !reduced)
  const [node, setNode] = useState<HTMLElement | null>(null)
  if (active !== prev) {
    setPrev(active)
    setEntering(active && !reduced)
  }
  useEffect(() => {
    if (!entering) return
    let id = setTimeout(() => setEntering(false), ENTRANCE_MS)
    let observer: MutationObserver | null = null
    if (node && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver((records) => {
        if (!records.some((r) => r.addedNodes.length > 0)) return
        clearTimeout(id)
        id = setTimeout(() => setEntering(false), ENTRANCE_MS)
      })
      observer.observe(node, { childList: true, subtree: true })
    }
    return () => {
      clearTimeout(id)
      observer?.disconnect()
    }
  }, [entering, node])
  return { className: entering && !reduced ? 'stage is-entering' : 'stage', ref: setNode }
}
