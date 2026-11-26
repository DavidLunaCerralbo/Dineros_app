export type ZoneReason = 'drop' | 'pe'

// Qué cifras cumplen su umbral: caída desde el máximo de 52 semanas (from_52w_high es negativo) o PER positivo bajo su umbral
export function zoneReasons(
  row: { from_52w_high?: number | null; pe?: number | null },
  thr: { minDrop: number | null; maxPe: number | null },
): ZoneReason[] {
  const reasons: ZoneReason[] = []
  if (thr.minDrop != null && row.from_52w_high != null && row.from_52w_high <= -thr.minDrop) reasons.push('drop')
  if (thr.maxPe != null && row.pe != null && row.pe > 0 && row.pe <= thr.maxPe) reasons.push('pe')
  return reasons
}

// Cumple tus umbrales si cumple todos los definidos (con uno solo definido, ese; sin ninguno, nadie)
export function inZone(reasons: ZoneReason[], thr: { minDrop: number | null; maxPe: number | null }): boolean {
  const defined = (thr.minDrop != null ? 1 : 0) + (thr.maxPe != null ? 1 : 0)
  return defined > 0 && reasons.length === defined
}

// Cuántas filas cumplen todos los umbrales definidos, según el servidor (`in_zone`)
export function countInZone(rows: { in_zone?: boolean }[]): number {
  return rows.filter((r) => r.in_zone).length
}

// Umbrales de Oportunidades (minDrop en %) en la forma que usa zoneReasons (caída como fracción)
export function zoneThresholds(thr: { minDrop: number | null; maxPe: number | null } | null): { minDrop: number | null; maxPe: number | null } {
  return { minDrop: thr?.minDrop != null ? thr.minDrop / 100 : null, maxPe: thr?.maxPe ?? null }
}
