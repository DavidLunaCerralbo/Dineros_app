import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { GroupOption } from './compareGroups'
import ComparePeers from './ComparePeers'

const sectors: GroupOption[] = [
  { id: 'sector:utilities', name: 'Utilities', count: 7, available: true, companies: [{ id: 's:IBE.MC', name: 'Iberdrola' }] },
]
const industries: GroupOption[] = [
  { id: 'industry:regulated', name: 'Utilities - Regulated Electric', count: 7, available: true, companies: [{ id: 's:IBE.MC', name: 'Iberdrola' }] },
  { id: 'industry:banks', name: 'Banks - Regional', count: 0, available: false, companies: [{ id: 's:SAN.MC', name: 'Santander' }] },
]

function setup(value: string | null = null) {
  const onPick = vi.fn()
  const user = userEvent.setup()
  render(<ComparePeers sectors={sectors} industries={industries} value={value} colorOf={(id) => `var(--c-${id})`} universeLabel="S&P 500" onPick={onPick} />)
  return { user, onPick }
}

describe('ComparePeers', () => {
  it('tiene la etiqueta «Ver empresas de…» y abre dos grupos con sus empresas', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: /Ver empresas de…/ }))
    const s = screen.getByRole('region', { name: 'Sectores' })
    const i = screen.getByRole('region', { name: 'Industrias' })
    expect(within(s).getByRole('button', { name: /Utilities/ })).toHaveTextContent('Iberdrola')
    expect(within(i).getByRole('button', { name: /Utilities - Regulated Electric/ })).toHaveTextContent('Iberdrola')
  })

  it('elegir una opción llama a onPick y cierra la lista', async () => {
    const { user, onPick } = setup()
    await user.click(screen.getByRole('button', { name: /Ver empresas de…/ }))
    await user.click(screen.getByRole('button', { name: /Utilities - Regulated Electric/ }))
    expect(onPick).toHaveBeenCalledWith(industries[0])
    expect(screen.queryByRole('region', { name: 'Industrias' })).toBeNull()
  })

  it('una opción sin empresas en el universo está desactivada y lo dice', async () => {
    const { user, onPick } = setup()
    await user.click(screen.getByRole('button', { name: /Ver empresas de…/ }))
    const off = screen.getByRole('button', { name: /Banks - Regional/ })
    expect(off).toBeDisabled()
    expect(off).toHaveTextContent('no hay en S&P 500')
    await user.click(off)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('con un valor enseña su nombre en el botón', () => {
    setup('sector:utilities')
    expect(screen.getByRole('button', { name: /Ver empresas de….*Utilities/ })).toBeInTheDocument()
  })

  it('la fila del valor lleva aria-current y ninguna aria-pressed', async () => {
    const { user } = setup('industry:regulated')
    await user.click(screen.getByRole('button', { name: /Ver empresas de…/ }))
    const rows = screen.getAllByRole('button').filter((b) => b.classList.contains('cmp-peers-row'))
    expect(rows).toHaveLength(3)
    for (const r of rows) expect(r).not.toHaveAttribute('aria-pressed')
    const on = rows.filter((r) => r.getAttribute('aria-current') === 'true')
    expect(on).toHaveLength(1)
    expect(on[0]).toHaveTextContent('Utilities - Regulated Electric')
  })

  it('con las opciones vaciadas y vueltas a dar, el panel está cerrado', async () => {
    const user = userEvent.setup()
    const props = { value: null, colorOf: (id: string) => id, universeLabel: 'S&P 500', onPick: vi.fn() }
    const { rerender } = render(<ComparePeers sectors={sectors} industries={industries} {...props} />)
    await user.click(screen.getByRole('button', { name: /Ver empresas de…/ }))
    expect(screen.getByRole('region', { name: 'Sectores' })).toBeInTheDocument()
    rerender(<ComparePeers sectors={[]} industries={[]} {...props} />)
    rerender(<ComparePeers sectors={sectors} industries={industries} {...props} />)
    expect(screen.getByRole('button', { name: /Ver empresas de…/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('region', { name: 'Sectores' })).toBeNull()
  })
})
