import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  deleteDividend,
  deleteMovement,
  deletePosition,
  deleteValuation,
  fetchPosition,
  updateDividend,
  updateMovement,
  updatePosition,
  updateValuation,
  type Dividend,
  type Movement,
  type PositionDetail as Detail,
  type Valuation,
} from './api'
import ChartPanel from './ChartPanel'
import ClassificationEditor from './ClassificationEditor'
import { dayFmt, EMDASH, eurAxis, fmtEur, fmtEurSigned, fmtNum, fmtPctD, fmtPctPlainD, fmtPrice, fmtUnits, tone } from './format'
import LineChart, { type Series } from './LineChart'

const fmtDay = (d: string) => dayFmt.format(new Date(d))
// AAAA-MM-DD a DD/MM/AAAA para los nombres accesibles de los botones
const numericDay = (d: string) => d.split('-').reverse().join('/')

type Editing = { kind: 'movement' | 'valuation' | 'dividend'; id: number } | { kind: 'name' } | null

function lessThanAYear(first: string | null) {
  if (!first) return false
  return (Date.now() - new Date(first).getTime()) / 86_400_000 < 365
}

function EditForm({
  label,
  fields,
  onSave,
  onCancel,
}: {
  label: string
  fields: { key: string; label: string; type: string; value: string; optional?: boolean; options?: { value: string; label: string }[] }[]
  onSave: (values: Record<string, string>) => Promise<void>
  onCancel: () => void
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, f.value])))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave(values)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="pf-form" aria-label={label} onSubmit={submit}>
      {fields.map((f) => (
        <label key={f.key}>
          {f.label}
          {f.options ? (
            <select value={values[f.key]} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          ) : (
            <input
              type={f.type}
              step={f.type === 'number' ? 'any' : undefined}
              value={values[f.key]}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              required={!f.optional}
            />
          )}
        </label>
      ))}
      <button type="submit" className="pf-btn pf-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
      <button type="button" className="pf-btn" onClick={onCancel}>Cancelar</button>
      {error && <p className="pf-error" role="alert">{error}</p>}
    </form>
  )
}

async function requestPosition(id: number): Promise<Detail> {
  const d = await fetchPosition(id)
  if (!d || !Array.isArray(d.movements) || !Array.isArray(d.valuations) || !d.series) throw new Error('Respuesta inesperada del servidor.')
  return d
}

// Lista de apuntes con fecha e importe en euros (dividendos, valores apuntados), cada uno con Editar y Borrar
function DatedAmountList({
  kind, noun, amountKey, amountLabel, items, editing, setEditing, onSave, onDelete,
}: {
  kind: 'valuation' | 'dividend'
  noun: string
  amountKey: string
  amountLabel: string
  items: { id: number; date: string; amount: number }[]
  editing: Editing
  setEditing: (e: Editing) => void
  onSave: (item: { id: number }) => (v: Record<string, string>) => Promise<void>
  onDelete: (id: number) => void
}) {
  return (
    <ul className="pf-list">
      {items.map((it) => (
        <li key={it.id}>
          {editing?.kind === kind && editing.id === it.id ? (
            <EditForm
              label={`Editar ${noun}`}
              fields={[
                { key: 'date', label: 'Fecha', type: 'date', value: it.date },
                { key: amountKey, label: amountLabel, type: 'number', value: String(it.amount) },
              ]}
              onSave={onSave(it)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <>
              <span>{fmtDay(it.date)}</span>
              <span>{fmtEur(it.amount)}</span>
              <button className="pf-btn" aria-label={`Editar ${noun} del ${numericDay(it.date)}`} onClick={() => setEditing({ kind, id: it.id })}>Editar</button>
              <button className="pf-btn" aria-label={`Borrar ${noun} del ${numericDay(it.date)}`} onClick={() => onDelete(it.id)}>Borrar</button>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

export default function PositionDetail({
  id, onChanged, reloadKey = 0, onOpenCompany,
}: { id: number; onChanged: () => void; reloadKey?: number; onOpenCompany?: (symbol: string, opener?: HTMLElement | null) => void }) {
  const [data, setData] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [closed, setClosed] = useState(false)

  const show = useCallback((d: Detail) => {
    setData(d)
    setError(null)
  }, [])

  const load = useCallback(async () => {
    try {
      show(await requestPosition(id))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [id, show])

  // Se vuelve a pedir al cambiar de posición o cuando la pantalla apunta algo (reloadKey)
  useEffect(() => {
    requestPosition(id).then(show).catch((e) => setError((e as Error).message))
  }, [id, reloadKey, show])

  const series = useMemo<Series[]>(() => {
    if (!data) return []
    return [
      { id: 'value', label: 'Valor', color: 'var(--series-1)', values: data.series.value },
      { id: 'invested', label: 'Aportado', color: 'var(--series-2)', values: data.series.invested },
    ]
  }, [data])

  async function changed() {
    setEditing(null)
    await load()
    onChanged()
  }

  async function run(action: () => Promise<unknown>) {
    try {
      await action()
      await changed()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (closed) return null
  if (!data) {
    return (
      <section className="panel pf-detail">
        {error ? <p className="banner" role="alert">No se ha podido cargar la posición: {error}</p> : <p className="pf-empty">Cargando la posición…</p>}
      </section>
    )
  }

  const yahoo = data.source === 'YAHOO'
  const short = lessThanAYear(data.first_date)

  function movementFields(m: Movement) {
    const date = { key: 'date', label: 'Fecha', type: 'date', value: m.date }
    const type = {
      key: 'type', label: 'Tipo', type: 'select', value: m.type,
      options: [
        { value: 'BUY', label: yahoo ? 'Compra' : 'Aportación' },
        { value: 'SELL', label: yahoo ? 'Venta' : 'Reembolso' },
      ],
    }
    return yahoo
      ? [
          date, type,
          { key: 'units', label: 'Participaciones', type: 'number', value: String(m.units ?? '') },
          { key: 'price', label: 'Precio', type: 'number', value: String(m.price ?? '') },
          { key: 'amount_eur', label: 'Importe real (€)', type: 'number', value: m.amount_real ? String(m.amount_eur) : '', optional: true },
        ]
      : [date, type, { key: 'amount_eur', label: 'Importe (€)', type: 'number', value: String(m.amount_eur) }]
  }

  function saveMovement(m: Movement) {
    return async (v: Record<string, string>) => {
      const type = v.type as Movement['type']
      if (!yahoo) {
        await updateMovement(m.id, { date: v.date, type, amount_eur: Number(v.amount_eur) })
      } else {
        const real = v.amount_eur.trim() !== '' ? { amount_eur: Number(v.amount_eur) } : m.amount_real ? { amount_eur: null } : {}
        await updateMovement(m.id, { date: v.date, type, units: Number(v.units), price: Number(v.price), ...real })
      }
      await changed()
    }
  }

  function saveValuation(val: Valuation) {
    return async (v: Record<string, string>) => {
      await updateValuation(val.id, { date: v.date, value_eur: Number(v.value_eur) })
      await changed()
    }
  }

  function saveDividend(dv: Dividend) {
    return async (v: Record<string, string>) => {
      await updateDividend(dv.id, { date: v.date, amount_eur: Number(v.amount_eur) })
      await changed()
    }
  }

  function confirmDelete(text: string, action: () => Promise<unknown>) {
    if (window.confirm(text)) run(action)
  }

  async function removePosition() {
    if (!window.confirm(`¿Borrar la posición «${data!.name}» con todos sus movimientos?`)) return
    try {
      await deletePosition(id)
      setClosed(true)
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <section className="panel pf-detail" aria-label={`Posición ${data.name}`}>
      <div className="panel-head">
        <h2 className="pf-title">{data.name}</h2>
        {yahoo && data.symbol && onOpenCompany && (
          <button className="link" onClick={(e) => onOpenCompany(data.symbol, e.currentTarget)}>Ver ficha</button>
        )}
        <div className="pf-actions">
          <button className="pf-btn" onClick={() => setEditing({ kind: 'name' })}>Renombrar</button>
          <button className="pf-btn" onClick={removePosition}>Borrar posición</button>
        </div>
      </div>

      {error && <p className="pf-error" role="alert">{error}</p>}

      {editing?.kind === 'name' && (
        <EditForm
          label="Renombrar posición"
          fields={[{ key: 'name', label: 'Nombre', type: 'text', value: data.name }]}
          onSave={async (v) => {
            await updatePosition(id, { name: v.name.trim() })
            await changed()
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      <dl className="pf-figures pf-figures-flat">
        <div className="pf-lead">
          <dt>Valor hoy</dt>
          <dd>{fmtEur(data.value)}</dd>
        </div>
        <div>
          <dt>Aportado</dt>
          <dd>{fmtEur(data.invested)}</dd>
        </div>
        <div>
          <dt>Ganancia</dt>
          <dd className={tone(data.gain)}>
            {fmtEurSigned(data.gain)}
            <span className="pf-sub">{fmtPctD(data.gain_pct)}</span>
          </dd>
        </div>
        <div>
          <dt>Rentabilidad anual</dt>
          <dd>
            {fmtPctD(data.annualized_return)}
            {short && <span className="pf-sub">(menos de un año)</span>}
          </dd>
        </div>
        {(data.dividends_total ?? 0) > 0 && (
          <div>
            <dt>Dividendos cobrados</dt>
            <dd>{fmtEur(data.dividends_total!)}</dd>
          </div>
        )}
        {yahoo && (
          <>
            <div>
              <dt>PER</dt>
              <dd>{data.pe == null ? EMDASH : fmtNum(data.pe)}</dd>
            </div>
            <div>
              <dt>Caída desde máximos</dt>
              <dd>{fmtPctPlainD(data.from_52w_high)}</dd>
            </div>
          </>
        )}
      </dl>

      {data.series.dates.length > 0 ? (
        <div>
          <ul className="legend pf-legend" aria-label="Líneas del gráfico">
            {series.map((s) => (
              <li key={s.id}><span className="key" style={{ background: s.color }} />{s.label}</li>
            ))}
          </ul>
          <LineChart dates={data.series.dates} series={series} format={(v) => eurAxis.format(v)} label={`Evolución de ${data.name} en euros`} />
        </div>
      ) : (
        <p className="pf-empty">Aún no hay datos para dibujar el gráfico.</p>
      )}

      {yahoo && data.symbol && <ChartPanel symbol={data.symbol} variant="embedded-toggles" />}

      {!yahoo && (
        <section className="pf-class" aria-labelledby="pf-class-title">
          <h3 id="pf-class-title">Clasificación</h3>
          <ClassificationEditor classKey={`position:${id}`} onSaved={onChanged} />
        </section>
      )}

      <h3>Movimientos</h3>
      {data.movements.length === 0 ? (
        <p className="pf-empty">Sin movimientos.</p>
      ) : (
        <ul className="pf-list">
          {data.movements.map((m) => (
            <li key={m.id}>
              {editing?.kind === 'movement' && editing.id === m.id ? (
                <EditForm label="Editar movimiento" fields={movementFields(m)} onSave={saveMovement(m)} onCancel={() => setEditing(null)} />
              ) : (
                <>
                  <span>{fmtDay(m.date)}</span>
                  <span>
                    {m.type === 'BUY' ? (yahoo ? 'Compra' : 'Aportación') : yahoo ? 'Venta' : 'Reembolso'} {fmtEur(m.amount_eur)}
                    {yahoo && m.units != null && m.price != null && ` (${fmtUnits(m.units)} × ${fmtPrice(m.price, data.currency)})`}
                    {yahoo && m.amount_real === false && <> <span className="pf-sub">(calculado)</span></>}
                  </span>
                  <button className="pf-btn" aria-label={`Editar movimiento del ${numericDay(m.date)}`} onClick={() => setEditing({ kind: 'movement', id: m.id })}>Editar</button>
                  <button className="pf-btn" aria-label={`Borrar movimiento del ${numericDay(m.date)}`} onClick={() => confirmDelete('¿Borrar este movimiento?', () => deleteMovement(m.id))}>Borrar</button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {data.dividends && data.dividends.length > 0 && (
        <>
          <h3>Dividendos</h3>
          <DatedAmountList
            kind="dividend" noun="dividendo" amountKey="amount_eur" amountLabel="Importe cobrado (€)"
            items={data.dividends.map((dv) => ({ id: dv.id, date: dv.date, amount: dv.amount_eur }))}
            editing={editing} setEditing={setEditing}
            onSave={(item) => saveDividend(data.dividends!.find((dv) => dv.id === item.id)!)}
            onDelete={(itemId) => confirmDelete('¿Borrar este dividendo?', () => deleteDividend(itemId))}
          />
        </>
      )}

      {!yahoo && (
        <>
          <h3>Valores apuntados</h3>
          {data.valuations.length === 0 ? (
            <p className="pf-empty">Sin valores apuntados.</p>
          ) : (
            <DatedAmountList
              kind="valuation" noun="valor" amountKey="value_eur" amountLabel="Valor (€)"
              items={data.valuations.map((v) => ({ id: v.id, date: v.date, amount: v.value_eur }))}
              editing={editing} setEditing={setEditing}
              onSave={(item) => saveValuation(data.valuations.find((v) => v.id === item.id)!)}
              onDelete={(itemId) => confirmDelete('¿Borrar este valor?', () => deleteValuation(itemId))}
            />
          )}
        </>
      )}
    </section>
  )
}
