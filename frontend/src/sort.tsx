export function SortHeader<K extends string>({
  col,
  sort,
  onSort,
}: {
  col: { key: K; label: string; hint?: string }
  sort: { key: K; desc: boolean } | null
  onSort: (k: K) => void
}) {
  const active = sort?.key === col.key
  return (
    <th scope="col" aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button className="sort" onClick={() => onSort(col.key)} title={col.hint}>
        {col.label}
        <span className="caret" aria-hidden>{active ? (sort.desc ? '▾' : '▴') : ''}</span>
      </button>
    </th>
  )
}
