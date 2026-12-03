import { exportOrders } from './export.js'

export function scheduleNightlyExport(scheduler, db, openSink, log) {
  return scheduler.schedule('0 2 * * *', async () => {
    try {
      const count = await exportOrders(db, await openSink())
      log.info(`nightly export wrote ${count} orders`)
    } catch (error) {
      log.error(`nightly export failed: ${error.code ?? error.message}`)
      throw error
    }
  })
}
