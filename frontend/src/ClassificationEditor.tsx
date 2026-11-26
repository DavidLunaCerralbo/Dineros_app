import { useEffect, useRef, useState } from 'react'
import { fetchClassification, patchClassification, type ClassificationData } from './classificationApi'
import { fmtPct } from './format'

interface Row {
  key: string
  pct: string // lo que se ve en el campo, en puntos porcentuales y con coma decimal si la hay
}

const POLL_MS = 3000
const SOURCE = { yahoo: 'según Yahoo', manual: 'a mano' } as const
const CLASS_NAME = { EQUITY: 'Renta variable', FIXED: 'Renta fija' } as const

const toRows = (d: ClassificationData): Row[] =>
  d.sectors.map((s) => ({ key: s.key, pct: String(Math.round(s.weight * 1000) / 10).replace('.', ',') }))

// Vacío vale 0; un texto que no es número o es negativo, NaN
const parsePct = (text: string) => {
  const t = text.trim().replace(',', '.')
  return t === '' ? 0 : /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN
}

/** Clasificación editable de un símbolo (o de `position:<id>`): renta fija o variable y reparto por sectores. */
export default function ClassificationEditor({ classKey, onSaved }: { classKey: string; onSaved?: () => void }) {
  const [data, setData] = useState<ClassificationData | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const keyRef = useRef(classKey)
  useEffect(() => {
    keyRef.current = classKey
  }, [classKey])
  // Lo último pintado, para que el sondeo sepa si hay algo a medio editar sin leer estado viejo
  const latest = useRef<{ rows: Row[]; data: ClassificationData | null }>({ rows, data })
  useEffect(() => {
    latest.current = { rows, data }
  })

  function accept(d: ClassificationData) {
    setData(d)
    setRows(toRows(d))
  }

  // Mientras Yahoo lee la clasificación se vuelve a pedir cada pocos segundos, sin pisar lo que se esté editando
  useEffect(() => {
    const ctl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const isDirty = () => {
      const { rows: r, data: d } = latest.current
      return d != null && JSON.stringify(r) !== JSON.stringify(toRows(d))
    }
    const load = (first: boolean) =>
      fetchClassification(classKey).then(
        (d) => {
          if (ctl.signal.aborted) return
          if (first || !isDirty()) accept(d)
          if (d.pending) timer = setTimeout(() => load(false), POLL_MS)
        },
        (e) => !ctl.signal.aborted && first && setError((e as Error).message),
      )
    void load(true)
    return () => {
      ctl.abort()
      clearTimeout(timer)
    }
  }, [classKey])

  async function save(body: Parameters<typeof patchClassification>[1]) {
    const k = classKey
    setBusy(true)
    setError(null)
    try {
      const d = await patchClassification(k, body)
      if (keyRef.current === k) accept(d)
      onSaved?.()
    } catch (e) {
      if (keyRef.current === k) setError((e as Error).message)
    } finally {
      if (keyRef.current === k) setBusy(false)
    }
  }

  if (!data) {
    return error ? (
      <p className="form-error" role="alert">{error}</p>
    ) : (
      <p className="profile-none">Cargando clasificación…</p>
    )
  }

  const values = rows.map((r) => parsePct(r.pct))
  const invalid = values.some((v) => Number.isNaN(v))
  const total = invalid ? 0 : values.reduce((a, b) => a + b, 0)
  const dirty = JSON.stringify(rows) !== JSON.stringify(toRows(data))
  // Los pesos de Yahoo se ven redondeados a 0,1: sin tocar nada no se manda nada, así que no hay error que dar.
  // Tocado, se compara lo que se va a mandar (fracciones) con la misma tolerancia que el servidor.
  const over = dirty && !invalid && total / 100 > 1 + 1e-9
  const rest = Math.max(0, 100 - total)
  const free = data.sector_options.filter((o) => !rows.some((r) => r.key === o.key))

  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  const manualClass = data.asset_class_source === 'manual' ? (data.asset_class ?? '') : ''
  const classText = data.asset_class
    ? `${CLASS_NAME[data.asset_class]} · ${SOURCE[data.asset_class_source ?? 'yahoo']}`
    : 'Sin clasificar'

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (invalid || over || busy) return
    const sectors: Record<string, number> = {}
    rows.forEach((r, i) => {
      if (values[i] > 0) sectors[r.key] = values[i] / 100
    })
    void save({ sectors })
  }

  return (
    <div className="cls">
      <div className="cls-class">
        <p className="cls-state">{classText}</p>
        <label className="cls-field">
          <span>Renta fija o variable</span>
          <select
            value={manualClass}
            disabled={busy}
            onChange={(e) => void save({ asset_class: e.target.value === '' ? null : (e.target.value as 'EQUITY' | 'FIXED') })}
          >
            <option value="">Según Yahoo</option>
            <option value="EQUITY">Renta variable</option>
            <option value="FIXED">Renta fija</option>
          </select>
        </label>
      </div>

      {data.asset_class !== 'FIXED' && (
        <form className="cls-split" aria-label="Reparto por sectores" onSubmit={submit}>
          <p className="cls-state">
            Reparto por sector{data.sectors_source ? ` · ${SOURCE[data.sectors_source]}` : ''}
          </p>
          {rows.length > 0 && (
            <ul className="cls-rows">
              {rows.map((r, i) => (
                <li key={r.key} className="cls-row">
                  <select aria-label={`Sector ${i + 1}`} value={r.key} onChange={(e) => setRow(i, { key: e.target.value })}>
                    {data.sector_options.filter((o) => o.key === r.key || free.some((f) => f.key === o.key)).map((o) => (
                      <option key={o.key} value={o.key}>{o.name}</option>
                    ))}
                  </select>
                  <input
                    inputMode="decimal"
                    aria-label={`Porcentaje del sector ${i + 1}`}
                    aria-invalid={Number.isNaN(values[i]) || undefined}
                    value={r.pct}
                    onChange={(e) => setRow(i, { pct: e.target.value })}
                  />
                  <span className="cls-unit" aria-hidden="true">%</span>
                  <button type="button" className="cls-x" aria-label={`Quitar el sector ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </li>
              ))}
              {!invalid && !over && rest > 1e-9 && (
                <li className="cls-row cls-other">
                  <span>Otro</span>
                  <span className="cls-rest">{fmtPct(rest / 100, false)}</span>
                </li>
              )}
            </ul>
          )}
          {over && <p className="form-error" role="alert">El reparto no puede pasar del 100 %.</p>}
          {invalid && <p className="form-error" role="alert">Escribe cada porcentaje como un número, sin signos.</p>}
          <div className="cls-actions">
            {free.length > 0 && (
              <button type="button" className="pf-btn" onClick={() => setRows([...rows, { key: free[0].key, pct: '' }])}>
                + Añadir sector
              </button>
            )}
            <button type="submit" className="pf-btn pf-primary" disabled={busy || invalid || over || !dirty}>
              {busy ? 'Guardando…' : 'Guardar'}
            </button>
            {data.sectors_source === 'manual' && (
              <button type="button" className="pf-btn" disabled={busy} onClick={() => void save({ sectors: null })}>
                Volver al de Yahoo
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}
