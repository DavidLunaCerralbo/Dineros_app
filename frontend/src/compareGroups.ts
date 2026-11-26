import type { CompareItem, GroupRef } from './compareApi'
import type { Groups } from './backtestApi'

export interface GroupOption {
  id: string
  name: string
  companies: { id: string; name: string }[]
  count: number | null
  available: boolean
}

const build = (
  items: CompareItem[],
  prefix: 'sector' | 'industry',
  selected: string[],
  counts: Map<string, number> | null,
  pending: boolean,
): GroupOption[] => {
  const byId = new Map<string, GroupOption>()
  for (const it of items) {
    if (it.kind !== 'EQUITY') continue
    const ref: GroupRef | null | undefined = it[prefix]
    if (!ref) continue
    const id = `${prefix}:${ref.key}`
    let opt = byId.get(id)
    if (!opt) {
      // Con la lectura a medias, un recuento 0 o ausente es desconocido, no «no hay»
      const known = counts?.get(ref.key)
      const count = !counts || (pending && !known) ? null : (known ?? 0)
      opt = {
        id,
        name: ref.name,
        companies: [],
        count,
        available: selected.includes(id) || count === null || count > 0,
      }
      byId.set(id, opt)
    }
    opt.companies.push({ id: it.id, name: it.name })
  }
  return [...byId.values()]
}

export const groupOptions = (
  items: CompareItem[],
  selected: string[],
  groups: Groups | null,
): { sectors: GroupOption[]; industries: GroupOption[] } => {
  const sectorCounts = groups ? new Map(groups.sectors.map((s) => [s.key, s.count])) : null
  const industryCounts = groups
    ? new Map(groups.sectors.flatMap((s) => s.industries.map((i) => [i.key, i.count] as const)))
    : null
  return {
    sectors: build(items, 'sector', selected, sectorCounts, !!groups?.pending),
    industries: build(items, 'industry', selected, industryCounts, !!groups?.pending),
  }
}

// La opción con ese id entre los sectores y las industrias ofrecidos
export const findOption = (options: { sectors: GroupOption[]; industries: GroupOption[] }, id: string) =>
  [...options.sectors, ...options.industries].find((o) => o.id === id)
