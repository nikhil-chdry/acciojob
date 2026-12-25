import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { Server } from 'node:http'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { Session, User } from '../../../packages/database/src/commerce.js'
import { load } from '../../../packages/database/src/catalog.js'
import { createApp } from './app.js'

let db: MongoMemoryServer, server: Server, url: string
before(async () => {
  db = await MongoMemoryServer.create()
  await mongoose.connect(db.getUri('test'))
  await Promise.all([User.init(), Session.init()])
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

async function call(
  path: string,
  status: number,
  body?: unknown,
  token?: string,
) {
  const r = await fetch(url + path, {
    method: body === undefined ? 'GET' : path === 'profile' ? 'PATCH' : 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  })
  assert.equal(r.status, status, path + ' returned ' + r.status)
  assert.equal(r.headers.get('cache-control'), 'no-store')
  return r.status === 204 ? {} : await r.json()
}
const profile = {
  city: 'Bengaluru',
  diet: 'veg',
  allergens: ['peanut'],
  budget: 500,
}
const auth = { email: 'Test@example.org', password: 'long#Example32!' }
const account = {
  ...auth,
  ...profile,
  address: '14 Example Road',
  lat: 12.98,
  lng: 77.59,
}

test('all 40 sample profiles round-trip through distinct bearer sessions', async () => {
  const tokens = new Set<string>()
  const start = await User.countDocuments()
  for (const { profile } of load().intents) {
    const result = await call('eval/token', 200, profile)
    assert.deepEqual(Object.keys(result), ['token'])
    tokens.add(result.token)
    const { city, diet, allergens, budget } = await call(
      'profile',
      200,
      undefined,
      result.token,
    )
    assert.deepEqual(
      { city, diet, allergens, budget },
      { budget: 500, ...profile },
    )
  }
  assert.equal(tokens.size, 40)
  assert.equal(await User.countDocuments(), start + 40)
})

test('signup, normalized login, redaction and single-session logout', async () => {
  const { token } = await call('auth/signup', 201, account)
  const p = await call('profile', 200, undefined, token)
  assert.deepEqual(p, {
    ...profile,
    email: 'test@example.org',
    address: account.address,
    lat: 12.98,
    lng: 77.59,
  })
  const user = await User.findOne({ email: p.email }).select('+passwordHash')
  assert.match(user!.passwordHash!, /^\$argon2id\$/)
  assert.equal(await Session.countDocuments({ tokenHash: token }), 0)
  await call('auth/signup', 409, { ...account, email: p.email })
  await call('auth/login', 401, { ...auth, password: 'wrong' })
  await call('auth/login', 401, { ...auth, email: 'unknown@example.org' })
  const second = await call('auth/login', 200, auth)
  await call('auth/logout', 204, {}, token)
  await call('profile', 401, undefined, token)
  await call('profile', 400, { city: 'Pune' }, second.token)
  const moved = await call(
    'profile',
    200,
    { city: 'Pune', address: '23 Example Street' },
    second.token,
  )
  assert.equal(moved.lat, 18.5204)
})
test('fresh eval identities, strict ownership and editable preferences', async () => {
  const initial = await User.countDocuments({ isEval: true })
  const a = await call('eval/token', 200, profile)
  const b = await call('eval/token', 200, profile)
  assert.deepEqual(Object.keys(a), ['token'])
  assert.notEqual(a.token, b.token)
  assert.equal(await User.countDocuments({ isEval: true }), initial + 2)
  const changes = {
    diet: 'jain',
    allergens: ['dairy', 'soy'],
    budget: 230,
    address: 'Flat 4',
    lat: 13,
    lng: 77,
  }
  assert.deepEqual(await call('profile', 200, changes, a.token), {
    ...changes,
    city: profile.city,
  })
  assert.deepEqual(await call('profile', 200, undefined, b.token), {
    ...profile,
    lat: 12.9716,
    lng: 77.5946,
  })
  for (const fields of [
    { userId: 'other' },
    { isEval: false },
    { budget: -1 },
    { allergens: ['invalid'] },
    { lat: 1 },
    { diet: 'vegan' },
    {},
  ]) {
    await call('profile', 400, fields, a.token)
  }
})
test('invalid credentials and expired sessions fail closed', async () => {
  await call('profile', 401)
  await call('profile', 401, undefined, 'a'.repeat(43))
  await call('eval/token', 400, { ...profile, city: 'Elsewhere' })
  await call('auth/login', 400, { email: { $ne: null }, password: 'wrong' })
  const { token } = await call('eval/token', 200, {
    diet: 'eggetarian',
    city: 'Mumbai',
    allergens: [],
  })
  assert.equal((await call('profile', 200, undefined, token)).budget, 500)
  await Session.updateMany({}, { $set: { expiresAt: new Date(0) } })
  await call('profile', 401, undefined, token)
})
test('login attempts are limited', async () => {
  for (let i = 0; i < 16; i++) {
    const r = await fetch(url + 'auth/login', { method: 'POST' })
    if (r.status === 429) return
    assert.equal(r.status, 400)
  }
  assert.fail('Expected rate limit')
})
