import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchMetrics, fetchOpportunities, removeSymbol, type Row, type Universe } from './api'
import { useUndoDelete } from './useUndoDelete'
import { countInZone, zoneThresholds } from './ZoneMark.helpers'

const UNDO_MS = 5000

export type Zone = { n: number } | 'error' | null
export type Thresholds = { minDrop: number | null; maxPe: number | null; universe: Universe }

// Clave de la petición del recuento (umbrales y lista): un recuento de otra clave está viejo
const zoneKeyOf = (minDrop: number | null, maxPe: number | null, list: string) => `${minDrop}|${maxPe}|${list}`

// Mi lista: filas del servidor, quitar con «Deshacer» y cuántos valores cumplen los umbrales
export function useWatchlist({ thr, oppsVisited }: { thr: Thresholds | null; oppsVisited: boolean }) {
  // Filas tal como las tiene el servidor; las de un borrado pendiente o en vuelo (removed) no se enseñan
  const [allRows, setRows] = useState<Row[] | null>(null)
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  // Sube cuando un DELETE termina: lo que depende de la lista del servidor se vuelve a pedir
  const [syncTick, setSyncTick] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const rows = useMemo(() => (allRows ? allRows.filter((r) => !removed.has(r.symbol)) : null), [allRows, removed])

  const show = useCallback((r: Row[]) => {
    setRows(r)
    setLoadError(null)
  }, [])

  const load = useCallback(async () => {
    try {
      show(await fetchMetrics())
    } catch (e) {
      setLoadError((e as Error).message)
    }
  }, [show])

  // Lo mismo que load(), pero con then: el compilador de React no deja llamar desde un efecto a una función async que cambia estado
  useEffect(() => {
    fetchMetrics().then(show, (e) => setLoadError((e as Error).message))
  }, [show])

  const unmark = useCallback((sym: string) => {
    setRemoved((prev) => {
      if (!prev.has(sym)) return prev
      const next = new Set(prev)
      next.delete(sym)
      return next
    })
  }, [])

  // Borrado ya enviado: al terminar bien la fila sale de la lista; al fallar se recarga; en ambos casos se suelta
  const sendRemoval = useCallback(
    (sym: string, keepalive: boolean) =>
      removeSymbol(sym, { keepalive })
        .then(
          () => {
            setRows((prev) => prev?.filter((r) => r.symbol !== sym) ?? null)
            setSyncTick((n) => n + 1)
          },
          () => load(),
        )
        .then(() => unmark(sym)),
    [load, unmark],
  )
  const del = useUndoDelete<string>(sendRemoval, UNDO_MS, (s) => s)
  const { schedule, cancel, restore, undo } = del

  // Tras quitar con el teclado, el foco pasa al aviso (la fila que lo tenía desaparece)
  const undoButton = useRef<HTMLButtonElement>(null)
  const focusUndoRef = useRef(false)
  useEffect(() => {
    if (!undo || !focusUndoRef.current) return
    focusUndoRef.current = false
    undoButton.current?.focus()
  }, [undo])

  // La fila ya no se ve (está en removed), pero el DELETE espera a que caduque el aviso de «Deshacer»
  const onRemove = (sym: string, byKeyboard = false) => {
    if (!rows?.some((r) => r.symbol === sym)) return
    focusUndoRef.current = byKeyboard
    setRemoved((prev) => new Set(prev).add(sym))
    schedule(sym)
  }

  // Anula el borrado pendiente: la fila vuelve a su sitio y no se envía nada
  const cancelUndo = useCallback(() => {
    const sym = cancel()
    if (sym) unmark(sym)
  }, [cancel, unmark])

  // Antes de añadir un símbolo: si su borrado está pendiente se anula y no hace falta añadirlo (true);
  // si ya se envió, espera a que termine y hay que añadirlo (false)
  const restoreRemoved = useCallback(
    async (sym: string) => {
      const ok = await restore(sym)
      if (ok) unmark(sym)
      return ok
    },
    [restore, unmark],
  )

  const listKey = rows ? rows.map((r) => r.symbol).join(',') : null
  const zoneKey = thr && listKey !== null ? zoneKeyOf(thr.minDrop, thr.maxPe, listKey) : null
  const [zoneRaw, setZoneRaw] = useState<{ zone: NonNullable<Zone>; key: string | null } | null>(null)
  const zone: Zone = zoneRaw && zoneRaw.key === zoneKey ? zoneRaw.zone : null
  const onWatchZone = useCallback(
    (z: NonNullable<Zone>, q: { minDrop: number | null; maxPe: number | null; list: string }) =>
      setZoneRaw({ zone: z, key: zoneKeyOf(q.minDrop, q.maxPe, q.list) }),
    [],
  )

  useEffect(() => {
    // Con Oportunidades montada y el universo «Mi lista», ella ya hace esta petición y nos avisa de su resultado (onWatchZone)
    if (!thr || (oppsVisited && thr.universe === 'watchlist') || listKey === '' || listKey === null || (thr.minDrop == null && thr.maxPe == null)) return
    const ctl = new AbortController()
    const key = zoneKey
    const t = setTimeout(() => {
      const { minDrop, maxPe } = zoneThresholds(thr)
      fetchOpportunities('watchlist', minDrop, maxPe)
        .then((d) => !ctl.signal.aborted && setZoneRaw({ zone: { n: countInZone(d.results) }, key }))
        .catch(() => !ctl.signal.aborted && setZoneRaw({ zone: 'error', key }))
    }, 350)
    return () => {
      ctl.abort()
      clearTimeout(t)
    }
  }, [thr, listKey, zoneKey, syncTick, oppsVisited])

  return {
    rows,
    loadError,
    load,
    removed,
    syncTick,
    onRemove,
    undo,
    cancelUndo,
    undoProps: del.holdProps,
    undoButton,
    restoreRemoved,
    zone,
    onWatchZone,
  }
}
