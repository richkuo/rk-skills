const SYMBOLS = {
  USD: '$',
  EUR: 'EUR ',
  JPY: 'JPY ',
}

export function formatPrice(cents, currency = 'USD') {
  const symbol = SYMBOLS[currency] ?? `${currency} `
  const amount = (cents / 100).toFixed(2)
  return `${symbol}${amount}`
}
