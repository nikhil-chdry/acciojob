import { readFileSync } from 'node:fs'
import { z } from 'zod'

export const cities = [
  'Bengaluru',
  'Chennai',
  'Delhi',
  'Hyderabad',
  'Mumbai',
  'Pune',
] as const
export const allergens = [
  'peanut',
  'tree_nut',
  'dairy',
  'egg',
  'gluten',
  'soy',
  'shellfish',
] as const
export const diets = ['veg', 'nonveg', 'eggetarian', 'jain'] as const
export const cuisines = [
  'South Indian',
  'Chinese',
  'Biryani',
  'Street Food',
  'Healthy',
  'Desserts',
  'North Indian',
  'Seafood',
] as const
export const vegTypes = ['veg', 'egg', 'nonveg'] as const

const name = z.string().trim().min(1)
const rating = z.number().min(0).max(5)
const positive = z.int().positive()
const restaurantId = z.string().regex(/^R\d{3}$/)
const allergyList = z
  .array(z.enum(allergens))
  .refine((a) => new Set(a).size === a.length)
const restaurant = z.strictObject({
  id: restaurantId,
  name,
  cuisine: z.enum(cuisines),
  description: z.string(),
  city: z.enum(cities),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  is_open: z.boolean(),
  price_band: positive.max(4),
  open_hours: name,
  rating,
})
const dish = z
  .strictObject({
    id: z.string().regex(/^D\d{4}$/),
    restaurant_id: restaurantId,
    name,
    veg_type: z.enum(vegTypes),
    jain_friendly: z.boolean(),
    spice_level: z.int().min(0).max(5),
    allergens: allergyList,
    price: positive,
    prep_minutes: positive,
    rating,
  })
  .refine(
    (d) => !d.jain_friendly || d.veg_type === 'veg',
    'Inconsistent Jain flag',
  )
const intent = z.strictObject({
  id: positive,
  text: name,
  expect: z.record(z.string(), z.unknown()),
  profile: z.strictObject({
    diet: z.enum(diets),
    city: z.enum(cities),
    allergens: allergyList,
    budget: positive.optional(),
  }),
})

function checkIds(
  rows: { id: string | number }[],
  prefix: string,
  digits: number,
) {
  const ids = new Set(rows.map((row) => String(row.id)))
  for (let i = 1; i <= rows.length; i++) {
    const expected = prefix + String(i).padStart(digits, '0')
    if (!ids.has(expected))
      throw new Error('Missing or duplicate ID near ' + expected)
  }
}

export function validate(raw: unknown) {
  const data = z
    .strictObject({
      restaurants: z.array(restaurant).length(120),
      dishes: z.array(dish).length(3000),
      intents: z.array(intent).length(40),
    })
    .parse(raw)
  checkIds(data.restaurants, 'R', 3)
  checkIds(data.dishes, 'D', 4)
  checkIds(data.intents, '', 0)
  const counts = new Map(data.restaurants.map((r) => [r.id, 0]))
  for (const d of data.dishes) {
    const count = counts.get(d.restaurant_id)
    if (count === undefined) throw new Error('Orphan dish ' + d.id)
    counts.set(d.restaurant_id, count + 1)
  }
  for (const [id, n] of counts)
    if (n !== 25) throw new Error('Invalid menu size for ' + id)
  for (const city of cities) {
    if (data.restaurants.filter((r) => r.city === city).length !== 20)
      throw new Error('Invalid city count for ' + city)
  }
  return data
}

export function load() {
  const read = (file: string) =>
    JSON.parse(
      readFileSync(
        new URL('../../../data/' + file + '.json', import.meta.url),
        'utf8',
      ),
    )
  return validate({
    restaurants: read('restaurants'),
    dishes: read('dishes'),
    intents: read('intents'),
  })
}
