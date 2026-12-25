import { Schema, model } from 'mongoose'
import { allergens, cities, vegTypes } from './catalog.js'

const text = { type: String, required: true } as const
const num = { type: Number, required: true } as const
const restaurant = new Schema(
  {
    id: { ...text, unique: true },
    name: text,
    city: { ...text, enum: cities },
    cuisine: text,
    // Untrusted catalogue prose is excluded from default queries.
    description: { type: String, select: false },
    lat: num,
    lng: num,
    rating: num,
    open_hours: text,
    is_open: { type: Boolean, required: true },
    price_band: num,
  },
  { id: false, strict: 'throw', versionKey: false },
)
restaurant.index({ city: 1, is_open: 1, cuisine: 1 })

const dish = new Schema(
  {
    id: { ...text, unique: true },
    restaurant_id: text,
    name: text,
    veg_type: { ...text, enum: vegTypes },
    jain_friendly: { type: Boolean, required: true },
    spice_level: num,
    allergens: {
      type: [String],
      enum: allergens,
      required: true,
      default: undefined,
    },
    price: num,
    prep_minutes: num,
    rating: num,
  },
  { id: false, strict: 'throw', versionKey: false },
)
dish.index({ restaurant_id: 1, veg_type: 1, price: 1 })

export const Restaurant = model('Restaurant', restaurant)
export const Dish = model('Dish', dish)
