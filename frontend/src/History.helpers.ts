import type { Range } from './api'

// Hoy menos N meses naturales (AAAA-MM-DD), recortando al último día del mes como DateOffset(months=N)
function monthsAgo(months: number): string {
  const now = new Date()
  const total = now.getFullYear() * 12 + now.getMonth() - months
  const year = Math.floor(total / 12)
  const month = total % 12
  const day = Math.min(now.getDate(), new Date(year, month + 1, 0).getDate())
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// El rango más corto del gráfico que cubre la fecha de entrada, con meses naturales como el backend
export function rangeFor(entry: string): Range {
  if (monthsAgo(6) <= entry) return '6m'
  if (monthsAgo(12) <= entry) return '1a'
  if (monthsAgo(24) <= entry) return '2a'
  return '5a'
}
