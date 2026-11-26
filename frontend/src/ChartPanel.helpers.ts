import type { Range } from './api'

// El rango más corto de 1A, 2A y 5A que contiene la fecha (10A si es más antigua)
export function rangeFor(date: string, today: Date = new Date()): Range {
  for (const [id, months] of [['1a', 12], ['2a', 24], ['5a', 60]] as const) {
    const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - months, today.getUTCDate()))
    if (date >= from.toISOString().slice(0, 10)) return id
  }
  return '10a'
}
