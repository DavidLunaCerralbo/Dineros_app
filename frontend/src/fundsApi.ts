import { request } from './api'

export interface Fund {
  id: number
  symbol: string
  isin: string
  name: string
  group: string
  currency: string
  ter: number | null
  ter_source: 'manual' | 'yahoo' | null
  return_1y: number | null
  return_3y: number | null
  return_5y: number | null
  volatility_3y: number | null
  max_drawdown_5y: number | null
  first_date: string | null
}

export interface Candidate {
  symbol: string
  name: string
  exchange: string
  currency: string
  quote_type: string
}

export const fetchFunds = () => request<Fund[]>('/api/funds/')
export const searchFunds = async (q: string) =>
  (await request<{ candidates: Candidate[] }>(`/api/funds/search/?q=${encodeURIComponent(q)}`)).candidates
export const createFund = (body: { symbol: string; isin?: string; group: string; ter?: number }) =>
  request<Fund>('/api/funds/', { method: 'POST', body: JSON.stringify(body) })
export const updateFund = (id: number, body: { group?: string; ter?: number | null }) =>
  request<Fund>(`/api/funds/${id}/`, { method: 'PATCH', body: JSON.stringify(body) })
export const deleteFund = (id: number) => request<void>(`/api/funds/${id}/`, { method: 'DELETE' })
