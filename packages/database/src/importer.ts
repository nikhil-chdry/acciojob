import { load } from './catalog.js'
import { Dish, Restaurant } from './models.js'
import { isDeepStrictEqual } from 'node:util'

function upsert<T extends { id: string }>(row: T) {
  return {
    updateOne: { filter: { id: row.id }, update: { $set: row }, upsert: true },
  }
}

export async function seed() {
  const { restaurants, dishes } = load()
  await Promise.all([Restaurant.init(), Dish.init()])
  const rs = await Restaurant.bulkWrite(restaurants.map(upsert))
  const ds = await Dish.bulkWrite(dishes.map(upsert))
  // Verify the actual stored catalogue, including every diet and allergen field.
  const storedRestaurants = await Restaurant.find()
    .select('+description -_id')
    .sort({ id: 1 })
    .lean()
  const storedDishes = await Dish.find().select('-_id').sort({ id: 1 }).lean()
  const byId = (a: { id: string }, b: { id: string }) =>
    a.id.localeCompare(b.id)
  if (
    !isDeepStrictEqual(storedRestaurants, restaurants.sort(byId)) ||
    !isDeepStrictEqual(storedDishes, dishes.sort(byId))
  ) {
    throw new Error(
      'Database verification failed. Check for extra or mismatched records.',
    )
  }
  return {
    restaurants: storedRestaurants.length,
    dishes: storedDishes.length,
    inserted: rs.upsertedCount + ds.upsertedCount,
    updated: rs.modifiedCount + ds.modifiedCount,
  }
}
