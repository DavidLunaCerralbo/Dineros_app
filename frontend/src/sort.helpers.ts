export function compare<T>(a: T, b: T, key: keyof T) {
  const va: unknown = a[key]
  const vb: unknown = b[key]
  if (va == null) return 1
  if (vb == null) return -1
  if (typeof va === 'string' && typeof vb === 'string') return va.localeCompare(vb)
  return (va as number) - (vb as number)
}

// Copia ordenada: los valores ausentes (null/undefined) quedan al final en las dos direcciones
export function sortRows<T>(rows: T[], key: keyof T, desc: boolean): T[] {
  const present = rows.filter((r) => r[key] != null)
  const absent = rows.filter((r) => r[key] == null)
  present.sort((a, b) => {
    const c = compare(a, b, key)
    return desc ? -c : c
  })
  return [...present, ...absent]
}
