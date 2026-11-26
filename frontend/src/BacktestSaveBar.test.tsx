import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import BacktestSaveBar, { type BacktestSaveBarProps } from './BacktestSaveBar'
import type { SavedFull } from './backtestApi'

const current = { id: 7, name: 'Caídas fuertes', note: 'Rebota a 20 días' } as SavedFull

function setup(over: Partial<BacktestSaveBarProps> = {}) {
  const props: BacktestSaveBarProps = {
    current: null, freshRunId: null, stale: false, busy: false,
    onCreate: vi.fn(), onUpdate: vi.fn(), onSaveAsNew: vi.fn(), onDelete: vi.fn(), ...over,
  }
  const user = userEvent.setup()
  const view = render(<BacktestSaveBar {...props} />)
  return { props, user, ...view }
}

const btn = (name: string) => screen.getByRole('button', { name })

describe('BacktestSaveBar', () => {
  it('new_test_save', async () => {
    const { props, user } = setup({ freshRunId: 3 })
    expect(screen.getByLabelText('Nombre de la prueba')).toBeInTheDocument()
    expect(screen.getByLabelText('Tus conclusiones')).toBeInTheDocument()
    expect(btn('Guardar')).toBeDisabled()
    await user.type(screen.getByLabelText('Nombre de la prueba'), '  Mi prueba ')
    await user.type(screen.getByLabelText('Tus conclusiones'), ' Algo ')
    await user.click(btn('Guardar'))
    expect(props.onCreate).toHaveBeenCalledWith('Mi prueba', 'Algo')
  })

  it('existing_shows_fields_filled', () => {
    setup({ current })
    expect(screen.getByLabelText('Nombre de la prueba')).toHaveValue('Caídas fuertes')
    expect(screen.getByLabelText('Tus conclusiones')).toHaveValue('Rebota a 20 días')
    expect(btn('Guardar cambios')).toBeInTheDocument()
    expect(btn('Borrar')).toBeInTheDocument()
  })

  it('update_with_run', async () => {
    const a = setup({ current, freshRunId: 9 })
    await a.user.click(btn('Guardar cambios'))
    expect(a.props.onUpdate).toHaveBeenCalledWith({ name: 'Caídas fuertes', note: 'Rebota a 20 días', withRun: true })
    a.unmount()
    const b = setup({ current })
    await b.user.click(btn('Guardar cambios'))
    expect(b.props.onUpdate).toHaveBeenCalledWith({ name: 'Caídas fuertes', note: 'Rebota a 20 días', withRun: false })
  })

  it('save_as_new_needs_other_name', async () => {
    const a = setup({ current })
    expect(screen.queryByRole('button', { name: 'Guardar como nueva' })).toBeNull()
    a.unmount()
    const { props, user } = setup({ current, freshRunId: 9 })
    expect(btn('Guardar como nueva')).toBeDisabled()
    const name = screen.getByLabelText('Nombre de la prueba')
    await user.clear(name)
    await user.type(name, 'Otra')
    expect(btn('Guardar como nueva')).toBeEnabled()
    await user.click(btn('Guardar como nueva'))
    expect(props.onSaveAsNew).toHaveBeenCalledWith('Otra', 'Rebota a 20 días')
  })

  it('stale_disables_result_save_keeps_note', async () => {
    const a = setup({ freshRunId: 3, stale: true })
    expect(btn('Guardar')).toBeDisabled()
    expect(screen.getByText('Prueba de nuevo para guardar el resultado')).toBeInTheDocument()
    a.unmount()
    const { props, user } = setup({ current, freshRunId: 9, stale: true })
    const name = screen.getByLabelText('Nombre de la prueba')
    await user.clear(name)
    await user.type(name, 'Otra')
    expect(btn('Guardar como nueva')).toBeDisabled()
    expect(screen.getByText('Prueba de nuevo para guardar el resultado')).toBeInTheDocument()
    expect(btn('Guardar cambios')).toBeEnabled()
    await user.click(btn('Guardar cambios'))
    expect(props.onUpdate).toHaveBeenCalledWith({ name: 'Otra', note: 'Rebota a 20 días', withRun: false })
  })

  it('no_result_no_bar', () => {
    const { container } = setup()
    expect(container).toBeEmptyDOMElement()
  })

  it('busy_disables_all', async () => {
    const a = setup({ freshRunId: 3, busy: true })
    await a.user.type(screen.getByLabelText('Nombre de la prueba'), 'x')
    expect(btn('Guardar')).toBeDisabled()
    a.unmount()
    setup({ current, freshRunId: 9, busy: true })
    for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled()
  })

  it('delete_calls_ondelete', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    const { props, user } = setup({ current })
    await user.click(btn('Borrar'))
    expect(props.onDelete).toHaveBeenCalledTimes(1)
    expect(confirm).not.toHaveBeenCalled()
  })
})
