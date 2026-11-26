import type { GroupOption } from './compareGroups'
import { GroupBlocks, GroupRowBody } from './CompareGroupRows'
import { useDropdown } from './useDropdown'

export interface CompareGroupPickerProps {
  sectors: GroupOption[]
  industries: GroupOption[]
  selected: string[]
  full: boolean
  colorOf: (id: string) => string
  universeLabel: string
  onToggle: (option: GroupOption, checked: boolean) => void
}

const EMPTY_HINT = 'Añade una acción para ver sus sectores e industrias'

// Desplegable de casillas: los sectores e industrias de las acciones que ya se comparan
export default function CompareGroupPicker({
  sectors, industries, selected, full, colorOf, universeLabel, onToggle,
}: CompareGroupPickerProps) {
  const empty = sectors.length === 0 && industries.length === 0
  const { open, setOpen, root, button, panelId, onKeyDown } = useDropdown(empty)

  const hintId = `${panelId}-hint`

  return (
    <div className="cmp-groups" ref={root} onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        className="cmp-groups-btn"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={empty}
        aria-describedby={empty ? hintId : undefined}
        title={empty ? EMPTY_HINT : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        Sectores e industrias
      </button>
      {empty && <span className="visually-hidden" id={hintId}>{EMPTY_HINT}</span>}
      {open && !empty && (
        <div className="cmp-groups-panel" id={panelId}>
          {full && <p className="sub cmp-groups-full">Comparación llena: quita uno para añadir otro.</p>}
          <GroupBlocks
            sectors={sectors}
            industries={industries}
            renderRow={(o) => {
              const checked = selected.includes(o.id)
              const disabled = !o.available || (full && !checked)
              return (
                <label className={disabled ? 'cmp-groups-row cmp-groups-row-off' : 'cmp-groups-row'}>
                  <input type="checkbox" aria-label={o.name} checked={checked} disabled={disabled} onChange={(e) => onToggle(o, e.target.checked)} />
                  <GroupRowBody option={o} colorOf={colorOf} universeLabel={universeLabel} />
                </label>
              )
            }}
          />
        </div>
      )}
    </div>
  )
}
