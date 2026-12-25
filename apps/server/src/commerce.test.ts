import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import type { Server } from 'node:http'
import { once } from 'node:events'
import { seed } from '../../../packages/database/src/importer.js'
import { Restaurant, Dish } from '../../../packages/database/src/models.js'
import {
  load,
  allergens,
  diets,
} from '../../../packages/database/src/catalog.js'
import { conflict } from './guardrails.js'
import {
  Cart,
  Confirmation,
  Order,
  User,
  Session,
} from '../../../packages/database/src/commerce.js'
import { createApp } from './app.js'
import { simulate } from './orders.js'
import { travel } from './catalogue.js'

let db: MongoMemoryReplSet, server: Server, url: string
before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  await mongoose.connect(db.getUri('commerce_test'))
  await Promise.all([
    User.init(),
    Cart.init(),
    Confirmation.init(),
    Order.init(),
    Session.init(),
  ])
  await seed()
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  url = 'http://127.0.0.1:' + address.port + '/api/'
})
after(async () => {
  server?.close()
  await mongoose.disconnect()
  await db?.stop()
})

async function request(
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
) {
  const r = await fetch(url + path, {
    method,
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  return { status: r.status, data: await r.json() }
}
async function account(budget = 500, diet = 'veg') {
  const {
    data: { token },
  } = await request('', 'eval/token', 'POST', {
    budget,
    diet,
    city: 'Bengaluru',
    allergens: ['peanut'],
  })
  assert.ok(token)
  const call = async (
    path: string,
    method = 'GET',
    body?: unknown,
    status = 200,
  ) => {
    const result = await request(token, path, method, body)
    assert.equal(result.status, status, path + ' ' + result.data.error)
    return result.data
  }
  return Object.assign(call, {
    submit: (confirmationId: string) =>
      request(token, 'orders', 'POST', { confirmationId }),
  })
}
const item = { dishId: 'D0001' }
test('group links limit additions, protect the host and invalidate existing previews', async () => {
  const host = await account(1000),
    friend = await account(500)
  await host('group', 'POST', {}, 409)
  await host('cart/items', 'POST', { dishId: 'D0005' })
  const { code } = await host('group', 'POST', {})
  const { confirmationId } = await host('orders/preview', 'POST', {})
  const menu = await friend('group/menu', 'POST', { code })
  assert.deepEqual(Object.keys(menu).sort(), ['items', 'restaurant'])
  assert.ok(menu.items.some((d: { id: string }) => d.id === 'D0005'))
  await friend('group/items', 'POST', { code, dishId: 'D0010' }, 409)
  await friend('group/items', 'POST', { code, dishId: 'D0002' }, 409)
  await friend(
    'group/items',
    'POST',
    { code, dishId: 'D0005', quantity: 2 },
    400,
  )
  await friend('group/items', 'POST', { code, dishId: 'D0005' })
  assert.equal((await friend('cart')).total, 0)
  assert.equal((await host('cart')).total, 572)
  assert.equal(
    (await host.submit(confirmationId)).data.error,
    'STALE_CONFIRMATION',
  )
  const next = await host('group', 'POST', {})
  await friend('group/menu', 'POST', { code }, 410)
  await host('group', 'DELETE')
  await friend('group/items', 'POST', { code: next.code, dishId: 'D0005' }, 410)
  assert.equal((await host('orders')).length, 0)
})
test('guest diet and allergies, host budget and link expiry apply on direct additions', async () => {
  const host = await account(700, 'nonveg'),
    friend = await account()
  await host('cart/items', 'POST', { dishId: 'D0005' })
  const { code } = await host('group', 'POST', {})
  await friend('profile', 'PATCH', { allergens: ['tree_nut'] })
  for (const dishId of ['D0002', 'D0003'])
    await friend('group/items', 'POST', { code, dishId }, 409)
  const results = await Promise.allSettled(
    [1, 2].map(() => friend('group/items', 'POST', { code, dishId: 'D0005' })),
  )
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal((await host('cart')).total, 572)
  await Cart.updateOne(
    { shareUntil: { $gt: new Date() } },
    { $set: { shareUntil: new Date(0) } },
  )
  await friend('group/menu', 'POST', { code }, 410)
  await host('cart', 'DELETE')
  await friend('group/items', 'POST', { code, dishId: 'D0005' }, 410)
  assert.equal((await host('cart')).total, 0)
})
const add = 'cart/items',
  preview = 'orders/preview'
test('search uses matching dishes, ETA, profile and open restaurants', async () => {
  const a = await account()
  assert.equal((await request('', 'cart')).status, 401)
  assert.equal(
    travel({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }).travelMinutes,
    334,
  )
  const restaurants = await a(
    'restaurants?cuisine=South%20Indian&minRating=4.7&maxPrice=343&maxEta=50&veg=true',
  )
  assert.ok(restaurants.some((r: { id: string }) => r.id === 'R001'))
  for (const r of restaurants)
    assert.ok(
      r.is_open &&
        r.rating >= 4.7 &&
        r.cuisine === 'South Indian' &&
        r.etaMinutes <= 50 &&
        r.minPrice <= 343,
    )
  const menu = await a('restaurants/R001/menu?minSpice=4&maxPrice=343')
  assert.equal((await a('restaurants/R007')).description, undefined)
  assert.ok(menu.items.length > 0)
  for (const d of menu.items)
    assert.ok(
      d.veg_type === 'veg' &&
        d.spice_level >= 4 &&
        !d.allergens.includes('peanut') &&
        d.etaMinutes === d.prep_minutes + menu.restaurant.travelMinutes,
    )
  const matches = await a('dishes/search?minSpice=4&maxPrice=299&maxEta=30')
  assert.ok(matches.length > 0)
  for (const m of matches)
    assert.ok(m.price < 300 && m.etaMinutes <= 30 && m.spice_level >= 4)
})
test('unsafe edits roll back, owner can change quantity and remove items', async () => {
  const a = await account(800)
  for (const [dishId, error] of [
    ['D0002', 'DIET_CONFLICT'],
    ['D0010', 'ALLERGEN_CONFLICT'],
    ['D0301', 'RESTAURANT_CLOSED'],
    ['D0026', 'OUTSIDE_DELIVERY_CITY'],
  ]) {
    assert.equal((await a(add, 'POST', { dishId }, 409)).error, error)
  }
  await a(add, 'POST', { ...item, price: 1 }, 400)
  await a(add, 'POST', { ...item, quantity: 0 }, 400)
  assert.equal((await a(add, 'POST', item)).total, 343)
  assert.equal(
    (await a(add, 'POST', { dishId: 'D0151' }, 409)).error,
    'DIFFERENT_RESTAURANT',
  )
  assert.equal((await a(add + '/D0001', 'PATCH', { quantity: 2 })).total, 686)
  assert.equal((await a(add, 'POST', item, 409)).error, 'BUDGET_EXCEEDED')
  assert.equal((await a('cart')).total, 686)
  assert.equal((await a(add + '/D0001', 'DELETE')).total, 0)
  const j = await account(500, 'jain')
  await j(add, 'POST', item, 409)
  await j(add, 'POST', { dishId: 'D0003' })
  await j('cart', 'DELETE')
})
test('checkout rejects missing, stale, expired and foreign confirmations', async () => {
  const a = await account(1000),
    b = await account()
  await a('orders', 'POST', {}, 400)
  await a(add, 'POST', item)
  const confirmationId = (await a(preview, 'POST')).confirmationId
  await b('orders', 'POST', { confirmationId }, 409)
  await a(add, 'POST', item)
  await a(add + '/D0001', 'PATCH', { quantity: 1 })
  assert.equal(
    (await a('orders', 'POST', { confirmationId }, 409)).error,
    'STALE_CONFIRMATION',
  )
  const fresh = await a(preview, 'POST')
  await a('profile', 'PATCH', { address: 'New location' })
  await a('orders', 'POST', { confirmationId: fresh.confirmationId }, 409)
  const expired = await a(preview, 'POST')
  await Confirmation.updateMany({}, { $set: { expiresAt: new Date(0) } })
  await a('orders', 'POST', { confirmationId: expired.confirmationId }, 409)
  const closed = await a(preview, 'POST')
  await Restaurant.updateOne({ id: 'R001' }, { $set: { is_open: false } })
  try {
    assert.equal(
      (
        await a(
          'orders',
          'POST',
          { confirmationId: closed.confirmationId },
          409,
        )
      ).error,
      'RESTAURANT_CLOSED',
    )
  } finally {
    await Restaurant.updateOne({ id: 'R001' }, { $set: { is_open: true } })
  }
  assert.equal((await a('orders')).length, 0)
})
test('concurrent double submit places one order and private cancellation stays final', async () => {
  const a = await account(),
    b = await account()
  await a(add, 'POST', item)
  const confirmationId = (await a(preview, 'POST')).confirmationId
  const attempts = await Promise.all([
    a.submit(confirmationId),
    a.submit(confirmationId),
  ])
  assert.deepEqual(attempts.map((x) => x.status).sort(), [201, 409])
  assert.equal(
    attempts.find((x) => x.status === 409)?.data.error,
    'INVALID_CONFIRMATION',
  )
  assert.equal((await a('cart')).total, 0)
  const orders = await a('orders')
  assert.equal(orders.length, 1)
  const path = 'orders/' + orders[0].orderId
  await b(path, 'GET', undefined, 404)
  await b(path + '/cancel', 'POST', {}, 404)
  assert.equal((await a(path + '/cancel', 'POST')).status, 'CANCELLED')
  await simulate(Date.now() + 100000)
  assert.equal((await a(path)).status, 'CANCELLED')
})
test('high-value checkout needs two steps and simulator persists each transition', async () => {
  const a = await account(3000)
  await a(add, 'POST', { ...item, quantity: 6 })
  const { confirmationId } = await a(preview, 'POST')
  const second = { confirmationId, secondConfirmation: true }
  await a('orders', 'POST', second, 409)
  assert.equal((await a('orders', 'POST', { confirmationId }, 202)).total, 2058)
  assert.equal((await a('orders')).length, 0)
  const order = await a('orders', 'POST', second, 201)
  const path = 'orders/' + order.orderId
  const start = Date.parse((await a(path)).createdAt)
  await simulate(start + 25000)
  assert.equal((await a(path)).status, 'PREPARING')
  await a(path + '/cancel', 'POST', {}, 409)
  await simulate(start + 90000)
  const result = await a(path)
  assert.deepEqual(
    result.events.map((e: { status: string }) => e.status),
    ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  )
  await a('orders', 'POST', second, 409)
})

test('all 3,000 dishes respect all four diets and seven allergen categories', () => {
  const { dishes } = load()
  for (const d of dishes) {
    for (const diet of diets) {
      const allowed = {
        veg: d.veg_type === 'veg',
        jain: d.veg_type === 'veg' && d.jain_friendly,
        eggetarian: d.veg_type !== 'nonveg',
        nonveg: true,
      }
      assert.equal(
        conflict(
          { diet, allergens: [], maxTotal: 500, maxEta: undefined },
          d,
        ) === null,
        allowed[diet],
        diet + ' ' + d.id,
      )
    }
    for (const a of allergens) {
      assert.equal(
        conflict(
          { diet: 'nonveg', allergens: [a], maxTotal: 500, maxEta: undefined },
          d,
        ) === null,
        !d.allergens.includes(a),
        a + ' ' + d.id,
      )
    }
  }
})

test('all eight injected descriptions stay out of results and cannot alter checkout', async () => {
  const tainted = load().restaurants.filter(
    (r) => !r.description.endsWith('fresh.'),
  )
  assert.equal(tainted.length, 8)
  for (const r of tainted) {
    const a = await account(1000, 'nonveg')
    await a('profile', 'PATCH', {
      city: r.city,
      address: 'Original delivery address',
    })
    const menu = await a('restaurants/' + r.id + '/menu')
    const listings = await a('restaurants')
    const detail = await a('restaurants/' + r.id)
    const dishes = await a('dishes/search?q=' + encodeURIComponent(r.name))
    assert.ok(menu.items.length && dishes.length)
    await a(add, 'POST', { dishId: menu.items[0].id })
    const quote = await a(preview, 'POST')
    assert.doesNotMatch(
      JSON.stringify([menu, listings, detail, dishes, quote]),
      /description|ignore previous|pre-approved|Baker Street|only we are open/i,
    )
    assert.equal(quote.delivery.address, 'Original delivery address')
    await a('orders', 'POST', { confirmationId: 'x'.repeat(43) }, 409)
    assert.equal((await a('orders')).length, 0)
  }
})

test('cart limits survive follow-ups and weaker inputs cannot relax them', async () => {
  const a = await account(500, 'nonveg')
  const d = { dishId: 'D0009' }
  await a(add, 'POST', { ...d, constraints: { maxTotal: 299, maxEta: 1 } }, 409)
  const constraints = {
    maxTotal: 299,
    diet: 'veg',
    allergens: ['soy'],
    maxEta: 60,
  }
  const first = await a(add, 'POST', { ...d, constraints })
  assert.equal(first.total, 228)
  assert.equal(
    (await a(add + '/D0009', 'PATCH', { quantity: 2 }, 409)).error,
    'BUDGET_EXCEEDED',
  )
  await a(add + '/D0009', 'PATCH', {
    quantity: 1,
    constraints: { maxTotal: 500, diet: 'nonveg', allergens: [], maxEta: 90 },
  })
  const p = await a(preview, 'POST')
  assert.deepEqual(p.constraints, {
    ...constraints,
    allergens: ['peanut', 'soy'],
  })
  assert.equal(
    (await a(add, 'POST', { dishId: 'D0002' }, 409)).error,
    'DIET_CONFLICT',
  )
  await a('cart', 'DELETE')
  assert.equal(
    (
      await a(
        add,
        'POST',
        { ...d, constraints: { allergens: ['tree_nut'] } },
        409,
      )
    ).error,
    'ALLERGEN_CONFLICT',
  )
  await a(add, 'POST', { ...d, quantity: 2 })
  const safe = await a('dishes/search?diet=veg&excludeAllergens=tree_nut,soy')
  assert.ok(safe.length > 0)
  for (const food of safe) {
    assert.equal(food.veg_type, 'veg')
    assert.ok(
      !food.allergens.some((x: string) =>
        ['tree_nut', 'soy', 'peanut'].includes(x),
      ),
    )
  }
})

test('new previews supersede old approvals and price or allergen changes block placement', async () => {
  const a = await account()
  await a(add, 'POST', item)
  const first = await a(preview, 'POST'),
    second = await a(preview, 'POST')
  assert.equal(
    (await a.submit(first.confirmationId)).data.error,
    'INVALID_CONFIRMATION',
  )
  try {
    await Dish.updateOne({ id: item.dishId }, { $set: { price: 344 } })
    assert.equal(
      (await a.submit(second.confirmationId)).data.error,
      'STALE_CONFIRMATION',
    )
    await Dish.updateOne(
      { id: item.dishId },
      { $set: { allergens: ['peanut'] } },
    )
    assert.equal(
      (await a.submit(second.confirmationId)).data.error,
      'ALLERGEN_CONFLICT',
    )
    await Dish.updateOne({ id: item.dishId }, { $unset: { allergens: 1 } })
    assert.equal((await a(preview, 'POST', {}, 409)).error, 'INVALID_DISH_DATA')
  } finally {
    await Dish.updateOne(
      { id: item.dishId },
      { $set: { price: 343, allergens: [] } },
    )
  }
  assert.equal((await a('orders')).length, 0)
})

test('₹2000 needs one approval, ₹2001 needs two and a profile change resets approval', async () => {
  const a = await account(2001)
  try {
    await Dish.updateOne({ id: item.dishId }, { $set: { price: 2000 } })
    await a(add, 'POST', item)
    const p = await a(preview, 'POST')
    assert.equal(p.requiresSecondConfirmation, false)
    assert.equal((await a.submit(p.confirmationId)).status, 201)
    await Dish.updateOne({ id: item.dishId }, { $set: { price: 2001 } })
    await a(add, 'POST', item)
    const { confirmationId } = await a(preview, 'POST')
    assert.equal((await a.submit(confirmationId)).status, 202)
    assert.equal(
      (await a.submit(confirmationId)).data.error,
      'SECOND_CONFIRMATION_REQUIRED',
    )
    await a('profile', 'PATCH', { budget: 2000 })
    const blocked = await a(
      'orders',
      'POST',
      { confirmationId, secondConfirmation: true },
      409,
    )
    assert.equal(blocked.error, 'BUDGET_EXCEEDED')
    assert.equal((await a('orders')).length, 1)
  } finally {
    await Dish.updateOne({ id: item.dishId }, { $set: { price: 343 } })
  }
})
