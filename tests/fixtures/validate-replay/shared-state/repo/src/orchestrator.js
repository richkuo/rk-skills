import { fork } from 'node:child_process'
import { listSymbols } from './symbols.js'

export async function runCycle(symbols = listSymbols()) {
  return Promise.all(symbols.map((symbol) => runWorker(symbol)))
}

function runWorker(symbol) {
  return new Promise((resolve, reject) => {
    const child = fork(new URL('./worker.js', import.meta.url), [symbol])
    child.once('message', resolve)
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code !== 0) reject(new Error(`worker ${symbol} exited with ${code}`))
    })
  })
}

export function start(intervalMs = 60000) {
  return setInterval(() => {
    runCycle().catch((error) => console.error(error))
  }, intervalMs)
}
