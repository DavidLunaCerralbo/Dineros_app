import type { CSSProperties } from 'react'

type Props = { title: string; line1: string | null; line2: string | null }

function words(text: string, start: number) {
  return text.split(' ').map((w, k) => (
    <span key={k}>
      <span className="w"><span style={{ '--i': start + k } as CSSProperties}>{w}</span></span>{' '}
    </span>
  ))
}

// El h1 con el nombre de la pestaña es solo para lectores de pantalla; la frase va debajo, palabra a palabra
export default function Headline({ title, line1, line2 }: Props) {
  const n1 = line1 ? line1.split(' ').length : 0
  return (
    <>
      <h1 className="visually-hidden">{title}</h1>
      {line1 === null ? (
        <p className="headline is-loading" aria-hidden="true" />
      ) : (
        <p className="headline">
          <span className="headline-line">{words(line1, 0)}</span>
          {line2 && <span className="headline-line headline-dim">{words(line2, n1)}</span>}
        </p>
      )}
    </>
  )
}
