import { findOption, type GroupOption } from './compareGroups'
import { GroupBlocks, GroupRowBody } from './CompareGroupRows'
import { useDropdown } from './useDropdown'

export interface ComparePeersProps {
  sectors: GroupOption[]
  industries: GroupOption[]
  value: string | null // el grupo cuyas empresas están abiertas
  colorOf: (id: string) => string
  universeLabel: string
  onPick: (option: GroupOption) => void
}

// Selector bajo la gráfica: elegir un sector o industria abre sus empresas, sin añadirlo a la comparación
export default function ComparePeers({ sectors, industries, value, colorOf, universeLabel, onPick }: ComparePeersProps) {
  const empty = sectors.length === 0 && industries.length === 0
  const { open, setOpen, root, button, panelId, onKeyDown } = useDropdown(empty)

  if (empty) return null

  const chosen = value ? findOption({ sectors, industries }, value) : undefined

  return (
    <div className="cmp-groups cmp-peers" ref={root} onKeyDown={onKeyDown}>
      <button ref={button} type="button" className="cmp-groups-btn" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}>
        Ver empresas de…
        {chosen && <span className="cmp-peers-chosen">{chosen.name}</span>}
      </button>
      {open && (
        <div className="cmp-groups-panel" id={panelId}>
          <GroupBlocks
            sectors={sectors}
            industries={industries}
            renderRow={(o) => (
              <button
                type="button"
                className="cmp-peers-row"
                disabled={!o.available}
                aria-current={o.id === value ? 'true' : undefined}
                onClick={() => {
                  setOpen(false)
                  onPick(o)
                }}
              >
                <GroupRowBody option={o} colorOf={colorOf} universeLabel={universeLabel} />
              </button>
            )}
          />
        </div>
      )}
    </div>
  )
}
