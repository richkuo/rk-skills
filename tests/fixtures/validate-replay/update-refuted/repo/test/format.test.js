import { expect, test } from 'bun:test'
import { formatPrice } from '../src/format.js'

test('formats dollars', () => {
  expect(formatPrice(1999)).toBe('$19.99')
})

test('formats euros', () => {
  expect(formatPrice(500, 'EUR')).toBe('EUR 5.00')
})
