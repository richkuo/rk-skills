import { fetchQuote } from './quotes.js'
import { relativeScore } from './score.js'
import { listSymbols } from './symbols.js'

const symbol = process.argv[2]
const quotes = {}
for (const peer of listSymbols()) quotes[peer] = await fetchQuote(peer)
process.send({ symbol, score: relativeScore(symbol, quotes) })
process.exit(0)
