import { createServer } from 'node:http'

export const DEFAULT_PORT = 3000

export function port(env = process.env) {
  return Number(env.PORT ?? DEFAULT_PORT)
}

export function handler(request, response) {
  if (request.method === 'GET' && request.url === '/ping') {
    response.end('pong')
    return
  }
  response.statusCode = 404
  response.end()
}

if (import.meta.main) createServer(handler).listen(port())
