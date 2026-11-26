import { fmtNum, fmtPct } from './format'
import type { ZoneReason } from './ZoneMark.helpers'

// Junto al símbolo; la cifra que cumple su umbral lleva `.zone-hit` en su celda
export function ZoneTag() {
  return <span className="zone-tag">cumple tus umbrales</span>
}

// Cifra de «Desde máx.» (kind 'drop') o de PER (kind 'pe'); recuadrada con `.zone-hit` si cumple su umbral
export function ZoneFigure({ kind, row, zone }: { kind: ZoneReason; row: { from_52w_high?: number | null; pe?: number | null }; zone: ZoneReason[] }) {
  const text = kind === 'drop' ? (row.from_52w_high === 0 ? 'En máximos' : fmtPct(row.from_52w_high)) : fmtNum(row.pe)
  if (!zone.includes(kind)) return <>{text}</>
  return <span className={kind === 'drop' ? 'zone-hit down' : 'zone-hit'}>{text}</span>
}
