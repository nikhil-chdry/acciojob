import mongoose from 'mongoose'
import { seed } from './importer.js'

const uri = process.env.MONGODB_URI?.trim()
if (!uri?.startsWith('mongodb+srv://') || uri.includes('<')) {
  console.error(
    'Set MONGODB_URI in .env to the Atlas driver URI with placeholders replaced.',
  )
  process.exitCode = 1
} else {
  try {
    await mongoose.connect(uri, {
      dbName: 'twiggy',
      serverSelectionTimeoutMS: 12000,
    })
    console.log('Verified twiggy catalogue', await seed())
  } catch (error) {
    // Driver error messages can contain credentials.
    console.error(
      'Seed failed.',
      error instanceof Error ? error.name : 'Unknown error',
      'Check npm run db:validate, Atlas credentials, IP access and database permissions.',
    )
    process.exitCode = 1
  } finally {
    await mongoose.disconnect()
  }
}
