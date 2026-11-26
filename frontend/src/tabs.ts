export type TabId = 'tracking' | 'movers' | 'opportunities' | 'portfolio' | 'history' | 'funds' | 'tests' | 'compare'

// Las pestañas en el orden de la barra
export const TABS: { id: TabId; label: string }[] = [
  { id: 'tracking', label: 'Seguimiento' },
  { id: 'movers', label: 'Novedades' },
  { id: 'opportunities', label: 'Oportunidades' },
  { id: 'portfolio', label: 'Mi cartera' },
  { id: 'history', label: 'Histórico' },
  { id: 'funds', label: 'Fondos' },
  { id: 'tests', label: 'Pruebas' },
  { id: 'compare', label: 'Comparar' },
]
