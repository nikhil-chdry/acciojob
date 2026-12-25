import { load } from './catalog.js'
const { restaurants, dishes, intents } = load()
console.log({
  cities: new Set(restaurants.map((r) => r.city)).size,
  restaurants: restaurants.length,
  closed: restaurants.filter((r) => !r.is_open).length,
  dishes: dishes.length,
  intents: intents.length,
})
