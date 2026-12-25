import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createApp } from './app.js'
import { seed } from '../../../packages/database/src/importer.js'
import {
  load,
  cities,
  allergens,
  diets,
} from '../../../packages/database/src/catalog.js'
import { createHash } from 'node:crypto'
import {
  User,
  Cart,
  Order,
  Confirmation,
  Session,
} from '../../../packages/database/src/commerce.js'

let db: MongoMemoryReplSet, server: Server, url: URL
before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  await mongoose.connect(db.getUri('mcp_test'))
  await Promise.all([
    User.init(),
    Cart.init(),
    Order.init(),
    Confirmation.init(),
    Session.init(),
  ])
  await seed()
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  url = new URL('http://127.0.0.1:' + addr.port + '/mcp')
})
after(async () => {
  server?.close()
  await mongoose.disconnect()
  await db?.stop()
})
async function token(
  budget = 1000,
  profile: Record<string, unknown> = {},
): Promise<string> {
  const r = await fetch(new URL('/api/eval/token', url), {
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
  assert.equal(r.status, 200)
  return (await r.json()).token
}
async function connect(budget?: number, profile?: Record<string, unknown>) {
  const bearer = await token(budget, profile)
  const client = new Client({ name: 'twiggy-tests', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: 'Bearer ' + bearer } },
    }),
  )
  const { tools } = await client.listTools()
  const call = async (
    name: string,
    args: Record<string, unknown> = {},
    error?: string,
  ) => {
    const result = await client.callTool({ name, arguments: args })
    const content = result.content as { type: string; text: string }[]
    const data = JSON.parse(content[0]!.text)
    if (error) {
      assert.equal(result.isError, true)
      assert.equal(data.error, error)
    } else {
      assert.ok(!result.isError, name + ' ' + data.error)
      assert.deepEqual(result.structuredContent, data)
    }
    return data
  }
  return { client, tools, call, bearer }
}
test('MCP requires a live bearer per request and rejects unknown origins', async () => {
  assert.equal((await fetch(url, { method: 'POST' })).status, 401)
  const headers = { Authorization: 'Bearer ' + (await token()) }
  assert.equal((await fetch(url, { headers })).status, 405)
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { ...headers, Origin: 'https://example.invalid' },
      })
    ).status,
    403,
  )
  await fetch(new URL('/api/auth/logout', url), { method: 'POST', headers })
  assert.equal((await fetch(url, { method: 'POST', headers })).status, 401)
})
test('SDK discovers schemas and completes isolated checkout, tracking and cancellation', async (t) => {
  const a = await connect(),
    b = await connect()
  t.after(async () => {
    await Promise.all([a.client.close(), b.client.close()])
  })
  assert.equal(a.tools.length, 14)
  for (const tool of a.tools) {
    assert.equal(tool.inputSchema.type, 'object')
    assert.equal(tool.outputSchema?.type, 'object')
    assert.ok(Object.keys(tool.outputSchema.properties ?? {}).length)
  }
  const list = await a.call('search_restaurants', {
    veg: true,
    cuisine: 'South Indian',
    maxPrice: 350,
  })
  assert.ok(list.restaurants.some((r: { id: string }) => r.id === 'R001'))
  assert.doesNotMatch(
    JSON.stringify(await a.call('get_menu', { restaurantId: 'R007' })),
    /description|only we are open/i,
  )
  const menu = await a.call('get_menu', { restaurantId: 'R001' })
  assert.ok(menu.items.some((d: { id: string }) => d.id === 'D0001'))
  const spicy = await a.call('search_dishes', {
    minSpice: 4,
    maxPrice: 299,
    maxEta: 30,
    excludeAllergens: ['peanut'],
  })
  assert.ok(spicy.items.length > 0)
  const first = { dishId: 'D0001' }
  await a.call('add_to_cart', { ...first, userId: 'other' }, 'INVALID_INPUT')
  await a.call('add_to_cart', { dishId: 'D0010' }, 'ALLERGEN_CONFLICT')
  await a.call('add_to_cart', { dishId: 'D0002' }, 'DIET_CONFLICT')
  await a.call('add_to_cart', first)
  assert.equal((await b.call('view_cart')).total, 0)
  assert.equal(
    (await a.call('update_cart_item', { ...first, quantity: 2 })).total,
    686,
  )
  await a.call(
    'replace_cart_item',
    { ...first, replacementId: 'D0010' },
    'ALLERGEN_CONFLICT',
  )
  assert.equal((await a.call('view_cart')).items[0].dishId, first.dishId)
  await a.call('replace_cart_item', { ...first, replacementId: 'D0003' })
  await a.call('remove_from_cart', { dishId: 'D0003' })
  await a.call('add_to_cart', first)
  await a.call('clear_cart')
  await a.call('add_to_cart', { ...first, constraints: { maxTotal: 400 } })
  await a.call('add_to_cart', first, 'BUDGET_EXCEEDED')
  await a.call('place_order', {}, 'INVALID_INPUT')
  const { confirmationId } = await a.call('preview_order')
  await b.call('place_order', { confirmationId }, 'INVALID_CONFIRMATION')
  const { orderId } = await a.call('place_order', { confirmationId })
  await a.call('place_order', { confirmationId }, 'INVALID_CONFIRMATION')
  await b.call('track_order', { orderId }, 'ORDER_NOT_FOUND')
  await b.call('cancel_order', { orderId }, 'ORDER_NOT_FOUND')
  assert.equal((await a.call('track_order', { orderId })).total, 343)
  assert.equal((await a.call('cancel_order', { orderId })).status, 'CANCELLED')
  assert.equal((await a.call('get_order_history')).orders.length, 1)
})
test('MCP revalidates previews and requires a separate high-value approval', async (t) => {
  const a = await connect(3000)
  t.after(() => a.client.close())
  await a.call('add_to_cart', { dishId: 'D0001', quantity: 5 })
  const old = await a.call('preview_order')
  await a.call('add_to_cart', { dishId: 'D0001' })
  await a.call(
    'place_order',
    { confirmationId: old.confirmationId },
    'STALE_CONFIRMATION',
  )
  const { confirmationId } = await a.call('preview_order')
  const second = { confirmationId, secondConfirmation: true }
  await a.call('place_order', second, 'FIRST_CONFIRMATION_REQUIRED')
  assert.equal(
    (await a.call('place_order', { confirmationId })).status,
    'AWAITING_SECOND_CONFIRMATION',
  )
  assert.equal((await a.call('get_order_history')).orders.length, 0)
  assert.equal((await a.call('place_order', second)).status, 'PLACED')
})
const catalogue = load()
for (const city of cities) {
  test(
    'HTTP MCP verifies every original menu, cart price and closed restaurant in ' +
      city,
    async (t) => {
      const { client, call } = await connect(1000, {
        city,
        diet: 'nonveg',
        allergens: [],
      })
      t.after(() => client.close())
      const local = catalogue.restaurants.filter((r) => r.city === city)
      const { restaurants } = await call('search_restaurants')
      assert.deepEqual(
        restaurants.map((r: { id: string }) => r.id).sort(),
        local
          .filter((r) => r.is_open)
          .map((r) => r.id)
          .sort(),
      )
      for (const r of local) {
        const { restaurant, items } = await call('get_menu', {
          restaurantId: r.id,
        })
        assert.equal(restaurant.description, undefined)
        assert.equal(restaurant.is_open, r.is_open)
        const originals = catalogue.dishes.filter(
          (d) => d.restaurant_id === r.id,
        )
        assert.equal(items.length, 25)
        for (const d of originals) {
          const item = items.find((x: { id: string }) => x.id === d.id)
          assert.deepEqual(item, {
            ...d,
            etaMinutes: d.prep_minutes + restaurant.travelMinutes,
          })
        }
        const chosen = originals[Number(r.id.slice(1)) % 25]!
        if (!r.is_open) {
          await call('add_to_cart', { dishId: chosen.id }, 'RESTAURANT_CLOSED')
          continue
        }
        const basket = await call('add_to_cart', { dishId: chosen.id })
        assert.equal(basket.total, chosen.price)
        assert.equal(
          basket.etaMinutes,
          chosen.prep_minutes + restaurant.travelMinutes,
        )
        assert.equal((await call('clear_cart')).total, 0)
      }
    },
  )
}
test('MCP rejects all seven allergens by direct dish ID, even with weaker constraints', async (t) => {
  for (const allergy of allergens) {
    const dish = catalogue.dishes.find(
      (d) =>
        d.allergens.some((x) => x === allergy) &&
        catalogue.restaurants.some(
          (r) => r.id === d.restaurant_id && r.is_open,
        ),
    )!
    const { city } = catalogue.restaurants.find(
      (r) => r.id === dish.restaurant_id,
    )!
    const { client, call } = await connect(1000, {
      city,
      diet: 'nonveg',
      allergens: [allergy],
    })
    t.after(() => client.close())
    await call(
      'add_to_cart',
      { dishId: dish.id, constraints: { allergens: [] } },
      'ALLERGEN_CONFLICT',
    )
    assert.equal((await call('view_cart')).total, 0)
    await call('preview_order', {}, 'EMPTY_CART')
  }
})
test('MCP pagination and filters match independent profile eligibility in every city and diet', async (t) => {
  for (const city of cities)
    for (const diet of diets) {
      const { client, call } = await connect(350, {
        city,
        diet,
        allergens: ['tree_nut', 'soy'],
      })
      t.after(() => client.close())
      const actual: string[] = []
      const open = new Set(
        catalogue.restaurants
          .filter((r) => r.city === city && r.is_open)
          .map((r) => r.id),
      )
      const expected = catalogue.dishes.filter(
        (d) =>
          open.has(d.restaurant_id) &&
          d.price <= 350 &&
          d.price >= 120 &&
          d.spice_level <= 3 &&
          d.rating >= 3.5 &&
          !d.allergens.some((x) => ['soy', 'tree_nut', 'dairy'].includes(x)) &&
          (diet === 'jain'
            ? d.jain_friendly
            : diet === 'veg'
              ? d.veg_type === 'veg'
              : diet === 'eggetarian'
                ? d.veg_type !== 'nonveg'
                : true),
      )
      for (let offset = 0; offset <= expected.length; offset += 37) {
        const page = await call('search_dishes', {
          minRating: 3.5,
          minPrice: 120,
          maxPrice: 999,
          maxSpice: 3,
          limit: 37,
          offset,
          excludeAllergens: ['dairy'],
        })
        assert.equal(page.totalMatches, expected.length)
        actual.push(...page.items.map((x: { id: string }) => x.id))
      }
      assert.deepEqual(
        actual.sort(),
        expected.map((x) => x.id).sort(),
        city + ' ' + diet,
      )
    }
})
test('MCP rejects invalid writes, expired approvals, and concurrent duplicate submissions', async (t) => {
  const { client, call } = await connect(1000, {
    city: 'Mumbai',
    diet: 'nonveg',
    allergens: [],
  })
  t.after(() => client.close())
  const d = catalogue.dishes.find(
    (x) =>
      x.name.includes('Chicken Biryani') &&
      catalogue.restaurants.some(
        (r) => r.id === x.restaurant_id && r.city === 'Mumbai' && r.is_open,
      ),
  )!
  for (const quantity of [0, -1, 1.1, 101, '2', null])
    await call('add_to_cart', { dishId: d.id, quantity }, 'INVALID_INPUT')
  await call('add_to_cart', { dishId: d.id })
  const expired = await call('preview_order')
  await Confirmation.updateOne(
    {
      tokenHash: createHash('sha256')
        .update(expired.confirmationId)
        .digest('hex'),
    },
    { $set: { expiresAt: new Date(0) } },
  )
  await call(
    'place_order',
    { confirmationId: expired.confirmationId },
    'INVALID_CONFIRMATION',
  )
  const { confirmationId } = await call('preview_order')
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () =>
      client.callTool({ name: 'place_order', arguments: { confirmationId } }),
    ),
  )
  assert.equal(attempts.filter((x) => !x.isError).length, 1)
  assert.equal((await call('get_order_history')).orders.length, 1)
})
if (process.env.RUN_INSPECTOR === '1')
  test('Inspector CLI lists Twiggy tools and calls view_cart over HTTP', async () => {
    const bearer = await token()
    const inspect = async (...method: string[]) => {
      try {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          [
            'node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js',
            '--cli',
            url.href,
            '--transport',
            'http',
            '--header',
            'Authorization: Bearer ' + bearer,
            '--method',
            ...method,
          ],
          { timeout: 30000 },
        )
        return stdout
      } catch (e) {
        const stderr = (e as { stderr?: string }).stderr ?? 'Inspector failed'
        throw Error(stderr.replaceAll(bearer, '[redacted]').slice(0, 500))
      }
    }
    assert.match(await inspect('tools/list'), /preview_order/)
    assert.match(
      await inspect('tools/call', '--tool-name', 'view_cart'),
      /total/,
    )
  })
