export async function fetchQuote(symbol) {
  const response = await fetch(`https://quotes.example.invalid/v1/${symbol}`)
  if (response.status === 429) throw new Error(`quote ${symbol}: rate limited by the quote service`)
  if (!response.ok) throw new Error(`quote ${symbol}: ${response.status}`)
  return response.json()
}
