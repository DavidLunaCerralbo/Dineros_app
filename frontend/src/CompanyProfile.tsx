import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { addSymbol } from './api'
import { fetchCompany, type Company } from './companyApi'
import ClassificationEditor from './ClassificationEditor'
import ChartPanel from './ChartPanel'
import { rangeFor } from './ChartPanel.helpers'
import { stagger } from './motion'
import { EMDASH, dayFmt, fmtAmount, fmtMoney, fmtNum, fmtPct, tone } from './format'
import { ZoneTag } from './ZoneMark'
import type { ZoneReason } from './ZoneMark.helpers'

interface Props {
  symbol: string
  onBack: () => void
  backLabel: string // nombre de la pestaña a la que se regresa: «Regresar a …»
  onFollowed?: () => void
  removed?: boolean // su borrado de la lista está pendiente: aún no se ha enviado, pero ya no cuenta como seguido
  reloadKey?: number // cambia cuando la lista del servidor ha cambiado: se vuelve a pedir la ficha sin vaciarla
  beforeAdd?: (symbol: string) => Promise<boolean> // true si ya no hace falta añadirlo (anuló un borrado pendiente)
  onTest?: (symbol: string) => void // si viene, la cabecera ofrece «Probar con esta acción»
  onCompare?: (symbol: string) => void // si viene, la cabecera ofrece «Comparar esta acción»
  marker?: { date: string; label: string } // marca en la gráfica; abre el rango más corto que la contenga
  zone?: { reasons: ZoneReason[]; inZone: boolean; drop: number | null; pe: number | null } // solo valores de Mi lista: la cabecera enseña «cumple tus umbrales» (si inZone) y la cifra recuadrada de cada motivo
}

const orDash = <T,>(v: T | null | undefined, f: (v: T) => string) => (v == null ? EMDASH : f(v))

export default function CompanyProfile({ symbol, onBack, backLabel, onFollowed, removed, reloadKey, beforeAdd, onTest, onCompare, marker, zone }: Props) {
  // La ficha guarda para qué símbolo es: al cambiar de valor, la anterior se sigue viendo atenuada
  // debajo de la gráfica hasta que llega la nueva, en vez de desaparecer y hacer saltar la página
  const [loaded, setLoaded] = useState<{ symbol: string; company: Company } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [following, setFollowing] = useState(false)
  const [followed, setFollowed] = useState(false)
  const [followError, setFollowError] = useState<string | null>(null)

  const symbolRef = useRef(symbol)
  symbolRef.current = symbol

  useEffect(() => {
    document.getElementById('ficha-empresa')?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol])

  useEffect(() => {
    let live = true
    setFollowing(false)
    setError(null)
    setFollowed(false)
    setFollowError(null)
    fetchCompany(symbol).then(
      (c) => live && setLoaded({ symbol, company: c }),
      (e) => live && setError((e as Error).message),
    )
    return () => {
      live = false
    }
  }, [symbol])

  // Con el borrado pendiente la ficha ya no es de un valor seguido: así no reaparece «En seguimiento» al enviarse
  // el borrado, y si el refresco falla se queda en «Seguir»
  useEffect(() => {
    if (!removed) return
    setFollowed(false)
    setLoaded((l) => (l?.company.in_watchlist ? { ...l, company: { ...l.company, in_watchlist: false } } : l))
  }, [removed])

  // Refresco silencioso: la ficha sigue visible y solo cambia lo que diga el servidor (p. ej. in_watchlist)
  const firstReload = useRef(true)
  useEffect(() => {
    if (firstReload.current) {
      firstReload.current = false
      return
    }
    let live = true
    fetchCompany(symbol).then(
      (c) => {
        // Un resultado tardío no debe pisar la ficha de otro valor
        if (!live || symbolRef.current !== symbol) return
        setLoaded({ symbol, company: c })
        setFollowed(false)
      },
      () => {},
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey])

  const chartMarkers = useMemo(() => (marker ? [{ ...marker, kind: 'entry' as const, strict: true }] : undefined), [marker])

  async function follow() {
    const sym = symbol
    setFollowing(true)
    setFollowError(null)
    try {
      if (!(await beforeAdd?.(sym))) await addSymbol(sym)
      onFollowed?.()
      if (symbolRef.current === sym) setFollowed(true)
    } catch (e) {
      if (symbolRef.current === sym) setFollowError((e as Error).message)
    } finally {
      if (symbolRef.current === sym) setFollowing(false)
    }
  }

  const backButton = (
    <button type="button" className="profile-back" onClick={onBack}>
      <span aria-hidden="true">← </span>Regresar a {backLabel}
    </button>
  )

  if (error) {
    // Misma estructura que la ficha cargada, para que React conserve la sección y su foco
    return (
      <div className="profile">
        {backButton}
        <section id="ficha-empresa" tabIndex={-1} className="ficha panel profile-head" aria-label={`Ficha de ${symbol}`}>
          <div className="panel-head">
            <p className="form-error" role="alert">{error}</p>
          </div>
        </section>
      </div>
    )
  }

  const c = loaded?.symbol === symbol ? loaded.company : null
  // Fundamentales y dividendos: los del valor actual o, mientras llegan, los del anterior atenuados
  const g = loaded?.company ?? null
  const gStale = !c && g != null
  const f = g?.fundamentals
  const d = g?.dividends
  const cur = g?.currency ?? null
  const fin = c?.financial_currency ?? cur
  const money = (v: number | null | undefined) => fmtMoney(v, cur)
  const finMoney = (v: number | null | undefined) => fmtMoney(v, fin)
  const finBigMoney = (v: number | null | undefined) => fmtMoney(v, fin, true)
  const bigMoney = (v: number | null | undefined) => fmtMoney(v, cur, true)
  const inWatchlist = !!c && !removed && (c.in_watchlist || followed)

  return (
    <div className="profile">
      {backButton}
      <section id="ficha-empresa" tabIndex={-1} className="ficha panel profile-head" aria-label={`Ficha de ${symbol}`}>
        <p role="status" className="visually-hidden">{c ? '' : `Cargando ${symbol}…`}</p>
        <div className="panel-head">
          <div>
            {c ? (
              <>
                <h2 className="profile-title headline">{c.name}</h2>
                <p className="panel-summary">
                  <span>{c.symbol}</span> · <span className="profile-price">{fmtMoney(c.price, c.currency)}</span>{' '}
                  <span className={tone(c.change_pct)}>{fmtPct(c.change_pct)}</span>
                  {(c.sector || c.country) && <> · {[c.sector, c.industry, c.country].filter(Boolean).join(' · ')}</>}
                </p>
                {zone && zone.reasons.length > 0 && (
                  <p className="profile-zone">
                    {zone.inZone && <ZoneTag />}
                    {zone.reasons.includes('drop') && zone.drop != null && (
                      <span className="profile-zone-fig">
                        desde su máximo <span className="zone-hit down">{fmtPct(zone.drop)}</span>
                      </span>
                    )}
                    {zone.reasons.includes('pe') && zone.pe != null && (
                      <span className="profile-zone-fig">
                        PER <span className="zone-hit">{fmtNum(zone.pe)}</span>
                      </span>
                    )}
                  </p>
                )}
              </>
            ) : (
              <h2 className="profile-title headline headline-dim">Cargando {symbol}…</h2>
            )}
          </div>
          <div className="profile-actions">
            {c && !inWatchlist && (
              <button className="profile-btn profile-btn-primary" onClick={follow} disabled={following}>
                {following ? 'Añadiendo…' : 'Seguir'}
              </button>
            )}
            {inWatchlist && <span className="profile-tag">En seguimiento</span>}
            {c?.in_portfolio && <span className="profile-tag">En cartera</span>}
            {onTest && <button className="profile-btn" onClick={() => onTest(symbol)}>Probar con esta acción</button>}
            {onCompare && <button className="profile-btn" onClick={() => onCompare(symbol)}>Comparar esta acción</button>}
          </div>
        </div>
        {followError && <p className="form-error" role="alert">{followError}</p>}
      </section>

      <div className="profile-body">
      <ChartPanel
        symbol={symbol}
        markers={chartMarkers}
        initialRange={marker ? rangeFor(marker.date) : undefined}
        kind={c?.kind}
      />

      {g && f && d && (
        <div className={gStale ? 'profile-side is-loading' : 'profile-side'} aria-hidden={gStale || undefined}>
          <section className="panel enter-item" style={stagger(0)} aria-labelledby="fund-title">
            <h3 id="fund-title">Fundamentales</h3>
            <dl className="profile-dl">
              <Item i={1} k="Capitalización" v={bigMoney(f.market_cap)} />
              <Item i={2} k="PER" v={orDash(f.pe, fmtNum)} />
              <Item i={3} k="PER futuro" v={orDash(f.forward_pe, fmtNum)} />
              <Item i={4} k="BPA" v={finMoney(f.eps)} />
              <Item i={5} k="Ingresos" v={finBigMoney(f.revenue)} />
              <Item i={6} k="Margen neto" v={orDash(f.profit_margin, (x) => fmtPct(x, false))} />
              <Item i={7} k="Deuda/capital" v={orDash(f.debt_to_equity, fmtNum)} />
              <Item i={8} k="ROE" v={orDash(f.roe, (x) => fmtPct(x, false))} />
              <Item i={9} k="Beta" v={orDash(f.beta, fmtNum)} />
              <Item i={10} k="Máx. 52 sem." v={money(f.high_52w)} hint="Mayor cierre de las últimas 252 sesiones; es el mismo de Seguimiento y del análisis." />
              <Item i={11} k="Mín. 52 sem." v={money(f.low_52w)} />
            </dl>
          </section>

          <section className="panel enter-item" style={stagger(1)} aria-labelledby="div-title">
            <h3 id="div-title">Dividendos</h3>
            {d.yield == null && d.by_year.length === 0 ? (
              <p className="profile-none">No reparte dividendo</p>
            ) : (
              <>
                <dl className="profile-dl">
                  <Item i={1} k="Rentabilidad" v={orDash(d.yield, (x) => fmtPct(x, false))} />
                  <Item i={2} k="Pay-out" v={orDash(d.payout, (x) => fmtPct(x, false))} />
                  <Item
                    i={3}
                    k="Último dividendo"
                    v={
                      d.last_amount == null
                        ? EMDASH
                        : `${money(d.last_amount)}${d.last_ex_date ? ` · ex ${dayFmt.format(new Date(d.last_ex_date))}` : ''}`
                    }
                  />
                </dl>
                <DividendBars years={d.by_year} currency={cur} />
              </>
            )}
          </section>

          {c && (c.kind === 'ETF' || c.kind === 'MUTUALFUND') && (
            <section className="panel enter-item profile-class" style={stagger(2)} aria-labelledby="class-title">
              <h3 id="class-title">Clasificación</h3>
              <ClassificationEditor classKey={c.symbol} />
            </section>
          )}
        </div>
      )}
      </div>
    </div>
  )
}

function Item({ k, v, i, hint }: { k: string; v: string; i: number; hint?: string }) {
  return (
    <div className="enter-item" style={stagger(i, '600ms')}>
      <dt title={hint}>{k}</dt>
      <dd>{v}</dd>
    </div>
  )
}

function DividendBars({ years, currency }: { years: Company['dividends']['by_year']; currency: string | null }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [overflows, setOverflows] = useState(false)
  // Solo es foco de teclado si de verdad desborda: así se puede desplazar sin ratón
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => setOverflows(el.scrollWidth > el.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [years.length])
  if (years.length === 0) return null
  // Columna más ancha que el texto más largo («sin pago», «en curso», un importe de tres cifras) para que no se pisen
  const W = 42
  const BAR = 26
  const H = 60
  const TOP = 14
  const max = Math.max(...years.map((y) => y.total), 0.0001)
  return (
    <div ref={scrollRef} className="div-bars-scroll" {...(overflows ? { tabIndex: 0, role: 'region', 'aria-label': 'Gráfica de dividendo por año, desplazable' } : {})}>
    <svg className="div-bars" style={{ minWidth: years.length * W }} viewBox={`0 0 ${years.length * W} ${TOP + H + 30}`} role="group" aria-label={`Dividendo por año${currency ? ` (${currency})` : ''}`}>
      {years.map((y, i) => {
        const gap = y.total === 0
        const h = Math.max((y.total / max) * H, 1)
        const cx = i * W + W / 2
        return (
          <g key={y.year} role="img" aria-label={`${y.year}${y.partial ? ' (en curso)' : ''}: ${gap ? 'sin pago' : fmtMoney(y.total, currency)}`}>
            {gap ? (
              <text className="gap" x={cx} y={TOP + H - 2} textAnchor="middle" aria-hidden>sin pago</text>
            ) : (
              <>
                <text className="amount" x={cx} y={TOP + H - h - 3} textAnchor="middle" aria-hidden>{fmtAmount(y.total)}</text>
                <rect className={y.partial ? 'bar partial' : 'bar'} x={cx - BAR / 2} y={TOP + H - h} width={BAR} height={h} rx={2} />
              </>
            )}
            <text x={cx} y={TOP + H + 13} textAnchor="middle" aria-hidden>{y.year}</text>
            {y.partial && <text className="partial-label" x={i === years.length - 1 ? (i + 1) * W : cx} y={TOP + H + 25} textAnchor={i === years.length - 1 ? 'end' : 'middle'} aria-hidden>en curso</text>}
          </g>
        )
      })}
    </svg>
    </div>
  )
}
