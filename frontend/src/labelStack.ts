export interface StackItem { id: string; y: number; h: number; priority: number; anchor?: boolean }

// Distancia mínima entre centros de dos etiquetas contiguas.
const dist = (a: StackItem, b: StackItem, gap: number) => (a.h + b.h) / 2 + gap

function neededHeight(items: StackItem[], gap: number) {
  return items.reduce((s, i) => s + i.h + gap, 0) - gap
}

/** y = centro deseado (px). Devuelve el centro colocado o null si la etiqueta se oculta. */
export function stackLabels(items: StackItem[], top: number, bottom: number, gap = 2): Map<string, number | null> {
  const result = new Map<string, number | null>()
  const avail = bottom - top

  // 1. Ocultar por prioridad (mayor número = menos importante) hasta que quepan.
  let kept = items.slice()
  const byWorst = items
    .map((it, idx) => ({ it, idx }))
    .filter(({ it }) => !it.anchor)
    .sort((a, b) => b.it.priority - a.it.priority || b.idx - a.idx)
  for (const { it } of byWorst) {
    if (kept.length === 0 || neededHeight(kept, gap) <= avail) break
    kept = kept.filter((k) => k !== it)
  }
  for (const it of items) result.set(it.id, null)
  if (kept.length === 0) return result

  // 2. Barrido desde el ancla.
  const sorted = kept
    .map((it, idx) => ({ it, idx }))
    .sort((a, b) => a.it.y - b.it.y || a.it.priority - b.it.priority || a.idx - b.idx)
    .map(({ it }) => it)
  const pos = sorted.map((it) => it.y)
  const k = sorted.findIndex((it) => it.anchor)
  if (k >= 0) {
    for (let i = k - 1; i >= 0; i--) pos[i] = Math.min(pos[i], pos[i + 1] - dist(sorted[i], sorted[i + 1], gap))
    for (let i = k + 1; i < sorted.length; i++) pos[i] = Math.max(pos[i], pos[i - 1] + dist(sorted[i], sorted[i - 1], gap))
  } else {
    for (let i = 1; i < sorted.length; i++) pos[i] = Math.max(pos[i], pos[i - 1] + dist(sorted[i], sorted[i - 1], gap))
  }

  // 3. Mantener dentro de [top, bottom]: desplaza hacia dentro (el ancla solo si no hay otra opción).
  for (let i = 0; i < sorted.length; i++) {
    const min = i === 0 ? top + sorted[i].h / 2 : Math.max(top + sorted[i].h / 2, pos[i - 1] + dist(sorted[i], sorted[i - 1], gap))
    pos[i] = Math.max(pos[i], min)
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const max = i === sorted.length - 1 ? bottom - sorted[i].h / 2 : Math.min(bottom - sorted[i].h / 2, pos[i + 1] - dist(sorted[i], sorted[i + 1], gap))
    pos[i] = Math.min(pos[i], max)
  }

  sorted.forEach((it, i) => result.set(it.id, pos[i]))
  return result
}
