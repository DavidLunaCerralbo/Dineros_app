type NumericKey<T> = { [K in keyof T]-?: T[K] extends number | null | undefined ? K : never }[keyof T]

// La fila con el mayor (max) o menor (min) valor de una clave; las filas sin valor no cuentan y en un empate gana la primera
export function extremeRow<T>(rows: readonly T[], key: NumericKey<T>, which: 'max' | 'min'): T | null {
  let out: T | null = null
  let outValue = 0
  for (const r of rows) {
    const v = r[key] as number | null | undefined
    if (v == null) continue
    if (out === null || (which === 'max' ? v > outValue : v < outValue)) {
      out = r
      outValue = v
    }
  }
  return out
}
