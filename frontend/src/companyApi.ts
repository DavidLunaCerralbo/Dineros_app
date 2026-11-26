import { request } from './api'

export interface Company {
  symbol: string
  name: string
  kind: string
  currency: string | null
  financial_currency: string | null
  price: number | null
  change_pct: number | null
  sector: string | null
  industry?: string | null // opcional: los datos de prueba de otras pantallas no lo traen
  country: string | null
  in_watchlist: boolean
  in_portfolio: boolean
  fundamentals: {
    market_cap: number | null
    pe: number | null
    forward_pe: number | null
    eps: number | null
    revenue: number | null
    profit_margin: number | null
    debt_to_equity: number | null
    roe: number | null
    beta: number | null
    high_52w: number | null
    low_52w: number | null
  }
  dividends: {
    yield: number | null
    payout: number | null
    last_amount: number | null
    last_ex_date: string | null
    by_year: { year: number; total: number; partial: boolean }[]
  }
}

// Si ya hay una petición en curso por la misma ficha, se reutiliza (no se guarda después: la ficha
// lleva si el valor está en tu lista o en tu cartera, y eso cambia)
const inflight = new Map<string, Promise<Company>>()

export const fetchCompany = (symbol: string) => {
  const url = `/api/company/${encodeURIComponent(symbol)}/`
  const running = inflight.get(url)
  if (running) return running
  const p = request<Company>(url).finally(() => inflight.delete(url))
  inflight.set(url, p)
  return p
}
