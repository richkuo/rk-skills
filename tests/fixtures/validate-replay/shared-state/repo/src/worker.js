import { fetchQuote } from './quotes.js'
import { score } from './score.js'

const symbol = process.argv[2]
const quote = await fetchQuote(symbol)
process.send({ symbol, score: score(quote) })
process.exit(0)
