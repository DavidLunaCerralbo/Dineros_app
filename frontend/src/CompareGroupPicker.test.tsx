import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import CompareGroupPicker from './CompareGroupPicker'
import type { GroupOption } from './compareGroups'

const SECTOR: GroupOption = {
  id: 'sector:utilities', name: 'Utilities', count: 7, available: true,
  companies: [{ id: 's:IBE.MC', name: 'Iberdrola' }, { id: 's:NEE', name: 'NextEra' }],
}
const INDUSTRY: GroupOption = {
  id: 'industry:utilities-regulated-electric', name: 'Utilities - Regulated Electric', count: 7, available: true,
  companies: [{ id: 's:IBE.MC', name: 'Iberdrola' }],
}

function setup(over: Partial<Parameters<typeof CompareGroupPicker>[0]> = {}) {
  const onToggle = vi.fn()
  const user = userEvent.setup()
  render(
    <CompareGroupPicker
      sectors={[SECTOR]}
      industries={[INDUSTRY]}
      selected={[]}
      full={false}
      colorOf={(id) => (id === 's:IBE.MC' ? 'var(--series-1)' : 'var(--series-2)')}
      universeLabel="IBEX 35"
      onToggle={onToggle}
      {...over}
    />,
  )
  const button = () => screen.getByRole('button', { name: 'Sectores e industrias' })
  return { user, onToggle, button }
}

describe('CompareGroupPicker', () => {
  it('empieza cerrado', () => {
    const { button } = setup()
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('al abrir enseña los encabezados, cada casilla con su nombre, las empresas y el recuento', async () => {
    const { user, button } = setup()
    await user.click(button())
    expect(button()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Sectores')).toBeInTheDocument()
    expect(screen.getByText('Industrias')).toBeInTheDocument()
    const box = screen.getByRole('checkbox', { name: 'Utilities' })
    const row = box.closest('label')!
    expect(row).toHaveTextContent('Iberdrola')
    expect(row).toHaveTextContent('NextEra')
    expect(row).toHaveTextContent('· 7')
    expect(row.querySelector<HTMLElement>('.cmp-swatch')!.style.getPropertyValue('--c')).toBe('var(--series-1)')
    expect(screen.getByRole('checkbox', { name: 'Utilities - Regulated Electric' })).toBeInTheDocument()
  })

  it('marcar llama a onToggle con la opción y deja el panel abierto', async () => {
    const { user, onToggle, button } = setup()
    await user.click(button())
    await user.click(screen.getByRole('checkbox', { name: 'Utilities' }))
    expect(onToggle).toHaveBeenCalledWith(SECTOR, true)
    expect(button()).toHaveAttribute('aria-expanded', 'true')
  })

  it('una opción marcada se desmarca con onToggle(option, false)', async () => {
    const { user, onToggle, button } = setup({ selected: ['sector:utilities'] })
    await user.click(button())
    const box = screen.getByRole('checkbox', { name: 'Utilities' })
    expect(box).toBeChecked()
    await user.click(box)
    expect(onToggle).toHaveBeenCalledWith(SECTOR, false)
  })

  it('Escape lo cierra y el foco vuelve al botón', async () => {
    const { user, button } = setup()
    await user.click(button())
    await user.click(screen.getByRole('checkbox', { name: 'Utilities' }))
    await user.keyboard('{Escape}')
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(button()).toHaveFocus()
  })

  it('un clic fuera lo cierra', async () => {
    const { user, button } = setup()
    await user.click(button())
    await user.click(document.body)
    expect(button()).toHaveAttribute('aria-expanded', 'false')
  })

  it('con el límite alcanzado las no marcadas se desactivan y lo dice', async () => {
    const { user, button } = setup({ full: true, selected: ['sector:utilities'] })
    await user.click(button())
    expect(screen.getByRole('checkbox', { name: 'Utilities' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'Utilities - Regulated Electric' })).toBeDisabled()
    expect(screen.getByText('Comparación llena: quita uno para añadir otro.')).toBeInTheDocument()
  })

  it('una opción no disponible se desactiva y dice dónde no hay', async () => {
    const { user, button } = setup({ industries: [{ ...INDUSTRY, available: false, count: 0 }] })
    await user.click(button())
    expect(screen.getByRole('checkbox', { name: 'Utilities - Regulated Electric' })).toBeDisabled()
    expect(screen.getByText('no hay en IBEX 35')).toBeInTheDocument()
  })

  it('sin ninguna opción el botón está desactivado y con su descripción', () => {
    setup({ sectors: [], industries: [] })
    const btn = screen.getByRole('button', { name: 'Sectores e industrias' })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('title', 'Añade una acción para ver sus sectores e industrias')
    expect(btn).toHaveAccessibleDescription('Añade una acción para ver sus sectores e industrias')
  })

  it('con el límite alcanzado la nota va antes del primer bloque', async () => {
    const { user, button } = setup({ full: true, selected: ['sector:utilities'] })
    await user.click(button())
    const note = screen.getByText('Comparación llena: quita uno para añadir otro.')
    const firstBlock = document.querySelector('.cmp-groups-block')!
    expect(Boolean(note.compareDocumentPosition(firstBlock) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
  })

  it('con las opciones vaciadas y vueltas a dar, el desplegable está cerrado', async () => {
    const user = userEvent.setup()
    const props = { selected: [], full: false, colorOf: () => 'var(--series-1)', universeLabel: 'IBEX 35', onToggle: vi.fn() }
    const view = render(<CompareGroupPicker sectors={[SECTOR]} industries={[INDUSTRY]} {...props} />)
    await user.click(screen.getByRole('button', { name: 'Sectores e industrias' }))
    view.rerender(<CompareGroupPicker sectors={[]} industries={[]} {...props} />)
    view.rerender(<CompareGroupPicker sectors={[SECTOR]} industries={[INDUSTRY]} {...props} />)
    expect(screen.getByRole('button', { name: 'Sectores e industrias' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
