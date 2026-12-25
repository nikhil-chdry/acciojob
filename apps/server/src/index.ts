import mongoose from 'mongoose'
import {
  User,
  Session,
  Cart,
  Confirmation,
  Order,
} from '../../../packages/database/src/commerce.js'
import { startSimulator } from './orders.js'
import { createApp } from './app.js'

const uri = process.env.MONGODB_URI
if (!uri) throw new Error('MONGODB_URI is required')
try {
  await mongoose.connect(uri, {
    dbName: 'twiggy',
    serverSelectionTimeoutMS: 12000,
  })
  await Promise.all([
    User.init(),
    Session.init(),
    Cart.init(),
    Confirmation.init(),
    Order.init(),
  ])
  const timer = startSimulator()
  const port = Number(process.env.PORT ?? 4000)
  const host = process.env.HOST ?? '127.0.0.1'
  const server = createApp().listen(port, host, () => {
    const address = server.address()
    console.log(
      'Twiggy API listening on',
      host,
      address && typeof address !== 'string' ? address.port : port,
    )
  })
  function stop() {
    clearInterval(timer)
    server.close(() => void mongoose.disconnect())
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  // Log only the failure category. Driver messages can contain connection details.
  const failure =
    error instanceof mongoose.Error.MongooseServerSelectionError
      ? 'Atlas server selection failed. Check network access and cluster availability.'
      : error instanceof mongoose.mongo.MongoServerError && error.code === 18
        ? 'Atlas authentication failed. Check the database user and URI encoding.'
        : 'Database startup failed. Check the connection settings and indexes.'
  console.error(failure)
  await mongoose.disconnect()
  process.exitCode = 1
}
