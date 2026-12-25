import { test } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { load, validate } from './catalog.js'
import { seed } from './importer.js'
import { Restaurant, Dish } from './models.js'

test('catalogue preserves original spice levels and closed restaurants', () => {
  const { dishes, restaurants, intents } = load()
  assert.equal(dishes.filter((d) => d.spice_level === 0).length, 430)
  assert.equal(restaurants.filter((r) => !r.is_open).length, 9)
  assert.equal(intents.length, 40)
})

test('rejects duplicates, missing restaurants and unknown allergens', () => {
  const raw = load()
  const row = raw.dishes[0]!
  const modified = (fields: object) =>
    validate({
      ...raw,
      dishes: [{ ...row, ...fields }, ...raw.dishes.slice(1)],
    })
  assert.throws(() => modified({ id: raw.dishes[1]!.id }), /duplicate/)
  assert.throws(() => modified({ restaurant_id: 'R999' }), /Orphan/)
  assert.throws(() => modified({ allergens: ['unknown'] }), /allergens/)
  assert.throws(() => modified({ spice_level: -1 }), /spice_level/)
})

test('real MongoDB round trip, safe default projections and repeatable seed', async () => {
  const server = await MongoMemoryServer.create()
  try {
    await mongoose.connect(server.getUri('twiggy_test'))
    assert.deepEqual(await seed(), {
      restaurants: 120,
      dishes: 3000,
      inserted: 3120,
      updated: 0,
    })
    const again = await seed()
    assert.equal(again.inserted + again.updated, 0)
    assert.equal(
      (await Restaurant.findOne({ id: 'R007' }).lean())?.description,
      undefined,
    )
    assert.equal(await Dish.countDocuments({ restaurant_id: 'R001' }), 25)
    assert.equal((await Dish.findOne({ id: 'D0001' }))?.price, 343)
    await Dish.updateOne({ id: 'D0001' }, { $set: { price: 1 } })
    assert.equal((await seed()).updated, 1)
  } finally {
    await mongoose.disconnect()
    await server.stop()
  }
})
