import { request } from './api'

export interface BreakdownPosition {
  id: number
  name: string
  share: number
  value: number
}

export interface BreakdownNode {
  id: string
  level: 'asset' | 'type' | 'sector' | 'industry'
  name: string
  value: number
  weight: number
  contributed: number
  gain: number
  gain_pct: number | null
  children: BreakdownNode[]
  positions: BreakdownPosition[]
}

export interface Breakdown {
  total: number
  pending: boolean
  nodes: BreakdownNode[]
}

export const fetchBreakdown = () => request<Breakdown>('/api/portfolio/breakdown/')
