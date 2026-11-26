import { useState } from 'react'
import type { GroupResult } from './backtestApi'
import { fmtMargin, kindOf } from './BacktestResult.helpers'
import { EMDASH, fmtPctD, fmtPts } from './format'
import { stagger } from './motion'

const TOP = 10

interface Props {
  bySector?: GroupResult[]
  byIndustry?: GroupResult[]
  days: number // el plazo de las píldoras del resultado
  index?: number // orden de entrada en el resultado
}

type By = 'sector' | 'industry'

// Cuánto se reparte el resultado entre sectores o industrias, en el plazo elegido; los datos vienen ordenados del servidor
export default function BacktestGroups({ bySector = [], byIndustry = [], days, index = 7 }: Props) {
  const [by, setBy] = useState<By>('sector')
  const [all, setAll] = useState(false)
  if (bySector.length === 0 && byIndustry.length === 0) return null
  const list = by === 'sector' ? bySector : byIndustry
  const rows = all ? list : list.slice(0, TOP)
  const label = by === 'sector' ? 'sector' : 'industria'
  return (
    <section className="panel bt-panel enter-item" style={stagger(index)} aria-label="Grupos">
      <div className="panel-head">
        <h3>Desglose por {label}</h3>
        <div className="bte-pills" role="group" aria-label="Agrupar por">
          <button type="button" className="bte-pill" aria-pressed={by === 'sector'} onClick={() => { setBy('sector'); setAll(false) }}>Por sector</button>
          <button type="button" className="bte-pill" aria-pressed={by === 'industry'} onClick={() => { setBy('industry'); setAll(false) }}>Por industria</button>
        </div>
      </div>
      <p className="sub bt-sub">Para ver si el resultado depende de un {label}. Los grupos con pocos casos van al final, sin esconderse.</p>
      <div className="table-wrap">
        <table aria-label={`Desglose por ${label}`}>
          <thead>
            <tr>
              <th scope="col">{by === 'sector' ? 'Sector' : 'Industria'}</th>
              <th scope="col">Acciones</th>
              <th scope="col">Casos</th>
              <th scope="col">Media a {days} ses.</th>
              <th scope="col">Azar del grupo</th>
              <th scope="col">Ventaja</th>
              <th scope="col">¿Se distingue?</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => {
              const h = g.horizons.find((x) => x.days === days)
              return (
                <tr key={g.key ?? 'sin-clasificar'}>
                  <th scope="row" className="name">{g.name}</th>
                  <td className="num">{g.symbols}</td>
                  <td className="num">{h?.n ?? EMDASH}</td>
                  <td className="num">{fmtPctD(h?.mean)}</td>
                  <td className="num">{fmtPctD(h?.random_mean)}</td>
                  <td className={`num bt-fig ${h ? kindOf(h) : 'muted'}`}>
                    {fmtPts(h?.edge)}
                    {h && h.edge != null && <span className="bt-margin">{fmtMargin(h.edge_low, h.edge_high)}</span>}
                  </td>
                  {!h || h.n === 0 ? <td>{EMDASH}</td> : h.verdict === 'few_periods' ? <td className="muted">Pocos periodos</td> : <td>{h.distinct ? 'Sí' : 'No'}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!all && list.length > TOP && (
        <button type="button" className="pf-btn bt-more" onClick={() => setAll(true)}>Ver todos ({list.length})</button>
      )}
    </section>
  )
}
