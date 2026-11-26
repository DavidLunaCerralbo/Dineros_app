/** Frase de aviso de series viejas, o null si la lista está vacía o no viene. */
export function staleNote(symbols: string[] | undefined): string | null {
  if (!symbols || symbols.length === 0) return null
  const who = symbols.length > 10 ? ` ${symbols.length} valores` : `: ${symbols.join(', ')}`
  return `Precios sin actualizar de${who} (Yahoo no respondió; se usan los guardados).`
}
