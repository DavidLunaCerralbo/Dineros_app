import { request } from './api'

export interface ClassificationData {
  key: string
  kind: string
  sector: string
  sector_key: string
  industry: string
  industry_key: string
  asset_class: 'EQUITY' | 'FIXED' | null
  asset_class_source: 'manual' | 'yahoo' | null
  sectors: { key: string; name: string; weight: number }[]
  sectors_source: 'manual' | 'yahoo' | null
  // Los 11 sectores de Yahoo: clave inglesa, nombre en español y nombre inglés, por orden alfabético del español
  sector_options: { key: string; name: string; name_en: string }[]
  fetched_at: string | null
  pending: boolean
}

const url = (symbol: string) => `/api/classification/${encodeURIComponent(symbol)}/`

export const fetchClassification = (symbol: string) => request<ClassificationData>(url(symbol))

export const patchClassification = (
  symbol: string,
  body: { asset_class?: 'EQUITY' | 'FIXED' | null; sectors?: Record<string, number> | null },
) => request<ClassificationData>(url(symbol), { method: 'PATCH', body: JSON.stringify(body) })
