import { z } from 'zod'
import {
  cities,
  diets,
  allergens,
} from '../../../packages/database/src/catalog.js'

export const centers = {
  Bengaluru: [12.9716, 77.5946],
  Chennai: [13.0827, 80.2707],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Mumbai: [19.076, 72.8777],
  Pune: [18.5204, 73.8567],
} as const
const fields = {
  city: z.enum(cities),
  diet: z.enum(diets),
  allergens: z
    .array(z.enum(allergens))
    .max(allergens.length)
    .refine((a) => a.length === new Set(a).size),
  budget: z.int().positive(),
}
const delivery = {
  address: z.string().trim().min(1).max(300),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
}
const paired = (a: { lat?: number; lng?: number }) =>
  (a.lat === undefined) === (a.lng === undefined)
export const evaluation = z.strictObject({
  ...fields,
  budget: fields.budget.default(500),
})
export const login = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).email(),
  password: z.string().min(1).max(256),
})
export const signup = login
  .extend({ ...fields, ...delivery, password: login.shape.password.min(12) })
  .refine(paired, 'Provide both lat and lng')
export const patch = z
  .strictObject({ ...fields, ...delivery })
  .partial()
  .refine(paired, 'Provide both lat and lng')
  .refine((p) => Object.keys(p).length > 0, 'Supply at least one field')

export function locationFor({
  city,
  address,
  lat,
  lng,
}: {
  city: keyof typeof centers
  address?: string
  lat?: number
  lng?: number
}) {
  const [defaultLat, defaultLng] = centers[city]
  return { city, address, lat: lat ?? defaultLat, lng: lng ?? defaultLng }
}
