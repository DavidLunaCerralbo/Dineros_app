import { useRef, useState } from 'react'
import { createDividend, createMovement, createPosition, createValuation, type PositionRow } from './api'
import { SymbolSearch, type PickHow } from './SymbolSearch'
import type { SymbolHit } from './symbolsApi'

interface FormProps {
  onDone: () => void | Promise<void>
  onCancel: () => void
}

// El día local (toISOString da el de UTC y a primera hora puede ser el anterior)
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Envuelve el envío: enseña el mensaje del servidor junto al formulario y recarga al guardar
function useSubmit(save: (arg?: string) => Promise<unknown>, onDone: FormProps['onDone']) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    return run()
  }
  /** Guarda (con arg si lo hay); ignora la llamada si ya hay un guardado en curso. */
  async function run(arg?: string) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    try {
      await save(arg)
      await onDone()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { error, busy, submit, run }
}

function Actions({ busy, onCancel, error }: { busy: boolean; onCancel: () => void; error: string | null }) {
  return (
    <>
      <button type="submit" className="pf-btn pf-primary" disabled={busy}>
        {busy ? 'Guardando…' : 'Guardar'}
      </button>
      <button type="button" className="pf-btn" onClick={onCancel}>
        Cancelar
      </button>
      {error && (
        <p className="pf-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

export function PositionForm({ onDone, onCancel }: FormProps) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'EQUITY' | 'FUND'>('FUND')
  const [source, setSource] = useState<'YAHOO' | 'MANUAL'>('MANUAL')
  const [symbol, setSymbol] = useState('')
  const { error, busy, submit, run } = useSubmit(async (picked) => {
    const sym = (picked ?? symbol).trim()
    if (source === 'YAHOO' && !sym) throw new Error('Escribe el símbolo de Yahoo.')
    return createPosition({ name: name.trim(), kind, source, ...(source === 'YAHOO' ? { symbol: sym } : {}) })
  }, onDone)

  function pickSymbol(picked: string, how: PickHow, hit?: SymbolHit) {
    setSymbol(picked)
    if (how === 'option' && hit && !name.trim()) setName(hit.name)
    // Enter envía con el símbolo elegido directamente (el estado aún no lo tiene)
    if (how === 'enter') void run(picked)
  }

  return (
    <form className="pf-form" aria-label="Añadir posición" onSubmit={submit}>
      <label>
        {source === 'YAHOO' ? 'Nombre (opcional)' : 'Nombre'}
        <input value={name} onChange={(e) => setName(e.target.value)} required={source !== 'YAHOO'} />
      </label>
      <label>
        Tipo
        <select value={kind} onChange={(e) => setKind(e.target.value as 'EQUITY' | 'FUND')}>
          <option value="FUND">Fondo</option>
          <option value="EQUITY">Acción</option>
        </select>
      </label>
      <label>
        Fuente del valor
        <select value={source} onChange={(e) => setSource(e.target.value as 'YAHOO' | 'MANUAL')}>
          <option value="MANUAL">A mano</option>
          <option value="YAHOO">Yahoo</option>
        </select>
      </label>
      {source === 'YAHOO' && (
        <SymbolSearch
          id="position-symbol"
          label="Símbolo de Yahoo"
          placeholder="p. ej. BBVA.MC"
          value={symbol}
          onChange={setSymbol}
          onPick={pickSymbol}
        />
      )}
      <Actions busy={busy} onCancel={onCancel} error={error} />
    </form>
  )
}

export function MovementForm({ positions, onDone, onCancel }: FormProps & { positions: PositionRow[] }) {
  const [positionId, setPositionId] = useState(positions[0]?.id ?? 0)
  const [date, setDate] = useState(today)
  const [type, setType] = useState<'BUY' | 'SELL'>('BUY')
  const [amount, setAmount] = useState('')
  const [units, setUnits] = useState('')
  const [price, setPrice] = useState('')
  const [real, setReal] = useState('')
  const chosen = positions.find((p) => p.id === positionId)
  const manual = chosen?.source !== 'YAHOO'
  const { error, busy, submit } = useSubmit(
    () =>
      createMovement(
        positionId,
        manual
          ? { date, type, amount_eur: Number(amount) }
          : { date, type, units: Number(units), price: Number(price), ...(real !== '' && { amount_eur: Number(real) }) },
      ),
    onDone,
  )
  return (
    <form className="pf-form" aria-label="Apuntar movimiento" onSubmit={submit}>
      <label>
        Posición
        <select value={positionId} onChange={(e) => setPositionId(Number(e.target.value))}>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Fecha
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label>
        Tipo
        <select value={type} onChange={(e) => setType(e.target.value as 'BUY' | 'SELL')}>
          <option value="BUY">{manual ? 'Aportación' : 'Compra'}</option>
          <option value="SELL">{manual ? 'Reembolso' : 'Venta'}</option>
        </select>
      </label>
      {manual ? (
        <label>
          Importe (€)
          <input type="number" step="any" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </label>
      ) : (
        <>
          <label>
            Participaciones
            <input type="number" step="any" min="0" value={units} onChange={(e) => setUnits(e.target.value)} required />
          </label>
          <label>
            {`Precio (${chosen?.currency || 'EUR'})`}
            <input type="number" step="any" min="0" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </label>
          <label>
            Importe real (€)
            <input
              type="number" step="any" min="0" value={real} onChange={(e) => setReal(e.target.value)}
              aria-describedby="movement-real-help"
            />
          </label>
          <span className="pf-sub" id="movement-real-help">
            Lo que te cargó o abonó el bróker, con comisiones. Vacío: se calcula con el cambio de Yahoo.
          </span>
        </>
      )}
      <Actions busy={busy} onCancel={onCancel} error={error} />
    </form>
  )
}

// Formulario de fecha e importe en euros sobre una posición (dividendo, valor apuntado)
function PositionAmountForm({
  positions, label, amountLabel, min, save, onDone, onCancel,
}: FormProps & {
  positions: PositionRow[]
  label: string
  amountLabel: string
  min: string
  save: (positionId: number, date: string, amount: number) => Promise<unknown>
}) {
  const [positionId, setPositionId] = useState(positions[0]?.id ?? 0)
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState('')
  const { error, busy, submit } = useSubmit(() => save(positionId, date, Number(amount)), onDone)
  return (
    <form className="pf-form" aria-label={label} onSubmit={submit}>
      <label>
        Posición
        <select value={positionId} onChange={(e) => setPositionId(Number(e.target.value))}>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Fecha
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label>
        {amountLabel}
        <input type="number" step="any" min={min} value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      <Actions busy={busy} onCancel={onCancel} error={error} />
    </form>
  )
}

export function DividendForm({ positions, onDone, onCancel }: FormProps & { positions: PositionRow[] }) {
  return (
    <PositionAmountForm
      positions={positions} label="Apuntar dividendo" amountLabel="Importe cobrado (€)" min="0.01"
      save={(id, date, amount) => createDividend(id, { date, amount_eur: amount })}
      onDone={onDone} onCancel={onCancel}
    />
  )
}

export function ValuationForm({ positions, onDone, onCancel }: FormProps & { positions: PositionRow[] }) {
  return (
    <PositionAmountForm
      positions={positions.filter((p) => p.source === 'MANUAL')} label="Apuntar valor" amountLabel="Valor (€)" min="0"
      save={(id, date, amount) => createValuation(id, { date, value_eur: amount })}
      onDone={onDone} onCancel={onCancel}
    />
  )
}
