import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import StatusNotice from './StatusNotice'
import { searchSymbols, type SymbolHit } from './symbolsApi'
import './styles/symbol-search.css'

export type PickHow = 'option' | 'enter'
export interface SymbolSearchHandle {
  /** Lo mismo que Enter sin opción resaltada (para el botón del formulario). */
  submit(): void
  /** Abre «¿Querías decir…?» con las sugerencias de text (o «No encuentro…»). */
  suggest(text: string): void
}
export interface SymbolSearchProps {
  id: string
  label: string
  labelHidden?: boolean
  placeholder?: string
  value: string
  onChange(value: string): void
  onPick(symbol: string, how: PickHow, hit?: SymbolHit): void
  allowList?: boolean
}

const PAUSE_MS = 250
const MIN_CHARS = 2
const MAX_ROWS = 8
const SUFFIX = /[.\-=^]/
const LIST_SEPARATOR = /\S[\s,;]+\S/

const enoughChars = (text: string) => text.replace(/\s/g, '').length >= MIN_CHARS
const keyOf = (text: string) => text.trim().toLowerCase()

export const SymbolSearch = forwardRef<SymbolSearchHandle, SymbolSearchProps>(function SymbolSearch(
  { id, label, labelHidden, placeholder, value, onChange, onPick, allowList },
  ref,
) {
  const [open, setOpen] = useState(false)
  const [hits, setHits] = useState<SymbolHit[]>([])
  const [hitsKey, setHitsKey] = useState('') // texto para el que se pidieron los hits
  const [loading, setLoading] = useState(false)
  const [didYouMean, setDidYouMean] = useState(false)
  const [notFound, setNotFound] = useState('')
  const [active, setActive] = useState(-1)

  const root = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const seq = useRef(0)
  const abort = useRef<AbortController>(undefined)
  const loaded = useRef<{ key: string; hits: SymbolHit[] } | null>(null)

  const listId = `${id}-listbox`
  const optionId = (i: number) => `${id}-option-${i}`

  /** Anula la búsqueda en curso y la pausa pendiente; lo que llegue después se descarta. */
  const cancel = useCallback(() => {
    clearTimeout(timer.current)
    abort.current?.abort()
    seq.current += 1
    setLoading(false)
  }, [])

  const close = useCallback(() => {
    setOpen(false)
    setActive(-1)
    setDidYouMean(false)
  }, [])

  useEffect(() => () => cancel(), [cancel])

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open, close])

  /** Pide las sugerencias de text. Devuelve null si falla y undefined si llegó otra búsqueda antes (se descarta). */
  const fetchHits = useCallback(async (text: string): Promise<SymbolHit[] | null | undefined> => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const mine = ++seq.current
    setLoading(true)
    try {
      const found = (await searchSymbols(text, controller.signal)).slice(0, MAX_ROWS)
      if (mine !== seq.current) return undefined
      loaded.current = { key: keyOf(text), hits: found }
      setLoading(false)
      return found
    } catch {
      if (mine !== seq.current) return undefined
      setLoading(false)
      return null
    }
  }, [])

  const showHits = (found: SymbolHit[], asSuggestion: boolean, text: string) => {
    setHits(found)
    setHitsKey(keyOf(text))
    setActive(-1)
    setDidYouMean(asSuggestion)
    setOpen(found.length > 0)
  }

  /** Sin resultados: «No encuentro…»; con resultados: «¿Querías decir…?». */
  const showSuggestions = (found: SymbolHit[], text: string) => {
    if (found.length === 0) {
      showHits([], false, text)
      setNotFound(`No encuentro nada parecido a «${text}».`)
    } else {
      showHits(found, true, text)
    }
  }

  // Las opciones solo valen para el texto que las pidió
  const hitsCurrent = hitsKey === keyOf(value)

  const suggestFor = async (text: string) => {
    clearTimeout(timer.current)
    setNotFound('')
    setOpen(true)
    const found = await fetchHits(text)
    if (found === undefined) return
    if (found === null) {
      close()
      return
    }
    showSuggestions(found, text.trim())
  }

  const enter = async () => {
    const text = value.trim()
    if (!text) return
    cancel()
    if (allowList && LIST_SEPARATOR.test(text)) return onPick(text, 'enter')
    if (SUFFIX.test(text) || !enoughChars(text)) {
      close()
      const upper = text.toUpperCase()
      if (loaded.current?.key !== keyOf(text)) return onPick(upper, 'enter')
      return onPick(upper, 'enter', loaded.current.hits.find((h) => h.symbol.toLowerCase() === text.toLowerCase()))
    }
    let found: SymbolHit[] | null | undefined
    if (loaded.current?.key === keyOf(text)) found = loaded.current.hits
    else {
      setOpen(true)
      found = await fetchHits(text)
    }
    if (found === undefined) return
    if (found === null) {
      close()
      return onPick(text.toUpperCase(), 'enter')
    }
    const exact = found.find((h) => h.symbol.toLowerCase() === text.toLowerCase())
    if (exact) {
      close()
      return onPick(exact.symbol, 'enter', exact)
    }
    showSuggestions(found, text)
  }

  useImperativeHandle(ref, () => ({ submit: () => void enter(), suggest: (text) => void suggestFor(text) }))

  const handleChange = (next: string) => {
    onChange(next)
    setNotFound('')
    setDidYouMean(false)
    setActive(-1)
    cancel()
    if (!enoughChars(next) || (allowList && LIST_SEPARATOR.test(next.trim()))) {
      close()
      return
    }
    timer.current = setTimeout(async () => {
      setOpen(true)
      const found = await fetchHits(next)
      if (found === undefined) return
      if (found === null) {
        close()
        return
      }
      showHits(found, false, next)
    }, PAUSE_MS)
  }

  const pick = (hit: SymbolHit) => {
    cancel()
    close()
    setNotFound('')
    onPick(hit.symbol, 'option', hit)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hitsCurrent || hits.length === 0) return
      e.preventDefault()
      if (!open) setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((a) => (a === -1 ? (step === 1 ? 0 : hits.length - 1) : (a + step + hits.length) % hits.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && hitsCurrent && active >= 0 && hits[active]) pick(hits[active])
      else void enter()
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      close()
    }
  }

  const handleBlur = (e: React.FocusEvent) => {
    if (!root.current?.contains(e.relatedTarget as Node | null)) close()
  }

  const showPopup = open && (loading || hits.length > 0)
  const heading = loading ? 'Buscando…' : didYouMean ? '¿Querías decir…?' : ''
  const announcement = loading
    ? 'Buscando…'
    : showPopup
      ? hits.length === 1
        ? '1 resultado'
        : `${hits.length} resultados`
      : ''

  return (
    <div className="symbol-search" ref={root} onBlur={handleBlur}>
      <label htmlFor={id} className={labelHidden ? 'visually-hidden' : 'symbol-search-label'}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={showPopup}
        aria-controls={showPopup ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={showPopup && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={handleKeyDown}
      />
      <span className="visually-hidden" role="status">
        {announcement}
      </span>
      {showPopup && (
        <div className="symbol-search-popup">
          {heading && <div className="symbol-search-heading">{heading}</div>}
          <ul id={listId} role="listbox" aria-label={label}>
            {hits.map((h, i) => (
              <li
                key={h.symbol}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                className="symbol-search-row"
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => active !== i && setActive(i)}
                onClick={() => pick(h)}
              >
                <span className="symbol-search-name">{h.name}</span>
                <span className="symbol-search-meta">
                  <span className="symbol-search-sym">{h.symbol}</span>
                  <span>{h.exchange}</span>
                  {h.type === 'ETF' && <span>ETF</span>}
                  {h.type === 'MUTUALFUND' && <span>Fondo</span>}
                  {h.in_watchlist && <span>en tu lista</span>}
                  {h.in_portfolio && <span>en cartera</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <StatusNotice>{notFound}</StatusNotice>
    </div>
  )
})
