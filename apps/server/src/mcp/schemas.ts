import { z } from 'zod'
import {
  allergens,
  cities,
  diets,
  vegTypes,
} from '../../../../packages/database/src/catalog.js'
import { constraints } from '../guardrails.js'

export const restaurantId = z.string().regex(/^R\d{3}$/)
export const dishId = z.string().regex(/^D\d{4}$/)
export const orderId = z.string().regex(/^[0-9a-f]{24}$/)
export const confirmationId = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const quantity = z.int().min(1).max(100)
const positive = z.int().positive()
const minutes = z.int().nonnegative()
const rating = z.number().min(0).max(5)
const spice = z.int().min(0).max(5)
const allergies = z.array(z.enum(allergens)).max(allergens.length)
const term = z.string().trim().min(1).max(100).optional()
export const search = z.strictObject({
  q: term,
  dishName: term,
  restaurantName: term,
  cuisine: term,
  veg: z.boolean().optional(),
  diet: z.enum(diets).optional(),
  excludeAllergens: allergies.optional(),
  minPrice: positive.optional(),
  maxPrice: positive.optional(),
  minRating: rating.optional(),
  maxEta: positive.optional(),
  minSpice: spice.optional(),
  maxSpice: spice.optional(),
})
const travel = { distanceKm: z.number().nonnegative(), travelMinutes: minutes }
const restaurant = z.object({
  id: restaurantId,
  name: z.string(),
  city: z.enum(cities),
  cuisine: z.string(),
  is_open: z.boolean(),
  open_hours: z.string(),
  rating,
  price_band: positive,
  ...travel,
})
const dish = z.object({
  id: dishId,
  restaurant_id: restaurantId,
  name: z.string(),
  veg_type: z.enum(vegTypes),
  jain_friendly: z.boolean(),
  spice_level: spice,
  allergens: allergies,
  price: positive,
  prep_minutes: positive,
  rating,
  etaMinutes: positive,
})
export const restaurants = z.object({
  restaurants: z.array(
    restaurant.extend({
      minPrice: positive,
      etaMinutes: positive,
      matchingDishes: positive,
    }),
  ),
})
export const menu = z.object({ restaurant, items: z.array(dish) })
export const dishes = z.object({
  items: z.array(dish.extend({ restaurantName: z.string() })),
  totalMatches: minutes,
  reason: z
    .enum([
      'UNAVAILABLE',
      'DIET_CONFLICT',
      'ALLERGEN_CONFLICT',
      'INVALID_DISH_DATA',
      'BUDGET_EXCEEDED',
      'ETA_EXCEEDED',
      'FILTER_MISMATCH',
    ])
    .optional(),
})
const line = z.object({
  dishId,
  name: z.string(),
  quantity,
  unitPrice: positive,
})
const cartLine = line.extend({
  subtotal: positive,
  prepMinutes: positive,
  allergens: allergies,
  vegType: z.enum(vegTypes),
  jainFriendly: z.boolean(),
  spiceLevel: spice,
})
const quote = z.object({
  restaurantId,
  restaurantName: z.string(),
  items: z.array(cartLine),
  total: positive,
  etaMinutes: positive,
  constraints,
  ...travel,
})
export const cart = quote.partial().extend({
  items: z.array(cartLine),
  total: z.int().nonnegative(),
  etaMinutes: minutes,
})
const delivery = z.object({
  city: z.enum(cities),
  address: z.string().optional(),
  lat: z.number(),
  lng: z.number(),
})
export const preview = quote.extend({
  delivery,
  confirmationId,
  expiresAt: z.iso.datetime(),
  requiresSecondConfirmation: z.boolean(),
})
export const placed = z.object({
  total: positive,
  requiresSecondConfirmation: z.boolean(),
  orderId: orderId.optional(),
  status: z.enum(['PLACED', 'AWAITING_SECOND_CONFIRMATION']),
  etaMinutes: positive.optional(),
})
const status = z.enum([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
])
export const order = z.object({
  orderId,
  restaurantId,
  delivery,
  items: z.array(line),
  total: positive,
  etaMinutes: positive,
  status,
  createdAt: z.iso.datetime(),
  events: z.array(z.object({ at: z.iso.datetime(), status })),
})
