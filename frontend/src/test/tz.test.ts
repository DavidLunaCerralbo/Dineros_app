import { expect, it } from 'vitest'

it('la zona horaria de las pruebas está al oeste de UTC', () => {
  expect(new Date(2024, 0, 15).getTimezoneOffset()).toBeGreaterThan(0)
})
