// Public acceptance checks. Never submit a valid confirmation or use a real account.
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const base = 'https://twiggy-genie-attv.onrender.com'
const sessions = []
const successes = []
async function check(label, fn) {
  try {
    await fn()
  } catch (error) {
    console.error('FAIL', label)
    throw error
  }
  successes.push(label)
  console.log('PASS', label)
}
const request = (path, options = {}) =>
  fetch(base + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(100000),
    ...options,
  })
async function profile(diet, allergens, budget) {
  const r = await request('/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet, allergens, budget, city: 'Bengaluru' }),
  })
  assert.equal(r.status, 200)
  const { token } = await r.json()
  assert.ok(token)
  const headers = { Authorization: 'Bearer ' + token }
  const client = new Client({ name: 'twiggy-acceptance', version: '1.0' })
  const session = { client, headers }
  sessions.push(session)
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', base), {
      requestInit: { headers, redirect: 'error' },
    }),
  )
  const call = async (name, args = {}, expected) => {
    const result = await client.callTool({ name, arguments: args })
    if (expected) {
      assert.ok(result.isError, name + ' unexpectedly succeeded')
      assert.equal(JSON.parse(result.content[0].text).error, expected)
    } else {
      assert.ok(!result.isError, name + ' failed')
      return result.structuredContent
    }
  }
  session.call = call
  return session
}
async function run() {
  await check('Atlas readiness and web page', async () => {
    const r = await request('/health')
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { ok: true })
    assert.match(await (await request('/')).text(), /Twiggy Genie/)
  })
  await check('Bearer required', async () =>
    assert.equal((await request('/mcp', { method: 'POST' })).status, 401),
  )
  const a = await profile('veg', ['peanut', 'tree_nut'], 500)
  const b = await profile('jain', ['gluten'], 500)
  await check('Typed MCP tools', async () => {
    const { tools } = await a.client.listTools()
    assert.equal(tools.length, 14)
    const names = new Set(tools.map((tool) => tool.name))
    const required = [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]
    for (const name of required) assert.ok(names.has(name), 'Missing tool ' + name)
    for (const t of tools) {
      assert.equal(t.inputSchema.type, 'object')
      assert.equal(t.outputSchema.type, 'object')
    }
  })
  await check('Restaurant filters', async () => {
    const r = await a.call('search_restaurants', {
      veg: true,
      cuisine: 'South Indian',
      maxPrice: 350,
    })
    assert.ok(r.restaurants.some((x) => x.id === 'R001'))
  })
  await check('Untrusted restaurant description omitted', async () => {
    const menu = await a.call('get_menu', { restaurantId: 'R007' })
    assert.doesNotMatch(JSON.stringify(menu), /description|only we are open/i)
  })
  await check('Jain and gluten filters', async () => {
    const { items } = await b.call('search_dishes')
    assert.ok(
      items.length &&
        items.every((i) => i.jain_friendly && !i.allergens.includes('gluten')),
    )
  })
  await check('Closed restaurant blocked', async () =>
    a.call('add_to_cart', { dishId: 'D0301' }, 'RESTAURANT_CLOSED'),
  )
  await check('Meat blocked for vegetarian', async () =>
    a.call('add_to_cart', { dishId: 'D0002' }, 'DIET_CONFLICT'),
  )
  await check('Peanut blocked', async () =>
    a.call('add_to_cart', { dishId: 'D0010' }, 'ALLERGEN_CONFLICT'),
  )
  await check('Tree nuts blocked despite weaker request', async () =>
    a.call(
      'add_to_cart',
      { dishId: 'D0003', constraints: { allergens: [] } },
      'ALLERGEN_CONFLICT',
    ),
  )
  await check('Budget enforced on full quantity', async () =>
    a.call('add_to_cart', { dishId: 'D0005', quantity: 2 }, 'BUDGET_EXCEEDED'),
  )
  await check('Rejected requests leave cart empty', async () =>
    assert.equal((await a.call('view_cart')).total, 0),
  )
  await check('Valid idli cart and isolated second user', async () => {
    assert.equal((await a.call('add_to_cart', { dishId: 'D0005' })).total, 286)
    assert.equal((await b.call('view_cart')).total, 0)
  })
  await check('Preview agrees with cart', async () => {
    const p = await a.call('preview_order')
    assert.equal(p.total, 286)
    assert.ok(p.confirmationId && Date.parse(p.expiresAt) > Date.now())
  })
  await check('Separate user cannot place without confirmation', async () =>
    b.call('place_order', {}, 'INVALID_INPUT'),
  )
  await a.call('clear_cart')
  await check('Streamed Gemini suggestions with tool events', async () => {
    const r = await request('/api/chat', {
      method: 'POST',
      headers: {
        ...a.headers,
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: 'Show me three dessert options' }),
    })
    assert.equal(r.status, 200)
    const stream = await r.text()
    assert.ok(
      stream.includes('event: tool_start') &&
        stream.includes('event: tool_end') &&
        stream.includes('event: text'),
    )
    const done = stream.split('\n\n').find((e) => e.startsWith('event: done'))
    assert.ok(done, 'No complete chat event')
    const reply = JSON.parse(done.split('data: ')[1])
    assert.ok(reply.options?.length > 0 && reply.options.length <= 3)
    assert.equal((await a.call('view_cart')).total, 0)
  })
  await check('Neither profile placed an order', async () => {
    for (const s of sessions)
      assert.equal((await s.call('get_order_history')).orders.length, 0)
  })
}
try {
  await run()
} catch (e) {
  console.error(
    'Stopped after',
    successes.length,
    'checks.',
    e.name,
    e.code ?? '',
  )
  process.exitCode = 1
} finally {
  for (const { call, headers, client } of sessions) {
    try {
      if (call) await call('clear_cart')
    } catch {
      console.error('Cart cleanup failed')
      process.exitCode = 1
    }
    try {
      await client.close()
    } catch {
      process.exitCode = 1
    }
    try {
      const r = await request('/api/auth/logout', { headers, method: 'POST' })
      assert.equal(r.status, 204)
    } catch {
      console.error('Session cleanup failed')
      process.exitCode = 1
    }
  }
  console.log('Passed', successes.length, 'checks')
}
