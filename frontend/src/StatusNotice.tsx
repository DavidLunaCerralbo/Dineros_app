import type { ReactNode } from 'react'

// Aviso con role="status" siempre montado: los lectores de pantalla solo anuncian bien lo que cambia dentro de una región ya presente
export default function StatusNotice({ children }: { children?: ReactNode }) {
  return (
    <div role="status" className="notice">
      {children}
    </div>
  )
}
