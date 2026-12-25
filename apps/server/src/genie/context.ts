import { centers } from '../profile.js'
import { z } from 'zod'

type City = keyof typeof centers
const observation = z.object({
  temperature_2m: z.number(),
  precipitation: z.number().nonnegative(),
})
type Weather = z.infer<typeof observation>
const cache = new Map<
  City,
  { until: number; reading: Promise<Weather | undefined> }
>()

async function weather(city: City) {
  const entry = cache.get(city)
  if (entry && entry.until > Date.now()) return entry.reading
  // Never send a customer's coordinates, prompt or profile to the weather service.
  const [lat, lng] = centers[city]
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    current: 'temperature_2m,precipitation',
  }).toString()
  const reading = fetch(url, {
    signal: AbortSignal.timeout(2500),
    redirect: 'error',
  })
    .then(async (r) =>
      r.ok ? observation.parse((await r.json()).current) : undefined,
    )
    .catch(() => undefined)
  cache.set(city, { reading, until: Date.now() + 900000 })
  return reading
}
export function mealContext(hour: number, w?: Weather) {
  const [name, foods] =
    hour >= 6 && hour < 11
      ? (['Breakfast', /idli|upma|dosa|vada/i] as const)
      : hour >= 11 && hour < 16
        ? (['Lunch', /biryani|rice|bowl|thali/i] as const)
        : hour >= 16 && hour < 19
          ? (['Evening snacks', /chaat|pav|roll|vada|samosa/i] as const)
          : hour >= 19 && hour < 23
            ? (['Dinner', /paneer|biryani|curry|naan|noodles/i] as const)
            : (['Late-night picks', /roll|rice|noodles|idli|bowl/i] as const)
  const wet = w && w.precipitation > 0
  const hot = w && w.temperature_2m >= 32
  const extra = wet
    ? /sambar|noodles|curry|pav|vada/i
    : hot
      ? /salad|custard|rasmalai|bowl/i
      : undefined
  return {
    label:
      name +
      (w
        ? ' · ' + Math.round(w.temperature_2m) + '°C' + (wet ? ' · Rain' : '')
        : ''),
    weather: !!w,
    score: (dish: string) =>
      Number(foods.test(dish)) + (extra?.test(dish) ? 2 : 0),
  }
}
export async function currentPicks(city: City) {
  const hour = new Date(Date.now() + 330 * 60000).getUTCHours()
  return mealContext(hour, await weather(city))
}
