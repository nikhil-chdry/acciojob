import { Router } from 'express'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import { Cart, User } from '../../../packages/database/src/commerce.js'
import { Dish } from '../../../packages/database/src/models.js'
import { editCart, viewCart } from './checkout.js'
import { CommerceError, conflict, policy } from './guardrails.js'

export const groups = Router()
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const live = () => ({ shareUntil: { $gt: new Date() } })
const invitation = z.strictObject({
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
})
groups.use(
  rateLimit({
    limit: 100,
    windowMs: 60000,
    message: { error: 'RATE_LIMITED' },
  }),
)
groups.get('/', async (_req, res) => {
  const cart = await Cart.findOne({ userId: res.locals.user.id, ...live() })
  res.json({ expiresAt: cart?.shareUntil ?? null })
})
groups.post('/', async (_req, res) => {
  const user = res.locals.user
  const summary = await viewCart(user)
  if (!summary.items.length) throw new CommerceError(409, 'EMPTY_CART')
  const code = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + 30 * 60000)
  const cart = await Cart.findOneAndUpdate(
    { userId: user.id },
    { $set: { shareHash: hash(code), shareUntil: expiresAt } },
  )
  if (!cart) throw new CommerceError(409, 'EMPTY_CART')
  res.json({ code, expiresAt })
})
groups.delete('/', async (_req, res) => {
  await Cart.updateOne(
    { userId: res.locals.user.id },
    { $unset: { shareHash: 1, shareUntil: 1 } },
  )
  res.json({ expiresAt: null })
})
async function shared(code: string) {
  const digest = hash(code)
  const cart = await Cart.findOne({ shareHash: digest, ...live() })
  if (!cart) throw new CommerceError(410, 'LINK_EXPIRED')
  return { cart, digest }
}
groups.post('/menu', async (req, res) => {
  const { code } = invitation.parse(req.body)
  const { cart } = await shared(code)
  const owner = await User.findById(cart.userId).orFail()
  const guest = res.locals.user
  const hostRules = policy(owner, cart.toObject().constraints ?? {})
  const guestRules = policy(guest)
  const quote = await viewCart(owner)
  if (!('restaurantName' in quote) || quote.restaurantId !== cart.restaurantId)
    throw new CommerceError(410, 'LINK_EXPIRED')
  const dishes = await Dish.find({ restaurant_id: cart.restaurantId }).lean()
  const items = dishes
    .filter(
      (d) =>
        !conflict(hostRules, d) &&
        !conflict(guestRules, d) &&
        d.price <= guest.budget &&
        quote.total + d.price <= hostRules.maxTotal &&
        Math.max(quote.etaMinutes, d.prep_minutes + quote.travelMinutes) <=
          (hostRules.maxEta ?? Infinity),
    )
    .map(({ id, name, price, allergens, veg_type }) => ({
      id,
      name,
      price,
      allergens,
      veg_type,
    }))
  // Deliberately omit the host's location, session, existing lines and profile.
  res.json({ restaurant: quote.restaurantName, items })
})
groups.post('/items', async (req, res) => {
  const { code, dishId } = invitation
    .extend({ dishId: z.string().regex(/^D\d{4}$/) })
    .parse(req.body)
  const { cart, digest } = await shared(code)
  await editCart(
    String(cart.userId),
    { action: 'add', dishId, quantity: 1 },
    { digest, guestId: res.locals.user.id },
  )
  res.json({ added: true })
})
