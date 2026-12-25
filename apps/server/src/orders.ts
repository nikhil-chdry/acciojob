import { Order } from '../../../packages/database/src/commerce.js'
import { CommerceError } from './guardrails.js'

const stages = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
]
const offsets = [0, 10000, 25000, 50000, 90000]
type Purchase = InstanceType<typeof Order>
async function advance(order: Purchase, now: number) {
  const current = stages.indexOf(order.status)
  if (current < 0) return order
  const events = []
  for (let i = current + 1; i < stages.length; i++) {
    const at = order.createdAt.getTime() + offsets[i]!
    if (now < at) break
    events.push({ status: stages[i]!, at: new Date(at) })
  }
  if (!events.length) return order
  // Compare the old status so a timer cannot undo a concurrent cancellation.
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status },
    {
      $set: { status: events.at(-1)!.status },
      $push: { events: { $each: events } },
    },
    { returnDocument: 'after' },
  )
  return updated ?? (await Order.findById(order._id).orFail())
}
export async function simulate(now = Date.now()) {
  const active = Order.find({
    status: { $in: stages.slice(0, -1) },
    createdAt: { $lte: new Date(now - offsets[1]!) },
  }).cursor()
  for await (const order of active) await advance(order, now)
}
export function startSimulator() {
  let busy = false
  return setInterval(async () => {
    if (busy) return
    busy = true
    try {
      await simulate()
    } catch {
      console.error('Order simulator failed, retrying on next tick')
    } finally {
      busy = false
    }
  }, 5000)
}
function expose(o: Purchase) {
  const {
    restaurantId,
    delivery,
    items,
    total,
    etaMinutes,
    status,
    createdAt,
  } = o
  return {
    orderId: o.id,
    restaurantId,
    delivery,
    items,
    total,
    etaMinutes,
    status,
    createdAt,
    events: o.events.map(({ at, status }) => ({ at, status })),
  }
}
export async function history(userId: string) {
  const orders = await Order.find({ userId }).sort({ createdAt: -1 }).limit(50)
  return Promise.all(
    orders.map(async (o) => expose(await advance(o, Date.now()))),
  )
}
export async function track(userId: string, id: string) {
  const order = await Order.findOne({ _id: id, userId })
  if (!order) throw new CommerceError(404, 'ORDER_NOT_FOUND')
  return expose(await advance(order, Date.now()))
}
export async function cancel(userId: string, id: string) {
  await track(userId, id)
  const now = new Date()
  const order = await Order.findOneAndUpdate(
    {
      _id: id,
      userId,
      status: { $in: ['PLACED', 'ACCEPTED'] },
      createdAt: { $gt: new Date(now.getTime() - offsets[2]!) },
    },
    {
      $set: { status: 'CANCELLED' },
      $push: { events: { status: 'CANCELLED', at: now } },
    },
    { returnDocument: 'after' },
  )
  if (!order) throw new CommerceError(409, 'TOO_LATE_TO_CANCEL')
  return expose(order)
}
