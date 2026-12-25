import { randomBytes, createHash } from 'node:crypto'
import mongoose from 'mongoose'
import {
  Cart,
  Confirmation,
  Order,
  User,
} from '../../../packages/database/src/commerce.js'
import { Dish, Restaurant } from '../../../packages/database/src/models.js'
import { travel } from './catalogue.js'
import {
  type Account,
  type Constraints,
  CommerceError,
  conflict,
  policy,
  checkTotal,
  tighten,
  needsExtraApproval,
  confirmationLifetimeMs,
  storedLimits,
} from './guardrails.js'

mongoose.set('transactionAsyncLocalStorage', true)
type Basket = InstanceType<typeof Cart>
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const empty = { items: [], total: 0, etaMinutes: 0 }
const error = (code: string): never => {
  throw new CommerceError(409, code)
}

// Serialize profile changes and cart writes with checkout on the same user.
function atomic<T>(userId: string, run: (u: Account) => Promise<T>) {
  return mongoose.connection.transaction(async () => {
    const user = await User.findByIdAndUpdate(
      userId,
      { $inc: { commerceRevision: 1 } },
      { returnDocument: 'after', timestamps: false },
    ).orFail()
    return run(user)
  })
}

async function quote(user: Account, cart: Basket) {
  const rules = policy(user, cart.toObject().constraints ?? {})
  const restaurant = await Restaurant.findOne({
    id: cart.restaurantId,
    city: user.location.city,
  }).lean()
  if (!restaurant) throw new CommerceError(409, 'OUTSIDE_DELIVERY_CITY')
  if (restaurant.is_open !== true) error('RESTAURANT_CLOSED')
  const menu = await Dish.find({
    restaurant_id: restaurant.id,
    id: { $in: cart.items.map((i) => i.dishId) },
  }).lean()
  const items = cart.items.map(({ dishId, quantity }) => {
    const d = menu.find((d) => d.id === dishId)
    if (!d) throw new CommerceError(409, 'DISH_UNAVAILABLE')
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100)
      error('QUANTITY_LIMIT')
    const problem = conflict(rules, d)
    if (problem) error(problem)
    return {
      dishId,
      quantity,
      name: d.name,
      unitPrice: d.price,
      subtotal: d.price * quantity,
      prepMinutes: d.prep_minutes,
      allergens: d.allergens,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
    }
  })
  const total = items.reduce((n, item) => n + item.subtotal, 0)
  const trip = travel(user.location, restaurant)
  const etaMinutes =
    trip.travelMinutes + Math.max(...items.map((i) => i.prepMinutes))
  checkTotal(rules, total, etaMinutes)
  return {
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    items,
    total,
    ...trip,
    etaMinutes,
    constraints: rules,
  }
}

export async function viewCart(user: Account) {
  const cart = await Cart.findOne({ userId: user.id })
  return cart ? quote(user, cart) : empty
}

type Edit =
  | {
      action: 'add' | 'set'
      dishId: string
      quantity: number
      constraints?: Constraints
    }
  | { action: 'remove'; dishId: string }
  | {
      action: 'replace'
      dishId: string
      replacementId: string
      quantity?: number
      constraints?: Constraints
    }
  | { action: 'clear' }
export function editCart(
  userId: string,
  edit: Edit,
  invite?: { digest: string; guestId: string },
) {
  return atomic(userId, async (user) => {
    if (edit.action === 'clear') {
      await Cart.deleteOne({ userId })
      return empty
    }
    let cart = await Cart.findOne({ userId })
    if (invite) {
      // Validate again under the same transaction as the write. A revoked or
      // checked-out link must never recreate the host's cart.
      if (
        edit.action !== 'add' ||
        !cart ||
        !(await Cart.exists({
          _id: cart.id,
          shareHash: invite.digest,
          shareUntil: { $gt: new Date() },
        }))
      )
        throw new CommerceError(410, 'LINK_EXPIRED')
      const guest = await User.findById(invite.guestId).orFail()
      const dish = await Dish.findOne({
        id: edit.dishId,
        restaurant_id: cart.restaurantId,
      }).lean()
      if (!dish) throw new CommerceError(409, 'DISH_UNAVAILABLE')
      const problem = conflict(policy(guest), dish)
      if (problem) error(problem)
      if (dish.price * edit.quantity > guest.budget) error('BUDGET_EXCEEDED')
    }
    if (edit.action === 'add') {
      const dish = await Dish.findOne({ id: edit.dishId }).lean()
      if (!dish) throw new CommerceError(404, 'DISH_NOT_FOUND')
      if (cart && cart.restaurantId !== dish.restaurant_id)
        error('DIFFERENT_RESTAURANT')
      cart ??= new Cart({ userId, restaurantId: dish.restaurant_id, items: [] })
    }
    if (!cart) throw new CommerceError(404, 'ITEM_NOT_FOUND')
    if (edit.action !== 'remove' && edit.constraints) {
      cart.set(
        'constraints',
        tighten(
          storedLimits(cart.toObject().constraints ?? {}),
          edit.constraints,
        ),
      )
    }
    const index = cart.items.findIndex((i) => i.dishId === edit.dishId)
    const line = cart.items[index]
    if (edit.action === 'add' && !line)
      cart.items.push({ dishId: edit.dishId, quantity: edit.quantity })
    else if (!line) throw new CommerceError(404, 'ITEM_NOT_FOUND')
    else if (edit.action === 'remove') cart.items.splice(index, 1)
    else if (edit.action === 'replace') {
      if (cart.items.some((i) => i.dishId === edit.replacementId))
        error('ITEM_ALREADY_PRESENT')
      // quote() verifies that the replacement belongs to this restaurant.
      line.dishId = edit.replacementId
      if (edit.quantity !== undefined) line.quantity = edit.quantity
    } else {
      line.quantity =
        edit.action === 'set' ? edit.quantity : line.quantity + edit.quantity
      if (line.quantity > 100) error('QUANTITY_LIMIT')
    }
    if (!cart.items.length) {
      await cart.deleteOne()
      return empty
    }
    const result = await quote(user, cart)
    await cart.save()
    return result
  })
}

async function snapshot(user: Account, limits?: Constraints) {
  const cart = await Cart.findOne({ userId: user.id })
  if (!cart?.items.length) throw new CommerceError(409, 'EMPTY_CART')
  if (limits && Object.keys(limits).length) {
    cart.set(
      'constraints',
      tighten(storedLimits(cart.toObject().constraints ?? {}), limits),
    )
    await cart.save()
  }
  const summary = {
    ...(await quote(user, cart)),
    delivery: user.toObject().location,
  }
  const snapshotHash = hash(
    JSON.stringify([cart.id, cart.__v, user.__v, summary]),
  )
  return { summary, snapshotHash, cart }
}
export function preview(userId: string, limits?: Constraints) {
  return atomic(userId, async (user) => {
    const { summary, snapshotHash } = await snapshot(user, limits)
    const confirmationId = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + confirmationLifetimeMs)
    // A new preview replaces prior approvals, even if the quote is identical.
    await Confirmation.deleteMany({ userId, consumedAt: null })
    await new Confirmation({
      userId,
      snapshotHash,
      total: summary.total,
      tokenHash: hash(confirmationId),
      expiresAt,
    }).save()
    return {
      ...summary,
      confirmationId,
      expiresAt,
      requiresSecondConfirmation: needsExtraApproval(summary.total),
    }
  })
}

export function place(
  userId: string,
  confirmationId: string,
  secondConfirmation: boolean,
) {
  return atomic(userId, async (user) => {
    const tokenHash = hash(confirmationId)
    const record = await Confirmation.findOne({
      userId,
      tokenHash,
      consumedAt: null,
      expiresAt: { $gt: new Date() },
    })
    if (!record) throw new CommerceError(409, 'INVALID_CONFIRMATION')
    const { summary, snapshotHash, cart } = await snapshot(user)
    if (record.snapshotHash !== snapshotHash) error('STALE_CONFIRMATION')
    if (record.expiresAt.getTime() <= Date.now()) error('INVALID_CONFIRMATION')
    if (needsExtraApproval(summary.total)) {
      if (!record.firstConfirmedAt) {
        if (secondConfirmation) error('FIRST_CONFIRMATION_REQUIRED')
        record.firstConfirmedAt = new Date()
        await record.save()
        return { requiresSecondConfirmation: true, total: summary.total }
      }
      if (!secondConfirmation) error('SECOND_CONFIRMATION_REQUIRED')
    }
    const now = new Date()
    record.consumedAt = now
    await record.save()
    const { restaurantId, total, etaMinutes, items, delivery } = summary
    const order = await new Order({
      userId,
      restaurantId,
      total,
      etaMinutes,
      items,
      delivery,
      confirmationHash: tokenHash,
      events: [{ status: 'PLACED', at: now }],
    }).save()
    await cart.deleteOne()
    return { orderId: order.id, status: order.status, total, etaMinutes }
  })
}
