import { formatPrice } from './format.js'

export function invoiceLines(items, currency) {
  return items.map((item) => `${item.name}: ${formatPrice(item.cents, currency)}`)
}

export function invoiceTotal(items, currency) {
  const cents = items.reduce((sum, item) => sum + item.cents, 0)
  return `Total: ${formatPrice(cents, currency)}`
}
