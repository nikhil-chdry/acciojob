import { z } from 'zod'
import { Restaurant, Dish } from '../../../packages/database/src/models.js'
import { type Account, CommerceError, conflict, policy } from './guardrails.js'
import { allergens, diets } from '../../../packages/database/src/catalog.js'

type Point = { lat: number; lng: number }
export function travel(a: Point, b: Point) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((a.lat - b.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((a.lng - b.lng) * rad) / 2) ** 2
  const km = 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
  return {
    distanceKm: Number(km.toFixed(2)),
    travelMinutes: Math.ceil((km * 60) / 20),
  }
}

const term = z.string().trim().min(1).max(100).toLowerCase().optional()
const price = z.coerce.number().int().positive().optional()
const spice = z.coerce.number().int().min(0).max(5).optional()
export const filters = z
  .strictObject({
    q: term,
    dishName: term,
    restaurantName: term,
    cuisine: term,
    veg: z.enum(['true', 'false']).optional(),
    diet: z.enum(diets).optional(),
    excludeAllergens: z
      .string()
      .transform((s) => s.split(',').map((a) => a.trim()))
      .pipe(z.array(z.enum(allergens)).max(allergens.length))
      .optional(),
    minPrice: price,
    maxPrice: price,
    minRating: z.coerce.number().min(0).max(5).optional(),
    maxEta: price,
    minSpice: spice,
    maxSpice: spice,
  })
  .refine(
    (f) =>
      (f.minPrice ?? 0) <= (f.maxPrice ?? Infinity) &&
      (f.minSpice ?? 0) <= (f.maxSpice ?? 5),
  )
type Filters = z.infer<typeof filters>
export type Exclusion =
  | 'ALLERGEN_CONFLICT'
  | 'DIET_CONFLICT'
  | 'INVALID_DISH_DATA'
  | 'BUDGET_EXCEEDED'
  | 'ETA_EXCEEDED'
  | 'FILTER_MISMATCH'

export async function browse(
  user: Account,
  f: Filters,
  mode: 'restaurants' | 'dishes' | 'menu' | 'detail',
  id?: string,
  exclusions?: Set<Exclusion>,
) {
  const rules = policy(user, { diet: f.diet, allergens: f.excludeAllergens })
  const places = await Restaurant.find({
    city: user.location.city,
    ...(id ? { id } : { is_open: true }),
  })
    .select(
      'id name city cuisine is_open open_hours rating price_band lat lng -_id',
    )
    .lean()
  if (id && !places.length) throw new CommerceError(404, 'RESTAURANT_NOT_FOUND')
  const dishes = await Dish.find({
    restaurant_id: { $in: places.map((r) => r.id) },
  })
    .select(
      'id name restaurant_id veg_type jain_friendly allergens price prep_minutes spice_level rating -_id',
    )
    .lean()
  const menus = places.map((r) => {
    const trip = travel(user.location, r)
    const restaurant = {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      is_open: r.is_open,
      open_hours: r.open_hours,
      rating: r.rating,
      price_band: r.price_band,
      ...trip,
    }
    const items = dishes
      .filter((d) => d.restaurant_id === r.id)
      .map((d) => ({ ...d, etaMinutes: d.prep_minutes + trip.travelMinutes }))
      .filter(
        (d) =>
          (!f.cuisine || r.cuisine.toLowerCase() === f.cuisine) &&
          (!f.dishName || d.name.toLowerCase().includes(f.dishName)) &&
          (!f.restaurantName ||
            (/\d$/.test(f.restaurantName)
              ? r.name.toLowerCase() === f.restaurantName
              : r.name.toLowerCase().includes(f.restaurantName))) &&
          (!f.q ||
            [d.name, r.name, r.cuisine].some((s) =>
              s.toLowerCase().includes(f.q!),
            )),
      )
      .filter((d) => {
        let reason: Exclusion | null = conflict(rules, d)
        if (!reason) {
          if (d.price > Math.min(rules.maxTotal, f.maxPrice ?? Infinity))
            reason = 'BUDGET_EXCEEDED'
          else if (d.etaMinutes > (f.maxEta ?? Infinity))
            reason = 'ETA_EXCEEDED'
          else if (
            (f.veg === 'true' && d.veg_type !== 'veg') ||
            d.price < (f.minPrice ?? 0) ||
            (mode === 'restaurants' ? r.rating : d.rating) <
              (f.minRating ?? 0) ||
            d.spice_level < (f.minSpice ?? 0) ||
            d.spice_level > (f.maxSpice ?? 5)
          )
            reason = 'FILTER_MISMATCH'
        }
        if (reason) exclusions?.add(reason)
        return !reason
      })
      .sort((a, b) => b.rating - a.rating || a.price - b.price)
    return { restaurant, items }
  })
  if (mode === 'menu') return menus[0]!
  if (mode === 'detail') return menus[0]!.restaurant
  if (mode === 'dishes')
    return menus
      .flatMap((m) =>
        m.items.map((d) => ({ ...d, restaurantName: m.restaurant.name })),
      )
      .sort((a, b) => b.rating - a.rating || a.etaMinutes - b.etaMinutes)
  return menus
    .filter((m) => m.items.length)
    .map(({ restaurant, items }) => ({
      ...restaurant,
      minPrice: Math.min(...items.map((d) => d.price)),
      etaMinutes: Math.min(...items.map((d) => d.etaMinutes)),
      matchingDishes: items.length,
    }))
    .sort((a, b) => b.rating - a.rating || a.etaMinutes - b.etaMinutes)
}
