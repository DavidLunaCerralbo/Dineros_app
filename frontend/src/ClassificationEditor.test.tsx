import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClassificationData } from './classificationApi'
import ClassificationEditor from './ClassificationEditor'

vi.mock('./classificationApi', async (orig) => ({
  ...(await orig<typeof import('./classificationApi')>()),
  fetchClassification: vi.fn(),
  patchClassification: vi.fn(),
}))
import { fetchClassification, patchClassification } from './classificationApi'

const fund: ClassificationData = {
  key: 'VWCE.DE', kind: 'ETF', sector: '', sector_key: '', industry: '', industry_key: '',
  asset_class: 'EQUITY', asset_class_source: 'yahoo',
  sectors: [
    { key: 'technology', name: 'Technology', weight: 0.3 },
    { key: 'healthcare', name: 'Healthcare', weight: 0.2 },
  ],
  sectors_source: 'yahoo', fetched_at: '2026-11-01T10:00:00Z', pending: false,
  sector_options: [
    { key: 'healthcare', name: 'Salud', name_en: 'Healthcare' },
    { key: 'technology', name: 'Tecnología', name_en: 'Technology' },
    { key: 'energy', name: 'Energía', name_en: 'Energy' },
  ],
}

beforeEach(() => {
  vi.mocked(fetchClassification).mockReset()
  vi.mocked(patchClassification).mockReset()
  vi.mocked(fetchClassification).mockResolvedValue(fund)
})

describe('ClassificationEditor', () => {
  it('shows_asset_class_and_yahoo_split_with_other', async () => {
    render(<ClassificationEditor classKey="VWCE.DE" />)
    expect(await screen.findByText('Renta variable · según Yahoo')).toBeInTheDocument()
    expect(screen.getByLabelText('Sector 1')).toHaveValue('technology')
    expect(screen.getByLabelText('Porcentaje del sector 1')).toHaveValue('30')
    expect(screen.getByLabelText('Porcentaje del sector 2')).toHaveValue('20')
    expect(screen.getByText('Otro')).toBeInTheDocument()
    expect(screen.getByText(/^50(,0)?\s%$/)).toBeInTheDocument()
  })

  it('la lista de sectores sale de sector_options en español', async () => {
    render(<ClassificationEditor classKey="VWCE.DE" />)
    const select = await screen.findByLabelText('Sector 1')
    expect(select).toHaveValue('technology')
    expect(within(select).getByRole('option', { name: 'Tecnología' })).toBeInTheDocument()
    expect(within(select).getByRole('option', { name: 'Energía' })).toBeInTheDocument()
    expect(within(select).queryByRole('option', { name: 'Technology' })).toBeNull()
  })

  it('guardar manda la clave inglesa', async () => {
    vi.mocked(patchClassification).mockResolvedValue({ ...fund, sectors_source: 'manual' })
    render(<ClassificationEditor classKey="VWCE.DE" />)
    await userEvent.selectOptions(await screen.findByLabelText('Sector 2'), 'Energía')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(patchClassification).toHaveBeenCalledWith('VWCE.DE', { sectors: { technology: 0.3, energy: 0.2 } })
  })

  it('changing_to_fixed_patches_and_hides_split', async () => {
    vi.mocked(patchClassification).mockResolvedValue({ ...fund, asset_class: 'FIXED', asset_class_source: 'manual' })
    render(<ClassificationEditor classKey="VWCE.DE" />)
    await screen.findByText('Renta variable · según Yahoo')
    await userEvent.selectOptions(screen.getByLabelText('Renta fija o variable'), 'Renta fija')
    expect(patchClassification).toHaveBeenCalledWith('VWCE.DE', { asset_class: 'FIXED' })
    expect(await screen.findByText('Renta fija · a mano')).toBeInTheDocument()
    expect(screen.queryByLabelText('Sector 1')).not.toBeInTheDocument()
  })

  it('saving_edited_percent_sends_fractions', async () => {
    vi.mocked(patchClassification).mockResolvedValue({ ...fund, sectors_source: 'manual' })
    render(<ClassificationEditor classKey="VWCE.DE" />)
    const input = await screen.findByLabelText('Porcentaje del sector 1')
    await userEvent.clear(input)
    await userEvent.type(input, '35')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(patchClassification).toHaveBeenCalledWith('VWCE.DE', { sectors: { technology: 0.35, healthcare: 0.2 } })
  })

  it('sum_over_100_disables_save_and_shows_message', async () => {
    render(<ClassificationEditor classKey="VWCE.DE" />)
    const input = await screen.findByLabelText('Porcentaje del sector 1')
    await userEvent.clear(input)
    await userEvent.type(input, '80,4')
    expect(screen.getByText('El reparto no puede pasar del 100 %.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  it('back_to_yahoo_sends_null_sectors', async () => {
    vi.mocked(fetchClassification).mockResolvedValue({ ...fund, sectors_source: 'manual' })
    vi.mocked(patchClassification).mockResolvedValue(fund)
    render(<ClassificationEditor classKey="VWCE.DE" />)
    await userEvent.click(await screen.findByRole('button', { name: 'Volver al de Yahoo' }))
    expect(patchClassification).toHaveBeenCalledWith('VWCE.DE', { sectors: null })
  })

  it('pending_without_data_shows_unclassified_and_empty_editor', async () => {
    vi.mocked(fetchClassification).mockResolvedValue({
      ...fund, asset_class: null, asset_class_source: null, sectors: [], sectors_source: null, fetched_at: null, pending: true,
    })
    render(<ClassificationEditor classKey="0P0000XYZ.F" />)
    expect(await screen.findByText('Sin clasificar')).toBeInTheDocument()
    expect(screen.queryByLabelText('Sector 1')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Añadir sector' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows_patch_error', async () => {
    vi.mocked(patchClassification).mockRejectedValue(new Error('Reparto no válido.'))
    render(<ClassificationEditor classKey="VWCE.DE" />)
    await userEvent.selectOptions(await screen.findByLabelText('Renta fija o variable'), 'Renta fija')
    expect(await screen.findByRole('alert')).toHaveTextContent('Reparto no válido.')
  })

  it('yahoo_weights_rounded_to_a_tenth_do_not_show_the_over_100_error_untouched', async () => {
    // 10 sectores de 9,06 % (se ven como 9,1) y uno de 9,4 %: suman 100 de verdad y 100,4 redondeados
    const keys = ['basic-materials', 'communication-services', 'consumer-cyclical', 'consumer-defensive', 'energy',
      'financial-services', 'healthcare', 'industrials', 'real-estate', 'technology', 'utilities']
    const sectors = keys.map((key, i) => ({ key, name: key, weight: i === 10 ? 0.094 : 0.0906 }))
    vi.mocked(fetchClassification).mockResolvedValue({ ...fund, sectors })
    render(<ClassificationEditor classKey="VWCE.DE" />)
    await screen.findByLabelText('Sector 11')
    expect(screen.queryByText('El reparto no puede pasar del 100 %.')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  describe('con la lectura pendiente', () => {
    const pending: ClassificationData = {
      ...fund, asset_class: null, asset_class_source: null, sectors: [], sectors_source: null, fetched_at: null, pending: true,
    }
    const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(3000) })

    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
    afterEach(() => vi.useRealTimers())

    it('vuelve_a_pedir_a_los_3_s_y_para_cuando_ya_no_esta_pendiente', async () => {
      vi.mocked(fetchClassification).mockResolvedValueOnce(pending).mockResolvedValue(fund)
      render(<ClassificationEditor classKey="0P0000XYZ.F" />)
      expect(await screen.findByText('Sin clasificar')).toBeInTheDocument()
      expect(fetchClassification).toHaveBeenCalledTimes(1)
      await tick()
      expect(await screen.findByText('Renta variable · según Yahoo')).toBeInTheDocument()
      expect(screen.getByLabelText('Sector 1')).toHaveValue('technology')
      await tick()
      expect(fetchClassification).toHaveBeenCalledTimes(2)
    })

    it('no_pisa_lo_que_el_usuario_esta_editando', async () => {
      vi.mocked(fetchClassification).mockResolvedValueOnce(pending).mockResolvedValue(fund)
      render(<ClassificationEditor classKey="0P0000XYZ.F" />)
      await screen.findByText('Sin clasificar')
      await userEvent.click(screen.getByRole('button', { name: '+ Añadir sector' }))
      await userEvent.type(screen.getByLabelText('Porcentaje del sector 1'), '40')
      await tick()
      expect(fetchClassification).toHaveBeenCalledTimes(2)
      expect(screen.getByLabelText('Porcentaje del sector 1')).toHaveValue('40')
      expect(screen.queryByLabelText('Sector 2')).not.toBeInTheDocument()
    })
  })
})
