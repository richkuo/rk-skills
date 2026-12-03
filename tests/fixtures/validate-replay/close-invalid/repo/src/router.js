import { createPost, getPost } from './handler.js'

const routes = [
  { method: 'POST', pattern: /^\/posts$/, run: (store, match, body) => createPost(store, body) },
  { method: 'GET', pattern: /^\/posts\/([a-z0-9-]+)$/, run: (store, match) => getPost(store, match[1]) },
]

export function dispatch(store, request) {
  for (const route of routes) {
    if (route.method !== request.method) continue
    const match = route.pattern.exec(request.path)
    if (match) return route.run(store, match, request.body)
  }
  return { status: 404, body: { error: 'not found' } }
}
