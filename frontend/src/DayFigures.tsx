export type Figure = {
  label: string
  who?: string // sujeto de la cifra cuando es un nombre: en Plex Sans, recortado y con title
  value: string
  tone?: 'up' | 'down' | ''
}

// Franja de cifras del día bajo el titular de cada pestaña: etiqueta pequeña y cifra en Plex Mono
export default function DayFigures({ figures }: { figures: Figure[] }) {
  return (
    <dl className="day-figures">
      {figures.map((f) => (
        <div key={f.label} className="day-figure">
          <dt>{f.label}</dt>
          <dd className={f.tone || undefined}>
            {f.who && (
              <>
                <span className="fig-who" title={f.who}>{f.who}</span>{' '}
              </>
            )}
            <span className="mono">{f.value}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}
