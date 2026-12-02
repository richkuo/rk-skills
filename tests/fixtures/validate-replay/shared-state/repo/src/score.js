export function score(quote) {
  const spread = quote.ask - quote.bid
  return spread > 0 ? quote.volume / spread : 0
}
