import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const CACHE_DIR = join(process.cwd(), '.cache', 'quotes')
const TTL_MS = 30000

export async function fetchQuote(symbol, { now = Date.now(), fetcher = fetchRemote } = {}) {
  const file = join(CACHE_DIR, `${symbol}.json`)
  try {
    const cached = JSON.parse(await readFile(file, 'utf8'))
    if (now - cached.at < TTL_MS) return cached.quote
  } catch {
    await mkdir(CACHE_DIR, { recursive: true })
  }
  const quote = await fetcher(symbol)
  await writeFile(file, JSON.stringify({ at: now, quote }))
  return quote
}

async function fetchRemote(symbol) {
  const response = await fetch(`https://quotes.example.invalid/v1/${symbol}`)
  if (!response.ok) throw new Error(`quote ${symbol}: ${response.status}`)
  return response.json()
}
