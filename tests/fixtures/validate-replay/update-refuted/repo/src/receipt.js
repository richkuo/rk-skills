import { formatPrice } from './format.js'

export function receiptText(payment) {
  const lines = [`Paid: ${formatPrice(payment.cents, payment.currency)}`]
  if (payment.refundCents) lines.push(`Refund: ${formatPrice(-payment.refundCents, payment.currency)}`)
  return lines.join('\n')
}
