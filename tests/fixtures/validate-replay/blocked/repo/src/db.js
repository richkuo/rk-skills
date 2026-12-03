export function createDb(client) {
  return {
    async query(sql, params, { timeoutMs }) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(Object.assign(new Error('query timed out'), { code: 'ETIMEDOUT' })), timeoutMs)
      try {
        return await client.query({ text: sql, values: params, signal: controller.signal })
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
