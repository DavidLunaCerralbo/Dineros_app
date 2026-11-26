import { useEffect, useState, type Ref } from 'react'
import { fetchGroupMembers, isLoading, loadingText, POLL_MS, universesOf, type CompareRange, type CompareUniverse, type GroupMembers, type Loading } from './compareApi'
import { dayUtc, fmtPctD, tone } from './format'
import { staleNote } from './staleNote'

export interface CompareGroupProps {
  item: string // `sector:<clave>` o `industry:<clave>`
  name: string
  universe: CompareUniverse
  range: CompareRange
  inItems: string[] // elementos que ya están en la comparación
  full: boolean // ya hay 6
  onAdd: (symbol: string, name: string) => void
  onOpenCompany: (symbol: string, opener?: HTMLElement | null) => void
  onTest: (seed: { universes: string[]; sectors?: string[]; industries?: string[] }) => void
  onClose: () => void
  ref?: Ref<HTMLElement> // la sección, para que quien la abre la desplace a la vista
}

// Las empresas de un sector o industria con lo que ganó cada una en el periodo de la comparación
export default function CompareGroup({ item, name, universe, range, inItems, full, onAdd, onOpenCompany, onTest, onClose, ref }: CompareGroupProps) {
  const [data, setData] = useState<GroupMembers | null>(null)
  const [progress, setProgress] = useState<Loading['loading'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ascending, setAscending] = useState(false)

  // Otra petición (elemento, índice o periodo): se vuelve a empezar vacío; se guarda la anterior en estado y se compara al pintar
  const reqKey = `${item}\n${universe}\n${range}`
  const [prevReqKey, setPrevReqKey] = useState(reqKey)
  if (prevReqKey !== reqKey) {
    setPrevReqKey(reqKey)
    setData(null)
    setError(null)
    setProgress(null)
  }

  useEffect(() => {
    const ctrl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () =>
      fetchGroupMembers(item, universe, range, ctrl.signal)
        .then((r) => {
          if (ctrl.signal.aborted) return
          if (isLoading(r)) {
            setProgress(r.loading)
            timer = setTimeout(run, POLL_MS)
            return
          }
          setProgress(null)
          setData(r)
        })
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return
          setProgress(null)
          setError(e instanceof Error ? e.message : 'No se pudo cargar la lista.')
        })
    void run()
    return () => {
      ctrl.abort()
      clearTimeout(timer)
    }
  }, [item, universe, range])

  const key = item.slice(item.indexOf(':') + 1)
  const test = () =>
    onTest({ universes: universesOf(universe), ...(item.startsWith('sector:') ? { sectors: [key] } : { industries: [key] }) })

  // El servidor las manda de mayor a menor rentabilidad; las que no tienen dato van siempre al final
  const members = data
    ? ascending
      ? [...data.members].sort((a, b) => (a.total_return == null ? 1 : b.total_return == null ? -1 : a.total_return - b.total_return))
      : data.members
    : []

  const oldPrices = staleNote(data?.symbols_stale)

  return (
    <section ref={ref} className="panel cmp-group" aria-label={`Empresas de ${name}`}>
      <div className="panel-head">
        <div>
          <h3 tabIndex={-1}>{name}</h3>
          {data?.start && <p className="sub">Lo que ganó cada empresa desde el {dayUtc(data.start)}.</p>}
        </div>
        <div className="cmp-group-actions">
          <button type="button" className="pf-btn" onClick={test}>Probar</button>
          <button type="button" className="pf-btn" onClick={onClose}>Cerrar</button>
        </div>
      </div>
      {error && <p className="banner" role="alert">{error}</p>}
      {!error && !data && (
        <p className="sub">{progress ? loadingText(progress) : 'Cargando…'}</p>
      )}
      {data && (
        <div className="table-wrap">
          <table className="dense">
            <thead>
              <tr>
                <th scope="col" className="cmp-left">Empresa</th>
                <th scope="col" className="cmp-left">Símbolo</th>
                <th scope="col" aria-sort={ascending ? 'ascending' : 'descending'}>
                  <button type="button" className="cmp-sort" onClick={() => setAscending(!ascending)}>
                    Rentabilidad {ascending ? '↑' : '↓'}
                  </button>
                </th>
                <th scope="col"><span className="visually-hidden">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const id = `s:${m.symbol}`
                const added = inItems.includes(id)
                return (
                  <tr key={m.symbol}>
                    <th scope="row" className="cmp-left">
                      <button type="button" className="sym" title="Ver la ficha" onClick={(e) => onOpenCompany(m.symbol, e.currentTarget)}>{m.name}</button>
                    </th>
                    <td className="cmp-left cmp-muted">{m.symbol}</td>
                    <td className={`num ${tone(m.total_return)}`.trim()}>{fmtPctD(m.total_return)}</td>
                    <td className="cmp-add">
                      {added ? (
                        <span className="cmp-muted">En la comparación</span>
                      ) : (
                        <button type="button" className="pf-btn" aria-label={`Añadir ${m.name}`} disabled={full} onClick={() => onAdd(m.symbol, m.name)}>Añadir</button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {full && <p className="sub">Comparación llena: quita uno para añadir otro.</p>}
        </div>
      )}
      <div role="status">{oldPrices && <p className="chart-note">{oldPrices}</p>}</div>
    </section>
  )
}
