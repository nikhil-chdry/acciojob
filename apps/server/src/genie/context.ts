import { centers } from '../profile.js'
import { z } from 'zod'

type City = keyof typeof centers
const observation = z.object({
  temperature_2m: z.number(),
  precipitation: z.number().nonnegative(),
})
type Weather = z.infer<typeof observation> & {
  source?: 'MET Norway' | 'Open-Meteo'
}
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
  const until = Date.now() + 900000
  const reading: Promise<Weather | undefined> = fetch(url, {
    signal: AbortSignal.timeout(2500),
    redirect: 'error',
  })
    .then(async (r) =>
      r.ok ? observation.parse((await r.json()).current) : undefined,
    )
    .catch(() => undefined)
    .then(async (primary) => {
      if (primary) return primary
      const fallback = new URL(
        'https://api.met.no/weatherapi/locationforecast/2.0/compact',
      )
      fallback.search = new URLSearchParams({
        lat: lat.toFixed(4),
        lon: lng.toFixed(4),
      }).toString()
      const r = await fetch(fallback, {
        headers: {
          'User-Agent':
            'TwiggyGenie/1.0 https://github.com/nikhil-chdry/acciojob',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      if (!r.ok) return undefined
      const expires = Date.parse(r.headers.get('expires') ?? '')
      const current = cache.get(city)
      if (current && expires > current.until) current.until = expires
      const data = (await r.json()).properties.timeseries[0].data
      return {
        ...observation.parse({
          temperature_2m: data.instant.details.air_temperature,
          precipitation: data.next_1_hours.details.precipitation_amount,
        }),
        source: 'MET Norway' as const,
      }
    })
    .catch(() => undefined)
  cache.set(city, { reading, until })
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
        ? ' · ' +
          Math.round(w.temperature_2m) +
          '°C' +
          (wet
            ? w.source === 'MET Norway'
              ? ' · Rain forecast'
              : ' · Rain'
            : '')
        : ''),
    weather: w ? (w.source ?? 'Open-Meteo') : false,
    score: (dish: string) =>
      Number(foods.test(dish)) + (extra?.test(dish) ? 2 : 0),
  }
}
export async function currentPicks(city: City) {
  const hour = new Date(Date.now() + 330 * 60000).getUTCHours()
  return mealContext(hour, await weather(city))
}
