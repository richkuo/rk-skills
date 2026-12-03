function liquidity(quote) {
  const spread = quote.ask - quote.bid
  return spread > 0 ? quote.volume / spread : 0
}

export function relativeScore(symbol, quotes) {
  const values = Object.values(quotes).map(liquidity)
  const market = values.reduce((sum, value) => sum + value, 0) / values.length
  return market > 0 ? liquidity(quotes[symbol]) / market : 0
}
