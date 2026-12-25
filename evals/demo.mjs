// Opt-in disposable local demo. Never use the configured Atlas connection.
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import { seed } from '../packages/database/src/importer.ts'
import { createApp } from '../apps/server/src/app.ts'
import { startSimulator } from '../apps/server/src/orders.ts'

const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
try {
  await mongoose.connect(db.getUri('twiggy_demo'))
  await seed()
  const server = createApp(undefined, true).listen(4000, '127.0.0.1', () => {
    console.log(
      'Temporary Twiggy demo at http://127.0.0.1:4000 • data resets on exit',
    )
  })
  const timer = startSimulator()
  async function stop() {
    clearInterval(timer)
    server.close()
    server.closeAllConnections()
    await mongoose.disconnect()
    await db.stop()
  }
  server.once('error', async (err) => {
    console.error(err.code)
    process.exitCode = 1
    await stop()
  })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (err) {
  await mongoose.disconnect()
  await db.stop()
  throw err
}
