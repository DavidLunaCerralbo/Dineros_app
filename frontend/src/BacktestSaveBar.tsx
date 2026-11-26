import { useId, useState } from 'react'
import './styles/backtest-save.css'
import type { SavedFull } from './backtestApi'

export interface BacktestSaveBarProps {
  current: SavedFull | null
  freshRunId: number | null
  stale: boolean
  busy: boolean
  onCreate: (name: string, note: string) => void
  onUpdate: (body: { name?: string; note?: string; withRun: boolean }) => void
  onSaveAsNew: (name: string, note: string) => void
  onDelete: () => void
  // Texto escrito sin guardar: lo que trae al volver (si no, el de la prueba) y aviso de cada cambio
  draft?: { name: string; note: string } | null
  onDraft?: (draft: { name: string; note: string }) => void
}

const NOTE_MAX = 2000

function Bar({ current, freshRunId, stale, busy, onCreate, onUpdate, onSaveAsNew, onDelete, draft, onDraft }: BacktestSaveBarProps) {
  const [name, setName] = useState(draft?.name ?? current?.name ?? '')
  const [note, setNote] = useState(draft?.note ?? current?.note ?? '')
  const hintId = useId()

  const cleanName = name.trim()
  const cleanNote = note.trim()
  const hasRun = freshRunId != null
  // el resultado solo se guarda si es de esta visita y el montaje no ha cambiado
  const canSaveRun = hasRun && !stale
  const showHint = stale && (current == null || hasRun)

  return (
    <section className="bt-save" aria-label="Guardar la prueba">
      <label className="bt-save-field">
        <span>Nombre de la prueba</span>
        <input value={name} onChange={(e) => { setName(e.target.value); onDraft?.({ name: e.target.value, note }) }} disabled={busy} />
      </label>
      <label className="bt-save-field">
        <span>Tus conclusiones</span>
        <textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => { setNote(e.target.value); onDraft?.({ name, note: e.target.value }) }} disabled={busy} />
      </label>
      <div className="bt-save-actions">
        {current == null ? (
          <button
            type="button"
            className="pf-btn"
            disabled={busy || !canSaveRun || !cleanName}
            aria-describedby={showHint ? hintId : undefined}
            onClick={() => onCreate(cleanName, cleanNote)}
          >
            Guardar
          </button>
        ) : (
          <>
            <button
              type="button"
              className="pf-btn"
              disabled={busy || !cleanName}
              onClick={() => onUpdate({ name: cleanName, note: cleanNote, withRun: canSaveRun })}
            >
              Guardar cambios
            </button>
            {hasRun && (
              <button
                type="button"
                className="pf-btn"
                disabled={busy || !canSaveRun || !cleanName || cleanName === current.name}
                aria-describedby={showHint ? hintId : undefined}
                onClick={() => onSaveAsNew(cleanName, cleanNote)}
              >
                Guardar como nueva
              </button>
            )}
            <button type="button" className="pf-btn bt-save-delete" disabled={busy} onClick={onDelete}>Borrar</button>
          </>
        )}
        {showHint && <p id={hintId} className="sub bt-save-hint">Prueba de nuevo para guardar el resultado</p>}
      </div>
    </section>
  )
}

export default function BacktestSaveBar(props: BacktestSaveBarProps) {
  if (!props.current && props.freshRunId == null) return null
  // al abrir otra prueba los campos se rellenan con los suyos
  return <Bar key={props.current?.id ?? 'nueva'} {...props} />
}
