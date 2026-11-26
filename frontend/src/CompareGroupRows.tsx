import type { CSSProperties, ReactNode } from 'react'
import type { GroupOption } from './compareGroups'

interface BodyProps {
  option: GroupOption
  colorOf: (id: string) => string
  universeLabel: string
}

// Nombre, recuento y empresas de una opción (o «no hay en <universo>»)
export function GroupRowBody({ option, colorOf, universeLabel }: BodyProps) {
  return (
    <>
      <span className="cmp-groups-name">{option.name}</span>
      {option.count != null && <small className="cmp-groups-count">· {option.count}</small>}
      <span className="cmp-groups-companies">
        {option.available ? (
          option.companies.map((c) => (
            <span key={c.id} className="cmp-groups-company">
              <span className="cmp-swatch" aria-hidden="true" style={{ '--c': colorOf(c.id) } as CSSProperties} />
              {c.name}
            </span>
          ))
        ) : (
          <span>no hay en {universeLabel}</span>
        )}
      </span>
    </>
  )
}

interface BlocksProps {
  sectors: GroupOption[]
  industries: GroupOption[]
  renderRow: (option: GroupOption) => ReactNode // el control de la fila, con el cuerpo dentro
}

// Los bloques «Sectores» e «Industrias» del panel; el control de cada fila lo pone quien lo usa
export function GroupBlocks({ sectors, industries, renderRow }: BlocksProps) {
  const block = (title: string, options: GroupOption[]) =>
    options.length > 0 && (
      <section className="cmp-groups-block" aria-label={title}>
        <h3>{title}</h3>
        <ul>
          {options.map((o) => (
            <li key={o.id}>{renderRow(o)}</li>
          ))}
        </ul>
      </section>
    )
  return (
    <>
      {block('Sectores', sectors)}
      {block('Industrias', industries)}
    </>
  )
}
