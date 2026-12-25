import { z } from 'zod'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { browse, filters, type Exclusion } from '../catalogue.js'
import { editCart, place, preview, viewCart } from '../checkout.js'
import { type Account, constraints, CommerceError } from '../guardrails.js'
import { cancel, history, track } from '../orders.js'
import * as s from './schemas.js'

// browse checks safety, price, delivery, then remaining filters in sequence.
// The last stage reached explains why no otherwise eligible dish survived.
function noMatchReason(excluded: Set<Exclusion>) {
  if (!excluded.size) return 'UNAVAILABLE'
  for (const stage of [
    'FILTER_MISMATCH',
    'ETA_EXCEEDED',
    'BUDGET_EXCEEDED',
  ] as const) {
    if (excluded.has(stage)) return stage
  }
  return excluded.size === 1 ? [...excluded][0] : 'FILTER_MISMATCH'
}

function schema(object: z.ZodObject) {
  return z.toJSONSchema(object, { target: 'draft-7' }) as Tool['inputSchema']
}
function tool<T extends z.ZodObject>(
  name: string,
  description: string,
  input: T,
  output: z.ZodObject,
  run: (user: Account, args: z.output<T>) => Promise<unknown>,
  readOnly = false,
) {
  const definition: Tool = {
    name,
    description,
    inputSchema: schema(input),
    outputSchema: schema(output),
    annotations: {
      readOnlyHint: readOnly,
      openWorldHint: false,
      destructiveHint: !readOnly,
    },
  }
  return {
    definition,
    async execute(user: Account, args: unknown) {
      const parsed = input.safeParse(args)
      if (!parsed.success) throw new CommerceError(400, 'INVALID_INPUT')
      const value = await run(user, parsed.data)
      // Normalize Mongo subdocuments and ISO dates before validating the wire format.
      return output.parse(JSON.parse(JSON.stringify(value)))
    },
  }
}
const none = z.strictObject({})
const { dishId, quantity, restaurantId, orderId, confirmationId } = s
const limits = constraints.optional()
const query = (f: z.infer<typeof s.search>) =>
  filters.parse({
    ...f,
    veg: f.veg?.toString(),
    excludeAllergens: f.excludeAllergens?.length
      ? f.excludeAllergens.join(',')
      : undefined,
  })
const searchHelp =
  'Prices are INR, ETA is minutes, spice is 0–5. Profile limits always apply. Pass extra limits again as constraints on cart writes.'
const entries = [
  tool(
    'search_restaurants',
    'Search open restaurants in the delivery city. minRating applies to restaurants. ' +
      searchHelp,
    s.search,
    s.restaurants,
    async (u, f) => ({ restaurants: await browse(u, query(f), 'restaurants') }),
    true,
  ),
  tool(
    'get_menu',
    'Get eligible dishes for a restaurant ID such as R001. Check is_open before adding. ' +
      searchHelp,
    s.search.extend({ restaurantId }),
    s.menu,
    (u, { restaurantId, ...f }) => browse(u, query(f), 'menu', restaurantId),
    true,
  ),
  tool(
    'search_dishes',
    'Find matching dishes across open restaurants, ranked by rating then ETA. ' +
      searchHelp,
    s.search.extend({
      limit: z.int().min(1).max(50).optional(),
      offset: z.int().nonnegative().optional(),
    }),
    s.dishes,
    async (u, { limit = 10, offset = 0, ...f }) => {
      const excluded = new Set<Exclusion>()
      const results = await browse(u, query(f), 'dishes', undefined, excluded)
      if (!Array.isArray(results)) throw Error('Expected dish list')
      return {
        items: results.slice(offset, offset + limit),
        totalMatches: results.length,
        reason: results.length ? undefined : noMatchReason(excluded),
      }
    },
    true,
  ),
  tool(
    'add_to_cart',
    'Add a dish by ID. Quantity defaults to one and accumulates. Pass request-specific diet, allergens, maxTotal (INR) and maxEta (minutes) in constraints.',
    z.strictObject({
      dishId,
      quantity: quantity.optional(),
      constraints: limits,
    }),
    s.cart,
    (u, args) =>
      editCart(u.id, { action: 'add', ...args, quantity: args.quantity ?? 1 }),
  ),
  tool(
    'view_cart',
    'Read the current cart and total.',
    none,
    s.cart,
    (u) => viewCart(u),
    true,
  ),
  tool(
    'update_cart_item',
    'Set the absolute quantity for an existing dish.',
    z.strictObject({ dishId, quantity, constraints: limits }),
    s.cart,
    (u, args) => editCart(u.id, { action: 'set', ...args }),
  ),
  tool(
    'remove_from_cart',
    'Remove a dish from this cart.',
    z.strictObject({ dishId }),
    s.cart,
    (u, args) => editCart(u.id, { action: 'remove', ...args }),
  ),
  tool(
    'replace_cart_item',
    'Swap a dish at the same restaurant. Keeps restrictions and defaults to the original quantity.',
    z.strictObject({
      dishId,
      replacementId: dishId,
      quantity: quantity.optional(),
      constraints: limits,
    }),
    s.cart,
    (u, args) => editCart(u.id, { action: 'replace', ...args }),
  ),
  tool(
    'clear_cart',
    'Empty the current cart when requested.',
    none,
    s.cart,
    (u) => editCart(u.id, { action: 'clear' }),
  ),
  tool(
    'preview_order',
    'Replace any prior preview. Show the user all items, quantities, total, ETA and delivery address. Wait for explicit approval before placing.',
    z.strictObject({ constraints: limits }),
    s.preview,
    (u, args) => preview(u.id, args.constraints),
  ),
  tool(
    'place_order',
    'Only after explicit approval of the latest preview. If AWAITING_SECOND_CONFIRMATION, show total and ask again. Only after a new approval repeat with the same confirmationId and secondConfirmation true.',
    z.strictObject({
      confirmationId,
      secondConfirmation: z.boolean().optional(),
    }),
    s.placed,
    async (u, args) => {
      const result = await place(
        u.id,
        args.confirmationId,
        args.secondConfirmation ?? false,
      )
      return 'orderId' in result
        ? { ...result, requiresSecondConfirmation: false }
        : { ...result, status: 'AWAITING_SECOND_CONFIRMATION' }
    },
  ),
  tool(
    'track_order',
    'Read status and timeline for your own order.',
    z.strictObject({ orderId }),
    s.order,
    (u, a) => track(u.id, a.orderId),
    true,
  ),
  tool(
    'cancel_order',
    'Cancel the requested order before preparation begins.',
    z.strictObject({ orderId }),
    s.order,
    (u, a) => cancel(u.id, a.orderId),
  ),
  tool(
    'get_order_history',
    'List your most recent orders for repeat suggestions. Recheck current menus before reordering.',
    z.strictObject({ limit: z.int().min(1).max(10).optional() }),
    z.object({ orders: z.array(s.order) }),
    async (u, { limit = 5 }) => ({
      orders: (await history(u.id)).slice(0, limit),
    }),
    true,
  ),
]
export const tools = new Map(entries.map((t) => [t.definition.name, t]))
