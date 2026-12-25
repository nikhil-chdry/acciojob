import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
const client = new Client({ name: 'production-check', version: '1.0' })
let child
try {
  child = spawn(process.execPath, ['dist/apps/server/src/index.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      MONGODB_URI: db.getUri('twiggy'),
      GOOGLE_GENERATIVE_AI_API_KEY: '',
      HOST: '127.0.0.1',
      PORT: '0',
      TRUST_PROXY_HOPS: '1',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const output = await Promise.race([
    once(child.stdout, 'data').then(([line]) => String(line)),
    once(child, 'exit').then(() => {
      throw Error('Production startup failed')
    }),
    delay(30000, null, { ref: false }).then(() => {
      throw Error('Startup timed out')
    }),
  ])
  const port = output.match(/listening on 127\.0\.0\.1 (\d+)/)?.[1]
  assert.ok(Number(port) > 0)
  const base = 'http://127.0.0.1:' + port
  const request = (path, opts) => fetch(base + path, opts)
  assert.deepEqual(await (await request('/health')).json(), { ok: true })
  for (const file of [
    '/',
    '/style.css',
    '/app.js',
    '/genie.svg',
    '/fonts/dm-sans-latin-wght-normal.woff2',
  ]) {
    assert.equal((await request(file)).status, 200, file)
  }
  assert.equal((await request('/mcp')).status, 401)
  const r = await request('/api/eval/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '192.0.2.1',
    },
    body: JSON.stringify({
      diet: 'veg',
      allergens: [],
      city: 'Delhi',
      budget: 500,
    }),
  })
  assert.equal(r.status, 200)
  const { token } = await r.json()
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', base), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
  assert.equal((await client.listTools()).tools.length, 14)
  const result = await client.callTool({ name: 'view_cart', arguments: {} })
  assert.equal(result.structuredContent.total, 0)
  console.log(
    'PASS production startup, readiness, web assets, eval auth, 14 MCP tools and empty cart',
  )
} finally {
  await client.close()
  if (child && child.exitCode === null) child.kill()
  await db.stop()
}
