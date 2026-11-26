import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { formatRoute, parseHash, type Route } from './route'

const HOME: Route = { tab: 'tracking', testId: null, ficha: null }
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

function subscribe(cb: () => void) {
  listeners.add(cb)
  window.addEventListener('popstate', cb)
  window.addEventListener('hashchange', cb)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('popstate', cb)
    window.removeEventListener('hashchange', cb)
  }
}

const snapshot = () => window.location.hash

export function useRoute(): { route: Route; go(r: Route, mode: 'push' | 'replace'): void; back(): void } {
  const hash = useSyncExternalStore(subscribe, snapshot)
  const parsed = useMemo(() => parseHash(hash), [hash])
  const route = parsed ?? HOME

  // Dirección desconocida: abre Seguimiento y la sustituye, sin entrada nueva
  useEffect(() => {
    if (parsed !== null) return
    window.history.replaceState(window.history.state, '', formatRoute(HOME))
    notify()
  }, [parsed])

  const go = useCallback((r: Route, mode: 'push' | 'replace') => {
    const next = formatRoute(r)
    if (mode === 'push') {
      if (next === window.location.hash) return
      window.history.pushState({ prev: window.location.hash }, '', next)
    } else {
      window.history.replaceState(window.history.state, '', next)
    }
    notify()
  }, [])

  const back = useCallback(() => window.history.back(), [])
  return { route, go, back }
}
