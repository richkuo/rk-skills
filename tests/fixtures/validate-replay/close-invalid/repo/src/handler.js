import { slugify } from './slug.js'

export function createPost(store, input) {
  const slug = slugify(input.title)
  if (store.has(slug)) return { status: 409, body: { error: 'a post with this title exists' } }
  store.set(slug, { slug, title: input.title, text: input.text })
  return { status: 201, body: { slug } }
}

export function getPost(store, slug) {
  const post = store.get(slug)
  return post ? { status: 200, body: post } : { status: 404, body: { error: 'not found' } }
}
