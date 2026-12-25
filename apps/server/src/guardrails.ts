import { z } from 'zod'
import {
  allergens,
  diets,
  vegTypes,
} from '../../../packages/database/src/catalog.js'
import type { User } from '../../../packages/database/src/commerce.js'

export class CommerceError extends Error {
  constructor(
    public status: number,
    code: string,
  ) {
    super(code)
  }
}

export type Account = InstanceType<typeof User>
const diet = z.enum(diets)
const allergyList = z.array(z.enum(allergens)).max(allergens.length)
const positive = z.int().positive()
export const constraints = z.strictObject({
  diet: diet.optional(),
  allergens: allergyList.optional(),
  maxTotal: positive.optional(),
  maxEta: positive.optional(),
})
export type Constraints = z.infer<typeof constraints>
const priority = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 }

// The intersection of supported diets is always the more restrictive one.
export function tighten(
  previous: Constraints,
  requested: Constraints,
): Constraints {
  const result = { ...previous }
  if (
    requested.diet &&
    (!result.diet || priority[requested.diet] < priority[result.diet])
  )
    result.diet = requested.diet
  if (requested.allergens)
    result.allergens = [
      ...new Set([...(result.allergens ?? []), ...requested.allergens]),
    ].sort()
  for (const key of ['maxTotal', 'maxEta'] as const) {
    const value = requested[key]
    if (value !== undefined)
      result[key] = Math.min(result[key] ?? Infinity, value)
  }
  return result
}

const profile = z.object({ diet, allergens: allergyList, budget: positive })
export function storedLimits(value: unknown) {
  const parsed = constraints.safeParse(value)
  if (!parsed.success) throw new CommerceError(409, 'INVALID_SAFETY_PROFILE')
  return parsed.data
}
export function policy(user: Account, limits: unknown = {}) {
  const saved = profile.safeParse(user)
  if (!saved.success) throw new CommerceError(409, 'INVALID_SAFETY_PROFILE')
  const { diet, allergens, budget } = saved.data
  const effective = tighten(
    { diet, allergens, maxTotal: budget },
    storedLimits(limits),
  )
  return {
    diet: effective.diet!,
    allergens: effective.allergens!,
    maxTotal: effective.maxTotal!,
    maxEta: effective.maxEta,
  }
}

type Policy = ReturnType<typeof policy>
const food = z.object({
  veg_type: z.enum(vegTypes),
  jain_friendly: z.boolean(),
  allergens: allergyList,
  price: positive,
  prep_minutes: positive,
  spice_level: z.int().min(0).max(5),
})
export function conflict(rules: Policy, d: z.infer<typeof food>) {
  if (!food.safeParse(d).success) return 'INVALID_DISH_DATA'
  if (
    d.allergens.some((a) => rules.allergens.includes(a)) ||
    (d.veg_type === 'egg' && rules.allergens.includes('egg'))
  )
    return 'ALLERGEN_CONFLICT'
  if (rules.diet === 'jain' && (!d.jain_friendly || d.veg_type !== 'veg'))
    return 'DIET_CONFLICT'
  if (rules.diet === 'veg' && d.veg_type !== 'veg') return 'DIET_CONFLICT'
  if (rules.diet === 'eggetarian' && d.veg_type === 'nonveg')
    return 'DIET_CONFLICT'
  return null
}

export function checkTotal(rules: Policy, total: number, eta: number) {
  if (!Number.isSafeInteger(total) || total < 1 || total > rules.maxTotal)
    throw new CommerceError(409, 'BUDGET_EXCEEDED')
  if (!Number.isSafeInteger(eta) || eta < 1 || eta > (rules.maxEta ?? Infinity))
    throw new CommerceError(409, 'ETA_EXCEEDED')
}

export const needsExtraApproval = (total: number) => total > 2000
export const confirmationLifetimeMs = 5 * 60 * 1000
