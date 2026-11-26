import { useId, type ReactNode } from 'react'
import type { Analysis, AnalysisPriceZone, AnalysisSummary, AnalysisZone } from './analysisApi'
import { ARTICLE, UNIVERSE_NAME, familyOf, labeled, universeFor, useEvidence, type EvidenceCondition } from './evidenceApi'
import { EMDASH, dayUtc, dayUtcFmt, fmtAmount, fmtInt, fmtMoney, fmtPctD, fmtPctPlainD, fmtPts, extremeNote, lowerFirst, shortMonthYear, zoneNotes } from './format'
import { numberLevels } from './levels'
import './styles/analysis.css'

interface Props {
  data: Analysis
  highlight?: string | null
  onHover?: (id: string | null) => void
}

export const DISCLAIMER =
  'Describe la gráfica, no predice el precio. El momentum y el máximo anual funcionan en carteras amplias, no como aviso para una acción concreta.'

const ratio = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const times = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const atrFmt = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const dayMonth = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`)

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="an-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="an-section">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

const pctWhole = (v: number) => `${Math.round(v * 100)} %`

const dayMonthDot = (iso: string, asOf: string) => {
  const d = `${dayMonth.format(utc(iso)).replace(/\.?$/, '.')}`
  return iso.slice(0, 4) === asOf.slice(0, 4) ? d : `${d} ${iso.slice(0, 4)}`
}

function patternPhrase(p: Analysis['patterns'][number], currency: string, asOf: string) {
  const money = (v: number) => fmtMoney(v, currency)
  const both = p.type === 'rectangle' || p.type === 'triangle_sym'
  // Con memoria: el día del suceso y el nivel que cruzó
  if (p.status_date && p.status !== 'sin confirmar') {
    const when = dayMonthDot(p.status_date, asOf)
    const side = p.broke === 'down' ? 'bajo' : 'sobre'
    if (p.status === 'anulado' && p.invalidate != null) return `${p.label} anulado el ${when}: cerró ${side} ${money(p.invalidate)}`
    if (p.status === 'confirmado') {
      const level = both ? (p.broke === 'down' ? p.invalidate : p.confirm) : p.confirm
      if (level != null) return `${p.label} confirmado el ${when}: ${both ? 'rompió' : 'cerró'} ${side} ${money(level)}`
    }
  }
  // Rectángulo y triángulo simétrico confirman al romper por cualquiera de los dos bordes
  if ((p.type === 'rectangle' || p.type === 'triangle_sym') && p.confirm != null && p.invalidate != null) {
    return p.status === 'confirmado'
      ? `${p.label} confirmado: rompió sobre ${money(p.confirm)} o bajo ${money(p.invalidate)}`
      : `${p.label} sin confirmar: rompe sobre ${money(p.confirm)} o bajo ${money(p.invalidate)}`
  }
  if (p.status === 'anulado') return `${p.label} anulado${p.invalidate != null ? `: rompió ${money(p.invalidate)}` : ''}`
  const head = p.status === 'confirmado' ? `${p.label} confirmado` : `${p.label} sin confirmar`
  const parts: string[] = []
  if (p.confirm != null) parts.push(p.status === 'confirmado' ? `confirmó en ${money(p.confirm)}` : `confirma en ${money(p.confirm)}`)
  if (p.invalidate != null) {
    const below = p.confirm == null || p.invalidate < p.confirm
    parts.push(`se anula ${below ? 'bajo' : 'sobre'} ${money(p.invalidate)}`)
  }
  return parts.length ? `${head}: ${parts.join(', ')}` : head
}

// «10,67–10,82 EUR»: la moneda va solo tras el segundo extremo
function rangeText(low: number, high: number, currency: string) {
  return low === high ? fmtMoney(low, currency) : `${fmtAmount(low)}–${fmtMoney(high, currency)}`
}

function zonePhrase(z: Analysis['zones'][number], currency: string) {
  const role = z.role === 'support' ? 'Soporte' : 'Resistencia'
  const range = rangeText(z.low, z.high, currency)
  const touches = `${z.touches} ${z.touches === 1 ? 'toque' : 'toques'}`
  const last = z.last_touch ? `, último en ${shortMonthYear(z.last_touch)}` : ''
  const dist = z.distance_atr == null ? '' : `, a ${atrFmt.format(z.distance_atr)} ATR del precio`
  return `${role} en ${range} (${touches}${last})${dist}${zoneNotes(z)}`
}

function priceZonePhrase(z: AnalysisPriceZone, price: number | null, currency: string) {
  const range = rangeText(z.low, z.high, currency)
  const extreme = z.extreme === 'ath' ? 'máximo histórico' : z.extreme === 'max' ? 'máximo de 10 años' : z.extreme === 'min' ? 'mínimo de 10 años' : null
  // Sin toques y en un extremo, la zona es el propio extremo
  if (z.touches === 0 && extreme) return `El precio está en su ${extreme} (${range})`
  const inside = price != null && price >= z.low && price <= z.high
  const touched = z.touches >= 1 ? ` tocada ${z.touches} ${z.touches === 1 ? 'vez' : 'veces'}` : ''
  return `El precio está ${inside ? 'dentro de' : 'junto a'} una zona${touched} (${range})${extremeNote(z.extreme)}`
}

function athText(s: AnalysisSummary, currency: string): ReactNode {
  if (s.ath == null) return EMDASH
  const when = s.ath_date ? ` (${shortMonthYear(s.ath_date)})` : ''
  return (
    <>
      {`${fmtMoney(s.ath, currency)}${when}`}
      {s.history_from && (
        <>
          {' '}
          <span className="an-since">{`datos desde ${s.history_from.slice(0, 4)}`}</span>
        </>
      )}
    </>
  )
}

function volatilityText(s: AnalysisSummary) {
  if (s.volatility == null) return EMDASH
  const base = `${fmtPctPlainD(s.volatility)} anual`
  return s.volatility_level ? `${base}, ${s.volatility_level} para lo habitual en ella` : base
}

function Column({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="an-col" aria-labelledby={id}>
      <h4 id={id}>{title}</h4>
      {children}
    </section>
  )
}

export default function AnalysisPanel({ data, highlight, onHover }: Props) {
  const s = data.summary
  const cur = data.currency
  const { labels: levels, ordered } = numberLevels(data.zones, s.price ?? NaN)

  const ma200Text =
    s.dist_ma200 == null
      ? EMDASH
      : `${fmtPctPlainD(Math.abs(s.dist_ma200))} ${s.dist_ma200 >= 0 ? 'sobre' : 'bajo'} la MM200${s.ma200 != null ? ` (${fmtMoney(s.ma200, cur)})` : ''}`

  const maxDd = s.max_drawdown == null ? EMDASH : `${fmtPctD(s.max_drawdown)}${s.max_drawdown_date ? `, ${dayUtcFmt.format(utc(s.max_drawdown_date))}` : ''}`

  // `prefix` es la clase base del elemento: `an-item` en las listas, `an-pricezone` en el párrafo de la zona de precio
  const hoverProps = (id: string, prefix = 'an-item') => ({
    className: highlight === id ? `${prefix} is-highlight` : prefix,
    onMouseEnter: () => onHover?.(id),
    onMouseLeave: () => onHover?.(null),
  })

  const levelList = (role: AnalysisZone['role'], none: string) => {
    const zones = ordered[role]
    if (zones.length === 0) return <p className="an-empty">{none}</p>
    return (
      <ul className="an-list">
        {zones.map((z) => {
          const n = levels.get(z.id)!
          const notes = zoneNotes(z).replace(/^, /, '')
          return (
            <li key={z.id} title={zonePhrase(z, cur)} {...hoverProps(z.id)}>
              <span className={`an-badge ${role}`}>{n}</span>
              <span className="an-range num">{rangeText(z.low, z.high, cur)}</span>
              <span className="an-touches">· {z.touches} {z.touches === 1 ? 'toque' : 'toques'}</span>
              {notes && <span className="an-note an-level-note">{notes}</span>}
            </li>
          )
        })}
      </ul>
    )
  }

  // Rótulo «sin evidencia»: del último resultado de validate_patterns, en el universo del índice de referencia
  const evidence = useEvidence()
  const uKey = universeFor(data.benchmark.symbol)
  const universe = evidence?.universes?.[uKey]
  const uName = UNIVERSE_NAME[uKey]
  const measured = universe ? <span className="an-note">{`Medido con datos hasta el ${dayUtc(universe.data_until)}`}</span> : null
  const evidenceOf = (key: string) => {
    const c = universe?.conditions[key]
    return c && labeled(c) ? c : undefined
  }
  const verdictText = (c: EvidenceCondition, subject: string) => {
    const figures = `${fmtInt(c.fit.n)} casos, ${fmtPts(c.fit.edge)} a ${c.fit.days} sesiones`
    if (c.evidence !== 'unconfirmed') return `${subject} no se distingue del azar (${figures}).`
    const years = universe?.holdout_years
    const span = years === 1 ? 'el último año' : `los últimos ${years} años`
    const held =
      c.reserved.holds === 'no'
        ? `no se mantuvo en ${span} (${fmtInt(c.reserved.n)} casos, ${fmtPts(c.reserved.edge)})`
        : `en ${span} hay pocos casos para comprobar si se mantiene`
    return `${subject} se distinguió del azar en el montaje (${figures}), pero ${held}.`
  }
  const zoneLine = (key: string, subject: string) => {
    const c = evidenceOf(key)
    return c ? (
      <p className="an-note an-note-block">
        {`Sin evidencia en el ${uName}: ${verdictText(c, subject)} `}
        {measured}
      </p>
    ) : null
  }
  const patternEvidence = (p: Analysis['patterns'][number]) => evidenceOf(`pattern:${familyOf(p.type)}`)
  const firstLabeledPattern = data.patterns.find((p) => patternEvidence(p) !== undefined)
  const firstLabeled = firstLabeledPattern && patternEvidence(firstLabeledPattern)
  const any = universe?.detection.any

  const patternItems = [
    ...data.patterns.map((p, i) => ({ id: p.id, text: `${i + 1} · ${patternPhrase(p, cur, data.as_of)}`, flagged: patternEvidence(p) !== undefined })),
    ...data.gaps.map((g) => ({
      id: g.id,
      text: `Hueco ${g.direction === 'up' ? 'al alza' : 'a la baja'} sin cerrar del ${dayMonthDot(g.date, data.as_of)}`,
      flagged: false,
    })),
  ]

  return (
    <aside className="analysis-panel" aria-label="Resumen del análisis">
      <h3>Resumen</h3>

      {data.price_zone && (
        <p {...hoverProps(data.price_zone.id, 'an-pricezone')}>
          {priceZonePhrase(data.price_zone, s.price, cur)}
        </p>
      )}

      <div className="an-columns">
        <Column title="Patrones">
          {data.patterns.length === 0 && <p className="an-empty">Sin patrones claros en los últimos meses</p>}
          {patternItems.length > 0 && (
            <ul className="an-list">
              {patternItems.map((p) => (
                <li key={p.id} {...hoverProps(p.id)}>
                  {p.text}
                  {p.flagged && (
                    <>
                      {' '}
                      <span className="an-note">· sin evidencia</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {firstLabeled && firstLabeledPattern && (
            <p className="an-note an-note-block">
              {`Sin evidencia en el ${uName}: tras confirmarse, ${verdictText(firstLabeled, `${ARTICLE[familyOf(firstLabeledPattern.type)] ?? 'el'} ${lowerFirst(firstLabeled.label)}`)}`}
              {any && ` El detector encuentra alguna figura en el ${pctWhole(any.real)} de los momentos, también en series barajadas (${pctWhole(any.shuffled)}).`}{' '}
              {measured}
            </p>
          )}
        </Column>
        <Column title="Soportes">
          {levelList('support', 'Sin soportes cercanos')}
          {zoneLine('zone:touch_support', 'tocar un soporte')}
        </Column>
        <Column title="Resistencias">
          {levelList('resistance', 'Sin resistencias cercanas')}
          {zoneLine('zone:break_resistance', 'romper una resistencia')}
        </Column>
      </div>

      <div className="an-figures">
        <Section title="Tendencia">
          <dl>
            <Row label="Momentum 12-1">{fmtPctD(s.momentum_12_1)}</Row>
            <Row label="Precio frente a su media">{ma200Text}</Row>
          </dl>
        </Section>

        <Section title="Posición">
          <dl>
            <Row label="Frente al máximo de 52 semanas">
              {s.dist_high_52w == null ? EMDASH : `${fmtPctD(s.dist_high_52w)}${s.high_52w != null ? ` (${fmtMoney(s.high_52w, cur)})` : ''}`}
            </Row>
            <Row label="Último mes">
              {fmtPctD(s.last_month)}
              <span className="an-note">tiende a revertir</span>
            </Row>
          </dl>
        </Section>

        <Section title="Riesgo">
          <dl>
            <Row label="Volatilidad">{volatilityText(s)}</Row>
            <Row label="ATR">{s.atr_pct == null ? EMDASH : `${fmtPctPlainD(s.atr_pct)} del precio`}</Row>
            <Row label="Máximo histórico">{athText(s, cur)}</Row>
            <Row label="Caída desde el máximo de 10 años">{fmtPctD(s.drawdown)}</Row>
            <Row label="Caída máxima (10 años)">{maxDd}</Row>
            <Row label="Sesiones bajo el máximo de 10 años">{s.days_below_high == null ? EMDASH : `${s.days_below_high} sesiones`}</Row>
          </dl>
        </Section>

        <Section title="Mercado">
          <dl>
            <Row label="Beta">{s.beta == null ? EMDASH : ratio.format(s.beta)}</Row>
            <Row label="Fuerza relativa a 12 meses">
              {s.rel_strength_12m == null ? EMDASH : `${fmtPctD(s.rel_strength_12m)} frente al ${data.benchmark.name}`}
            </Row>
          </dl>
          <p className="an-note an-note-block">El índice no incluye dividendos y el valor sí: la comparación favorece un poco al valor.</p>
        </Section>

        <Section title="Volumen">
          <dl>
            <Row label="Última sesión">{s.rel_volume == null ? EMDASH : `×${times.format(s.rel_volume)} su media de 50 sesiones`}</Row>
          </dl>
        </Section>
      </div>

      <p className="an-asof">Datos al cierre del {dayUtcFmt.format(utc(data.as_of))}</p>
      <p className="an-disclaimer">{DISCLAIMER}</p>
    </aside>
  )
}
