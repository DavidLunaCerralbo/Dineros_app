import { fmtPct } from './format'
import { useCountUp } from './motion'

// Porcentaje que cuenta hasta su valor; sin dato, la raya.
// El texto final va en data-final y se pinta invisible (CSS) en la misma celda: el ancho es siempre el final.
export default function CountPct({ value, signed = true }: { value: number | null | undefined; signed?: boolean }) {
  const shown = useCountUp(value ?? null)
  return (
    <span className="count" data-final={fmtPct(value ?? null, signed)}>
      <span>{fmtPct(shown, signed)}</span>
    </span>
  )
}
