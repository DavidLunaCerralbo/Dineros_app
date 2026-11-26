import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearHistoryCache, fetchHistory } from './api'
import { fetchCompany } from './companyApi'

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

afterEach(() => {
  vi.unstubAllGlobals()
  clearHistoryCache()
})

describe('caché del navegador', () => {
  it('history_is_remembered_per_symbol_range_and_benchmark', async () => {
    const f = vi.fn(async () => ok({ symbol: 'A' }))
    vi.stubGlobal('fetch', f)
    await fetchHistory('A', '1a')
    await fetchHistory('A', '1a')
    expect(f).toHaveBeenCalledTimes(1)
    await fetchHistory('A', '5a')
    await fetchHistory('A', '1a', '^NDX')
    expect(f).toHaveBeenCalledTimes(3)
  })

  it('failed_history_is_not_remembered', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 500 }))
    vi.stubGlobal('fetch', f)
    await expect(fetchHistory('A', '1a')).rejects.toThrow()
    await expect(fetchHistory('A', '1a')).rejects.toThrow()
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('company_shares_a_request_in_flight_but_is_not_remembered', async () => {
    const f = vi.fn(async () => ok({ symbol: 'A' }))
    vi.stubGlobal('fetch', f)
    await Promise.all([fetchCompany('A'), fetchCompany('A')])
    expect(f).toHaveBeenCalledTimes(1)
    await fetchCompany('A')
    expect(f).toHaveBeenCalledTimes(2)
  })
})
