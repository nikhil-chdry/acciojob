import { Router } from 'express'
import { groups } from './groups.js'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { authorize } from './auth.js'
import { constraints } from './guardrails.js'
import { browse, filters } from './catalogue.js'
import { editCart, viewCart, preview, place } from './checkout.js'
import { track, history, cancel } from './orders.js'

const dishId = z.string().regex(/^D\d{4}$/)
const restaurantId = z.string().regex(/^R\d{3}$/)
const orderId = z.string().regex(/^[a-f0-9]{24}$/)
const quantity = z.int().min(1).max(100)
const add = z.strictObject({
  dishId,
  quantity: quantity.default(1),
  constraints: constraints.optional(),
})
const payment = z.strictObject({
  confirmationId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  secondConfirmation: z.boolean().default(false),
})
export const commerce = Router()
commerce.use(authorize)
commerce.use('/group', groups)
commerce.get('/restaurants', async (req, res) => {
  res.json(
    await browse(res.locals.user, filters.parse(req.query), 'restaurants'),
  )
})
commerce.get('/restaurants/:id', async (req, res) => {
  res.json(
    await browse(
      res.locals.user,
      {},
      'detail',
      restaurantId.parse(req.params.id),
    ),
  )
})
commerce.get('/restaurants/:id/menu', async (req, res) => {
  res.json(
    await browse(
      res.locals.user,
      filters.parse(req.query),
      'menu',
      restaurantId.parse(req.params.id),
    ),
  )
})
commerce.get('/dishes/search', async (req, res) => {
  res.json(await browse(res.locals.user, filters.parse(req.query), 'dishes'))
})
commerce.get('/cart', async (_req, res) => {
  res.json(await viewCart(res.locals.user))
})
commerce.post('/cart/items', async (req, res) => {
  res.json(
    await editCart(res.locals.user.id, {
      action: 'add',
      ...add.parse(req.body),
    }),
  )
})
commerce.patch('/cart/items/:id', async (req, res) => {
  res.json(
    await editCart(res.locals.user.id, {
      action: 'set',
      dishId: dishId.parse(req.params.id),
      ...z
        .strictObject({ quantity, constraints: constraints.optional() })
        .parse(req.body),
    }),
  )
})
commerce.delete('/cart/items/:id', async (req, res) => {
  res.json(
    await editCart(res.locals.user.id, {
      action: 'remove',
      dishId: dishId.parse(req.params.id),
    }),
  )
})
commerce.delete('/cart', async (_req, res) => {
  res.json(await editCart(res.locals.user.id, { action: 'clear' }))
})
commerce.post('/orders/preview', async (_req, res) => {
  res.json(await preview(res.locals.user.id))
})
commerce.post('/orders', async (req, res) => {
  const { confirmationId, secondConfirmation } = payment.parse(req.body)
  const result = await place(
    res.locals.user.id,
    confirmationId,
    secondConfirmation,
  )
  res.status('orderId' in result ? 201 : 202).json(result)
})
commerce.get('/orders', async (_req, res) => {
  res.json(await history(res.locals.user.id))
})
commerce.get('/orders/:id', async (req, res) => {
  res.json(await track(res.locals.user.id, orderId.parse(req.params.id)))
})
commerce.get('/orders/:id/events', async (req, res) => {
  const id = orderId.parse(req.params.id)
  const read = () => track(res.locals.user.id, id)
  let order = await read()
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  // The simulator finishes in 90 seconds. Bound the lifetime of each subscription.
  const deadline = Date.now() + 105000
  let previous = ''
  try {
    while (!res.destroyed && Date.now() < deadline) {
      if (order.status !== previous) {
        previous = order.status
        res.write('data: ' + JSON.stringify({ status: previous }) + '\n\n')
      }
      if (previous === 'DELIVERED' || previous === 'CANCELLED') break
      await wait(3000)
      if (res.destroyed) break
      order = await read()
    }
  } finally {
    res.end()
  }
})
commerce.post('/orders/:id/cancel', async (req, res) => {
  res.json(await cancel(res.locals.user.id, orderId.parse(req.params.id)))
})
