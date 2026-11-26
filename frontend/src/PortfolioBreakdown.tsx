import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { fetchBreakdown, type Breakdown, type BreakdownNode, type BreakdownPosition } from './breakdownApi'
import { EMDASH, fmtEur, fmtEurSigned, fmtPctD, fmtPctPlainD, tone } from './format'

const shareFmt = new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 0 })

const PENDING_RETRY_MS = 4000

const indent = (depth: number) => ({ '--lvl': depth }) as CSSProperties

function Weight({ weight }: { weight: number }) {
  const w = Math.max(0, Math.min(1, weight))
  return (
    <span className="bd-weight">
      <span className="bd-bar" aria-hidden="true">
        <span style={{ width: `${w * 100}%` }} />
      </span>
      <span className="bd-pct">{fmtPctPlainD(weight)}</span>
    </span>
  )
}

function NodeRow({
  node, depth, open, toggle, onOpenPosition,
}: {
  node: BreakdownNode
  depth: number
  open: Set<string>
  toggle: (id: string) => void
  onOpenPosition: (id: number) => void
}) {
  const expandable = node.children.length > 0 || node.positions.length > 0
  const isOpen = expandable && open.has(node.id)
  // Sin ganancia calculable no hay ni euros ni porcentaje que enseñar
  const noGain = node.gain_pct == null
  return (
    <>
      <tr className={`bd-row bd-${node.level}`}>
        <th scope="row" className="name" style={indent(depth)}>
          <button
            type="button"
            className="bd-toggle"
            aria-expanded={expandable ? isOpen : undefined}
            disabled={!expandable}
            onClick={() => toggle(node.id)}
          >
            <span className="bd-chevron" aria-hidden="true" />
            {node.name}
          </button>
        </th>
        <td className="num">{fmtEur(node.value)}</td>
        <td className="num"><Weight weight={node.weight} /></td>
        <td className="num">{fmtEur(node.contributed)}</td>
        <td className={`num bd-gain ${noGain ? '' : tone(node.gain)}`}>
          {noGain ? EMDASH : (
            <>
              {fmtEurSigned(node.gain)}
              <span className="bd-sub">{fmtPctD(node.gain_pct)}</span>
            </>
          )}
        </td>
      </tr>
      {isOpen && node.children.map((c) => (
        <NodeRow key={c.id} node={c} depth={depth + 1} open={open} toggle={toggle} onOpenPosition={onOpenPosition} />
      ))}
      {isOpen && node.positions.map((p) => (
        <PositionRow key={`${node.id}|${p.id}`} position={p} depth={depth + 1} onOpenPosition={onOpenPosition} />
      ))}
    </>
  )
}

function PositionRow({ position, depth, onOpenPosition }: { position: BreakdownPosition; depth: number; onOpenPosition: (id: number) => void }) {
  return (
    <tr className="bd-row bd-position">
      <th scope="row" className="name" style={indent(depth)}>
        <button type="button" className="bd-toggle bd-open" title="Ver la posición" onClick={() => onOpenPosition(position.id)}>
          {position.name}
        </button>
      </th>
      <td className="num">{fmtEur(position.value)}</td>
      <td className="num"><span className="bd-pct bd-share">{shareFmt.format(position.share)}</span></td>
      <td />
      <td />
    </tr>
  )
}

async function requestBreakdown(): Promise<Breakdown> {
  const d = await fetchBreakdown()
  if (!d || !Array.isArray(d.nodes)) throw new Error('Respuesta inesperada del servidor.')
  return d
}

export default function PortfolioBreakdown({ reloadKey, onOpenPosition }: { reloadKey: number; onOpenPosition: (id: number) => void }) {
  const [data, setData] = useState<Breakdown | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())

  const show = useCallback((d: Breakdown) => {
    setData(d)
    setError(null)
  }, [])

  const load = useCallback(async () => {
    try {
      show(await requestBreakdown())
    } catch (e) {
      setError((e as Error).message)
    }
  }, [show])

  // Se vuelve a pedir al montar y cuando la cartera cambia (reloadKey)
  useEffect(() => {
    requestBreakdown().then(show).catch((e) => setError((e as Error).message))
  }, [reloadKey, show])

  // Mientras Yahoo lee la clasificación, se vuelve a pedir cada pocos segundos (y se para al montarse otra cosa)
  useEffect(() => {
    if (!data?.pending) return
    const timer = setTimeout(load, PENDING_RETRY_MS)
    return () => clearTimeout(timer)
  }, [data, load])

  function toggle(id: string) {
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  return (
    <section className="panel bd" aria-labelledby="bd-title">
      <h3 id="bd-title" className="bd-title">Reparto</h3>
      {error && (
        <p className="banner" role="alert">
          No se ha podido cargar el reparto: {error}{' '}
          <button className="link" onClick={load}>vuelve a intentarlo</button>.
        </p>
      )}
      {!data && !error && <p className="pf-empty">Calculando el reparto…</p>}
      {data?.pending && <p className="bd-pending" role="status">Leyendo sectores de Yahoo…</p>}
      {data && (
        <div className="table-wrap">
          <table className="dense bd-table">
            <thead>
              <tr>
                <th scope="col">Clase</th>
                <th scope="col">Valor</th>
                <th scope="col">Peso</th>
                <th scope="col">Aportado</th>
                <th scope="col">Ganancia</th>
              </tr>
            </thead>
            <tbody>
              {data.nodes.map((n) => (
                <NodeRow key={n.id} node={n} depth={0} open={open} toggle={toggle} onOpenPosition={onOpenPosition} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
