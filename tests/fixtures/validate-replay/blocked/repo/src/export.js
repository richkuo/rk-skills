export async function exportOrders(db, sink, { timeoutMs = Number(process.env.EXPORT_TIMEOUT_MS ?? 30000) } = {}) {
  const rows = await db.query('SELECT id, customer_id, total_cents, created_at FROM orders WHERE created_at >= $1', [startOfYesterday()], { timeoutMs })
  for (const row of rows) await sink.write(`${row.id},${row.customer_id},${row.total_cents},${row.created_at.toISOString()}\n`)
  await sink.close()
  return rows.length
}

function startOfYesterday(now = new Date()) {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  day.setUTCDate(day.getUTCDate() - 1)
  return day
}
