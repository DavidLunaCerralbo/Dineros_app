import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

// Desplegable con panel: se cierra al pulsar fuera y con Escape (devolviendo el foco al botón)
// Con `empty` (sin opciones que enseñar) se cierra y no se reabre solo al volver las opciones
export function useDropdown(empty = false) {
  const [open, setOpen] = useState(false)
  if (empty && open) setOpen(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation()
      setOpen(false)
      button.current?.focus()
    }
  }

  return { open, setOpen, root, button, panelId, onKeyDown }
}
