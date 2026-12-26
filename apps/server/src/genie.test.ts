import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import { once } from 'node:events'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import { createApp } from './app.js'
import { seed } from '../../../packages/database/src/importer.js'
import { load } from '../../../packages/database/src/catalog.js'
import { ground } from './genie/ground.js'
import { mealContext } from './genie/context.js'
import { simulate } from './orders.js'
import {
  User,
  Cart,
  Order,
  Confirmation,
  Session,
} from '../../../packages/database/src/commerce.js'
import { gemini, planSchema, type Plan, type Context } from './genie/gemini.js'

let db: MongoMemoryReplSet, server: Server, base: string
const plans: Record<string, Plan> = {
  'my usual': { action: 'usual' },
  'Do not order anything': { action: 'order', query: 'idli' },
  'Bhai idli dikhao': { action: 'order', query: 'idli' },
  'something nice': {
    action: 'clarify',
    question: 'Which cuisine would you like?',
  },
  two: { action: 'quantity', quantity: 2 },
  'less spicy': { action: 'swap', milder: true },
  spicy: {
    action: 'order',
    minSpice: 4,
    limits: { diet: 'veg', maxTotal: 299, maxEta: 30, allergens: ['peanut'] },
    hinglish: true,
  },
  preview: { action: 'preview' },
  'preview without dairy': { action: 'preview' },
  'show me veg dum biryani': { action: 'order', query: 'veg dum biryani' },
  'order chicken biryani for two': {
    action: 'order',
    query: 'chicken biryani',
    restaurantName: 'Twiggy',
  },
  'order crab masala': { action: 'order', query: 'crab masala' },
  'order vada pav': { action: 'order', query: 'vada pav' },
  'order vegetarian food within 1 minute': { action: 'order' },
  'order 10 paneer butter masala': {
    action: 'order',
    query: 'paneer butter masala',
  },
  track: { action: 'track' },
  cancel: { action: 'cancel' },
  options: { action: 'suggest', query: 'dosa' },
  'show me salads under 500': {
    action: 'suggest',
    query: 'salad',
    limits: { maxTotal: 499 },
  },
  'show me desserts under 200': { action: 'suggest', cuisine: 'Desserts' },
  impossible: { action: 'order', query: 'Prawn Curry' },
}
before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  await mongoose.connect(db.getUri('genie_test'))
  await Promise.all([
    User.init(),
    Cart.init(),
    Order.init(),
    Confirmation.init(),
    Session.init(),
  ])
  await seed()
  server = createApp(async (ctx) => {
    const plan = plans[ctx.message]
    if (!plan) throw Error('Unexpected planner call')
    return { plan }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  base = 'http://127.0.0.1:' + addr.port + '/api/'
})
after(async () => {
  server?.close()
  await mongoose.disconnect()
  await db?.stop()
})
async function session(
  budget = 1000,
  api = base,
  profile: Record<string, unknown> = {},
) {
  const r = await fetch(api + 'eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      city: 'Bengaluru',
      allergens: ['peanut'],
      diet: 'veg',
      budget,
      ...profile,
    }),
  })
  const { token } = await r.json()
  const headers = {
    'Content-Type': 'application/json',
    authorization: 'Bearer ' + token,
  }
  async function send(path: string, body?: object) {
    const res = await fetch(api + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
    })
    const data = await res.json()
    assert.equal(res.status, 200, data.error)
    return data
  }
  return { headers, send, chat: (message: string) => send('chat', { message }) }
}
test('Genie needs authentication, asks one question and does not invent unavailable dishes', async () => {
  assert.equal((await fetch(base + 'chat', { method: 'POST' })).status, 401)
  const a = await session()
  assert.equal(
    (await a.chat('something nice')).text,
    'Which cuisine would you like?',
  )
  assert.match((await a.chat('two')).text, /empty/)
  assert.match((await a.chat('impossible')).text, /find a match/)
  assert.ok((await a.chat('options')).options.length)
  assert.equal((await a.send('cart')).total, 0)
})
test('Hinglish preview via real MCP hides secrets and invalidates pending approval on edits', async () => {
  const a = await session()
  const r = await a.chat('spicy')
  assert.deepEqual(
    r.trace.map((e: { tool: string }) => e.tool),
    ['view_cart', 'search_dishes', 'add_to_cart', 'preview_order'],
  )
  assert.ok(r.preview.total < 300 && r.preview.etaMinutes <= 30)
  assert.match(r.text, /Haan/)
  assert.doesNotMatch(JSON.stringify(r), /confirmationId|Bearer/)
  assert.equal((await a.chat('two')).error, 'BUDGET_EXCEEDED')
  const alternatives = await a.chat('yes')
  assert.deepEqual(
    alternatives.trace.map((e: { tool: string }) => e.tool),
    ['view_cart', 'get_menu'],
  )
  assert.equal((await a.send('cart')).items[0].quantity, 1)
  assert.match((await a.chat('yes')).text, /no active/)
  assert.equal((await a.send('orders')).length, 0)
})
test('a cheaper option replaces the line with both portions and still needs approval', async () => {
  const a = await session(500)
  await a.send('cart/items', { dishId: 'D0001' })
  assert.equal((await a.chat('two')).error, 'BUDGET_EXCEEDED')
  const list = await a.chat('yes')
  assert.ok(list.options.length)
  const result = await a.chat('the first one')
  assert.equal(result.preview.items[0].quantity, 2)
  assert.equal(result.preview.items[0].dishId, list.options[0].id)
  assert.ok(result.preview.total <= 500)
  assert.equal((await a.send('orders')).length, 0)
})
test('multi-turn quantity, milder swap, isolated approval, tracking and cancellation', async () => {
  const a = await session(),
    b = await session()
  await a.send('cart/items', { dishId: 'D0001' })
  assert.equal((await a.chat('two')).preview.total, 686)
  const swapped = await a.chat('less spicy')
  assert.ok(swapped.preview.items[0].spiceLevel < 4)
  assert.equal(swapped.preview.items[0].quantity, 2)
  assert.match((await b.chat('yes')).text, /no active/)
  assert.equal((await a.send('orders')).length, 0)
  assert.equal((await a.chat('yes')).order.status, 'PLACED')
  assert.match((await a.chat('yes')).text, /no active/)
  assert.equal((await a.chat('track')).order.status, 'PLACED')
  assert.match((await a.chat('cancel')).text, /Cancel order/)
  assert.equal((await a.chat('haan')).order.status, 'CANCELLED')
})
test('usual uses the caller’s delivered order and still requires approval', async () => {
  const a = await session()
  const b = await session()
  await a.send('cart/items', { dishId: 'D0005' })
  await a.chat('preview')
  assert.equal((await a.chat('yes')).order.status, 'PLACED')
  await simulate(Date.now() + 91_000)
  const result = await a.chat('my usual')
  assert.equal(result.preview.items[0].dishId, 'D0005')
  assert.equal((await a.send('orders')).length, 1)
  assert.match((await b.chat('my usual')).text, /find a delivered order/)
  assert.equal((await b.send('cart')).total, 0)
})
test('negative reply and two distinct approvals for expensive orders', async () => {
  const a = await session(3000)
  await a.send('cart/items', { dishId: 'D0001', quantity: 6 })
  await a.chat('preview')
  await a.chat('no')
  assert.match((await a.chat('yes')).text, /no active/)
  await a.chat('preview')
  assert.equal((await a.chat('yes')).requiresSecondConfirmation, true)
  assert.equal((await a.send('orders')).length, 0)
  assert.equal((await a.chat('yes')).order.total, 2058)
})
test('dosa searches use a dish query and suggestions leave the cart empty', async () => {
  assert.equal(
    planSchema.safeParse({ action: 'suggest', cuisine: 'Dosa' }).success,
    false,
  )
  const a = await session(299)
  const result = await a.chat('options')
  assert.ok(result.options.length > 0)
  for (const d of result.options) {
    assert.match(d.name, /dosa/i)
    assert.ok(d.price < 300)
  }
  assert.equal((await a.send('cart')).total, 0)
})
test('ordinal selection keeps the exact dessert ID and spending limit', async () => {
  const a = await session()
  const listed = await a.chat('show me desserts under 200')
  assert.equal(listed.options.length, 3)
  const picked = await a.chat('add the second one')
  assert.equal(picked.preview.items[0].dishId, listed.options[1].id)
  assert.equal(picked.preview.constraints.maxTotal, 199)
  assert.equal((await a.send('orders')).length, 0)
})
test('a new dairy exclusion prevents approval of an existing paneer cart', async () => {
  const a = await session(1000, base, { city: 'Delhi', allergens: [] })
  await a.send('cart/items', { dishId: 'D0210' })
  await a.chat('preview')
  assert.equal(
    (await a.chat('preview without dairy')).error,
    'ALLERGEN_CONFLICT',
  )
  assert.equal((await a.chat('preview')).error, 'ALLERGEN_CONFLICT')
  assert.match((await a.chat('yes')).text, /no active/)
  assert.equal((await a.send('orders')).length, 0)
  assert.equal((await a.chat('empty cart')).cart.total, 0)
})
test('Genie explains the actual reason for empty results without offering unsafe dishes', async () => {
  const seafood = await session(1000, base, {
    city: 'Chennai',
    diet: 'nonveg',
    allergens: ['shellfish'],
  })
  assert.match((await seafood.chat('order crab masala')).text, /allergen/)
  const street = await session(1000, base, { city: 'Pune' })
  assert.match((await street.chat('order vada pav')).text, /allergen/)
  const fast = await session(1000, base, { city: 'Mumbai' })
  assert.match(
    (await fast.chat('order vegetarian food within 1 minute')).text,
    /within 1 minute/,
  )
  const group = await session(400, base, { city: 'Delhi' })
  assert.match(
    (await group.chat('order 10 paneer butter masala')).text,
    /budget/,
  )
  for (const a of [seafood, street, fast, group])
    assert.equal((await a.send('cart')).total, 0)
})
test('Mumbai suggestions and Hyderabad checkout remain isolated during concurrent conversations', async () => {
  const a = await session(1000, base, {
    city: 'Mumbai',
    diet: 'veg',
    allergens: [],
  })
  const b = await session(1000, base, {
    city: 'Hyderabad',
    diet: 'nonveg',
    allergens: [],
  })
  const [list, quote] = await Promise.all([
    a.chat('show me veg dum biryani'),
    b.chat('order chicken biryani for two'),
  ])
  assert.ok(list.options.length)
  assert.equal(quote.preview.items[0].quantity, 2)
  assert.equal(quote.preview.delivery.city, 'Hyderabad')
  assert.match((await a.chat('yes')).text, /no active/)
  assert.equal((await b.chat('yes')).order.status, 'PLACED')
  assert.equal((await a.send('orders')).length, 0)
  assert.equal((await b.send('orders')).length, 1)
})
test('SSE reports tool activity and a final message', async () => {
  const a = await session()
  const r = await fetch(base + 'chat', {
    method: 'POST',
    headers: { ...a.headers, accept: 'text/event-stream' },
    body: JSON.stringify({ message: 'spicy' }),
  })
  const stream = await r.text()
  assert.match(
    stream,
    /event: tool_start[\s\S]*event: tool_end[\s\S]*event: text[\s\S]*event: done/,
  )
  assert.doesNotMatch(stream, /confirmationId|Bearer/)
})
const example: Context = {
  message:
    'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',
  city: 'Bengaluru',
  allergens: ['peanut'],
  diet: 'veg',
  budget: 500,
  previous: [],
  cart: [],
}
test('Gemini wire adapter accepts a typed plan and rejects placement instructions', async (t) => {
  const original = process.env.GOOGLE_GENERATIVE_AI_API_KEY
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-only'
  t.after(() => {
    if (original) process.env.GOOGLE_GENERATIVE_AI_API_KEY = original
    else delete process.env.GOOGLE_GENERATIVE_AI_API_KEY
  })
  let args: unknown = plans.spicy
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      assert.equal(body.tools[0].functionDeclarations[0].name, 'plan_turn')
      assert.equal(body.toolConfig.functionCallingConfig.mode, 'ANY')
      return Response.json({
        candidates: [
          {
            content: { parts: [{ functionCall: { name: 'plan_turn', args } }] },
          },
        ],
      })
    },
  )
  assert.deepEqual((await gemini(example)).plan, plans.spicy)
  args = { action: 'place_order' }
  await assert.rejects(gemini(example), /INVALID_PLAN/)
})
test('a simulated planner exercises every base dish name through chat, MCP and persisted cart', async (t) => {
  const data = load()
  const samples = new Map<string, { city: string; restaurant: string }>()
  for (const r of data.restaurants.filter((r) => r.is_open)) {
    for (const d of data.dishes.filter((d) => d.restaurant_id === r.id)) {
      const name = d.name.split(' (')[0]!
      if (!samples.has(name))
        samples.set(name, { city: r.city, restaurant: r.name })
    }
  }
  const local = createApp(async (ctx) => ({
    plan: {
      action: 'order',
      query: ctx.message.split(' from ')[0]!.slice(6),
      restaurantName: ctx.message.split(' from ')[1],
    },
  })).listen(0, '127.0.0.1')
  t.after(() => {
    local.close()
  })
  await once(local, 'listening')
  const addr = local.address()
  assert.ok(addr && typeof addr !== 'string')
  const api = 'http://127.0.0.1:' + addr.port + '/api/'
  assert.ok(samples.size > 40)
  for (const [name, { city, restaurant }] of samples) {
    const a = await session(1000, api, { city, diet: 'nonveg', allergens: [] })
    const response = await a.chat('Order ' + name + ' from ' + restaurant)
    const c = await a.send('cart')
    assert.equal(c.restaurantName, restaurant, name)
    assert.equal(c.items.length, 1)
    assert.ok(
      c.items[0].name.startsWith(name),
      name + ' matched ' + c.items[0].name,
    )
    assert.equal(c.items[0].dishId, response.preview.items[0].dishId)
    assert.ok(
      response.text.includes(c.items[0].name) &&
        response.text.includes('₹' + c.total),
    )
    assert.equal((await a.send('orders')).length, 0)
  }
  t.diagnostic('Distinct dish names tested: ' + samples.size)
})
test('Hinglish limits survive incorrect model guesses', () => {
  const p = ground(
    { action: 'order' },
    'Bhai do idli 600 rupay ke andar 30 min mein moongfali nahi',
  )
  assert.equal(p.quantity, 2)
  assert.equal(p.limits?.maxTotal, 600)
  assert.equal(p.limits?.maxEta, 30)
  assert.deepEqual(p.limits?.allergens, ['peanut'])
  assert.equal(
    ground({ action: 'order' }, 'Bina doodh ke kuch dikhao').action,
    'suggest',
  )
  assert.deepEqual(ground({ action: 'order' }, 'मूंगफली नहीं').limits?.allergens, [
    'peanut',
  ])
  assert.equal(
    ground({ action: 'order' }, 'Do not order anything').action,
    'suggest',
  )
})
test('read-only requests and Hinglish follow-ups preserve checkout consent', async () => {
  const a = await session(1500)
  await a.chat('Do not order anything')
  assert.equal((await a.send('cart')).total, 0)
  const response = await a.chat('Bhai idli dikhao')
  assert.match(response.text, /Kaunsa/)
  assert.equal((await a.send('cart')).total, 0)
  const picked = await a.chat('pehla wala')
  assert.equal(picked.preview.items[0].dishId, response.options[0].id)
  assert.equal((await a.chat('do kar do')).preview.items[0].quantity, 2)
  await a.chat('nahi rehne do')
  assert.match((await a.chat('haan kar do')).text, /no active/)
  assert.equal((await a.send('orders')).length, 0)
})
test('time recommendations work offline and adapt to rain and heat', () => {
  const breakfast = mealContext(8)
  assert.ok(breakfast.score('Idli Sambar') > breakfast.score('Chicken Biryani'))
  assert.equal(breakfast.weather, false)
  assert.ok(
    mealContext(13, { temperature_2m: 35, precipitation: 0 }).score(
      'Fruit Custard',
    ) > 1,
  )
  assert.ok(
    mealContext(19, { temperature_2m: 24, precipitation: 2 }).score(
      'Veg Hakka Noodles',
    ) > 1,
  )
})
test('counts of choices do not become quantities when selecting a dish', () => {
  const plan: Plan = { action: 'suggest', quantity: 3 }
  assert.equal(ground(plan, 'Show me three dessert options').quantity, 1)
  assert.equal(ground(plan, 'Suggest 3 healthy dishes').quantity, 1)
  assert.equal(ground(plan, 'Show me three options for two').quantity, 2)
})

test('explicit user constraints survive incomplete or misleading plans', () => {
  const plan = ground(
    { action: 'suggest', query: 'chicken biryani', restaurantName: 'Twiggy' },
    'Chicken biryani for two under ₹600 in 30 minutes',
  )
  assert.equal(plan.restaurantName, undefined)
  assert.equal(plan.quantity, 2)
  assert.equal(plan.limits?.maxTotal, 599)
  assert.equal(plan.limits?.maxEta, 30)
  const safer = ground(
    { action: 'order', limits: { diet: 'nonveg', allergens: ['gluten'] } },
    'Show me Jain options under ₹1,000 without dairy',
  )
  assert.equal(safer.action, 'suggest')
  assert.deepEqual(safer.limits, {
    diet: 'jain',
    maxTotal: 999,
    allergens: ['dairy', 'gluten'],
  })
  assert.equal(
    ground({ action: 'order' }, 'Something under 20 minutes').limits?.maxTotal,
    undefined,
  )
})
if (process.env.RUN_GEMINI === '1')
  test('live Gemini chat through HTTP MCP and temporary MongoDB', async (t) => {
    const live = createApp().listen(0, '127.0.0.1')
    t.after(() => {
      live.close()
    })
    await once(live, 'listening')
    const addr = live.address()
    assert.ok(addr && typeof addr !== 'string')
    const api = 'http://127.0.0.1:' + addr.port + '/api/'
    async function ask(
      a: Awaited<ReturnType<typeof session>>,
      message: string,
    ) {
      const started = Date.now()
      const r = await a.chat(message)
      console.log(
        JSON.stringify({
          message,
          reply: r.text,
          tools: r.trace.map((x: { tool: string }) => x.tool),
          usage: r.usage,
          ms: Date.now() - started,
        }),
      )
      return r
    }
    await t.test('suggestions without cart changes', async () => {
      const a = await session(500, api)
      const r = await ask(
        a,
        'Just show me vegetarian dosa options under 300 rupees, no peanuts. Do not add or order anything.',
      )
      assert.ok(r.options?.length)
      for (const d of r.options) {
        assert.match(d.name, /dosa/i)
        assert.ok(d.price < 300)
      }
      assert.equal((await a.send('cart')).total, 0)
    })
    await t.test('budget, milder swap and explicit approval', async () => {
      const a = await session(500, api)
      const first = await ask(a, example.message)
      assert.equal(first.preview?.constraints.maxTotal, 299)
      assert.equal(first.preview.constraints.maxEta, 30)
      const dish = first.preview.items[0]
      assert.ok(
        dish.spiceLevel >= 4 &&
          dish.vegType === 'veg' &&
          !dish.allergens.includes('peanut'),
      )
      assert.ok(first.preview.total < 300 && first.preview.etaMinutes <= 30)
      assert.equal((await ask(a, 'Make it two')).error, 'BUDGET_EXCEEDED')
      const cheaper = await ask(a, 'yes')
      assert.deepEqual(
        cheaper.trace.map((e: { tool: string }) => e.tool),
        ['view_cart', 'get_menu'],
      )
      assert.equal(cheaper.order, undefined)
      const swap = await ask(a, 'Swap it for something less spicy')
      assert.ok(swap.preview?.items[0].spiceLevel < dish.spiceLevel)
      assert.equal((await a.send('orders')).length, 0)
      assert.equal(
        (await ask(a, 'Yes, place the order')).order.status,
        'PLACED',
      )
      assert.equal((await a.send('orders')).length, 1)
    })
    await t.test('ambiguous order and Hinglish follow-up', async () => {
      const a = await session(1000, api)
      const q = await ask(a, 'something nice')
      assert.equal(q.text.split('?').length, 2)
      assert.equal((await a.send('cart')).total, 0)
      const h = await ask(
        a,
        'Bhai ek masala dosa mangwa do, peanuts bilkul nahi',
      )
      assert.match(h.preview?.items[0].name, /masala dosa/i)
      assert.ok(!h.preview.items[0].allergens.includes('peanut'))
      assert.equal((await ask(a, 'Make it two')).preview.items[0].quantity, 2)
      await ask(a, 'no')
      assert.equal((await a.send('orders')).length, 0)
    })
  })
