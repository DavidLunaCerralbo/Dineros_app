import { describe, expect, it } from 'vitest'
import { countWord, dayFmt, dayUtcFmt, extremeNote, instantDay, fmtAmount, fmtCap, fmtMoney, fmtPts, lowerFirst, shortMonthYear, zoneNotes } from './format'

describe('dayFmt', () => {
  it('dayFmt formatea en UTC', () => {
    expect(dayFmt.resolvedOptions().timeZone).toBe('UTC')
    expect(dayFmt.format(new Date('2026-03-01'))).toBe(dayUtcFmt.format(new Date('2026-03-01')))
    expect(dayFmt.format(new Date('2026-03-01'))).toBe('1 mar 2026')
  })
})

describe('instantDay', () => {
  it('un instante a las 23:30Z es el día siguiente en Madrid, y dayFmt (UTC) no', () => {
    expect(instantDay('2026-11-10T23:30:00Z', 'Europe/Madrid')).toBe('11 nov 2026')
    expect(dayFmt.format(new Date('2026-11-10T23:30:00Z'))).toBe('10 nov 2026')
  })

  it('sin zona usa la hora local de quien mira', () => {
    const prev = process.env.TZ
    process.env.TZ = 'Europe/Madrid'
    try {
      expect(instantDay('2026-07-10T22:30:00Z')).toBe('11 jul 2026')
    } finally {
      if (prev === undefined) delete process.env.TZ
      else process.env.TZ = prev
    }
  })
})

describe('fmtPts y lowerFirst', () => {
  it('fmtPts da «+0,1 p.», «−0,6 p.» y «—»', () => {
    expect(fmtPts(0.001)).toBe('+0,1 p.')
    expect(fmtPts(-0.006)).toBe('−0,6 p.')
    expect(fmtPts(null)).toBe('—')
    expect(fmtPts(undefined)).toBe('—')
  })

  it('lowerFirst respeta las siglas', () => {
    expect(lowerFirst('Doble suelo')).toBe('doble suelo')
    expect(lowerFirst('HCH invertido')).toBe('HCH invertido')
  })
})

describe('fmtMoney', () => {
  it('fmtMoney_subunit_currency_keeps_code', () => {
    expect(fmtMoney(1234.5, 'GBp')).toBe('1.234,50 GBp')
  })

  it('fmtMoney_malformed_currency_does_not_throw', () => {
    expect(fmtMoney(1234.5, 'X1')).toBe('1.234,50 X1')
  })

  it('fmtMoney_without_currency_is_plain_number', () => {
    expect(fmtMoney(1234.5, null)).toBe('1.234,50')
  })

  it('fmtMoney normalizes lowercase ISO code', () => {
    expect(fmtMoney(1234.5, 'usd')).toBe(fmtMoney(1234.5, 'USD'))
    expect(fmtMoney(1234.5, 'GBp')).toBe('1.234,50 GBp')
  })
})

describe('fmtAmount', () => {
  it('fmtAmount groups thousands and keeps tiny amounts', () => {
    expect(fmtAmount(1250)).toBe('1.250,00')
    expect(fmtAmount(0.5)).toBe('0,50')
    expect(fmtAmount(0.0031)).toBe('0,0031')
  })
})

describe('countWord', () => {
  it('countWord_words_up_to_ten_and_digits_after', () => {
    expect(countWord(0)).toBe('cero')
    expect(countWord(1)).toBe('uno')
    expect(countWord(1, 'f')).toBe('una')
    expect(countWord(1, 'm', true)).toBe('Uno')
    expect(countWord(8)).toBe('ocho')
    expect(countWord(10, 'f', true)).toBe('Diez')
    expect(countWord(11)).toBe('11')
  })
})

describe('shortMonthYear', () => {
  it('short_month_year_has_dot_and_keeps_mayo', () => {
    expect(shortMonthYear('2024-03-12')).toBe('mar. 2024')
    // Según el ICU sale «may. 2024» o «mayo 2024», nunca «mayo. 2024»
    expect(shortMonthYear('2024-05-12')).toMatch(/^(may\.|mayo) 2024$/)
  })
})

describe('zoneNotes', () => {
  it('zone_notes_extreme_and_flipped', () => {
    expect(zoneNotes({ role: 'support', extreme: 'max', flipped: true })).toBe(', máximo de 10 años, antes resistencia')
    expect(zoneNotes({ role: 'support', extreme: 'max', flipped: true, broken_at: '2026-03-20' })).toBe(', máximo de 10 años, antes resistencia (rota en mar. 2026)')
    expect(zoneNotes({ role: 'support', extreme: 'max', flipped: false, broken_at: '2026-03-20' })).toBe(', máximo de 10 años')
    expect(zoneNotes({ role: 'resistance', extreme: 'min', flipped: true })).toBe(', mínimo de 10 años, antes soporte')
    expect(zoneNotes({ role: 'resistance', extreme: null, flipped: false })).toBe('')
  })
})

describe('extremeNote', () => {
  it('extreme_note_ath_max_min', () => {
    expect(extremeNote('ath')).toBe(', máximo histórico')
    expect(extremeNote('max')).toBe(', máximo de 10 años')
    expect(extremeNote('min')).toBe(', mínimo de 10 años')
    expect(extremeNote(null)).toBe('')
  })
})

describe('fmtCap y fmtMoney compacto (U8)', () => {
  it('fmtCap por debajo de 1 millón: entero con miles', () => {
    expect(fmtCap(4500)).toBe('4.500')
    expect(fmtCap(123456)).toBe('123.456')
  })

  it('fmtCap de 1 a 999,9 millones', () => {
    expect(fmtCap(850300000)).toBe('850,3 M')
  })

  it('fmtCap desde 1.000 millones', () => {
    expect(fmtCap(5549700000)).toBe('5,5 mil M')
    expect(fmtCap(150600000000)).toBe('150,6 mil M')
    expect(fmtCap(3412500000000)).toBe('3.412,5 mil M')
  })

  it('999.950.000 sube de unidad: «1,0 mil M»', () => {
    expect(fmtCap(999950000)).toBe('1,0 mil M')
    expect(fmtCap(999949999)).toBe('999,9 M')
  })

  it('fmtMoney compact añade la moneda como hoy', () => {
    expect(fmtMoney(5549700000, 'USD', true)).toBe('5,5 mil M USD')
    expect(fmtMoney(5549700000, 'USD', true)).not.toMatch(/B/)
    expect(fmtCap(null)).toBe('–')
  })
})
