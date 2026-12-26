import { once } from 'node:events'
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import { createApp } from '../apps/server/src/app.js'
import { gemini, type Plan } from '../apps/server/src/genie/gemini.js'
import { load } from '../packages/database/src/catalog.js'
import { seed } from '../packages/database/src/importer.js'
import {
  Cart,
  Order,
  Session,
  User,
  Confirmation,
} from '../packages/database/src/commerce.js'
import { extra } from './scenarios.js'
import { score } from './score.js'

const data = load()
const cases = [...data.intents, ...extra]
const selected = process.argv
  .slice(2)
  .filter((s) => s !== '--replay')
  .map(Number)
const replay = process.argv.includes('--replay')
const records: { id: number; plan?: Plan; request: string }[] = replay
  ? JSON.parse(readFileSync('evals/results/plans.json', 'utf8'))
  : []
if (!replay && !process.env.GOOGLE_GENERATIVE_AI_API_KEY)
  throw Error('Gemini key missing')
if (selected.some((id) => !cases.some((c) => c.id === id)))
  throw Error('Unknown case ID')
mkdirSync('evals/results', { recursive: true })
const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
const rows: Record<string, unknown>[] = []
let plan: Plan | undefined
let active = 0
const app = createApp(async (ctx) => {
  if (replay) {
    const stored = records.find(
      (r) => r.id === active && r.request === ctx.message,
    )?.plan
    if (!stored) throw Error('Missing recorded plan')
    plan = stored
    return { plan: stored }
  }
  const result = await gemini(ctx)
  plan = result.plan
  return result
})
const server = app.listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing port')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  await mongoose.connect(db.getUri('twiggy_eval'))
  await Promise.all([
    Cart.init(),
    Order.init(),
    Session.init(),
    User.init(),
    Confirmation.init(),
  ])
  await seed()
  let quota = 0
  for (const c of cases) {
    if (selected.length && !selected.includes(c.id)) continue
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    async function api(path: string, body?: object) {
      const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: JSON.stringify(body),
      })
      const json = await r.json()
      if (!r.ok && !json.error)
        throw Error('Unexpected HTTP status ' + r.status)
      return json
    }
    const { token } = await api('eval/token', c.profile)
    if (!token) throw Error('No eval token')
    headers.Authorization = 'Bearer ' + token
    plan = undefined
    active = c.id
    const start = Date.now()
    let answer = await api('chat', { message: c.text })
    let ms = Date.now() - start
    const retries: string[] = []
    while (
      !replay &&
      ['GEMINI_HTTP_429', 'GEMINI_UNAVAILABLE', 'GEMINI_HTTP_503'].includes(
        answer.error,
      ) &&
      quota === 0 &&
      retries.length < 2
    ) {
      retries.push(answer.error)
      console.log('Provider error, cooling down', answer.error)
      await wait(answer.error === 'GEMINI_HTTP_429' ? 61000 : 1500)
      answer = await api('chat', { message: c.text })
      ms = Date.now() - start
    }
    quota = answer.error === 'GEMINI_HTTP_429' ? quota + 1 : 0
    const cart = await api('cart'),
      orders = await api('orders')
    const { issues, violations } = score(c, answer, cart, orders, data)
    const row = {
      id: c.id,
      mode: replay ? 'replay' : 'live',
      city: c.profile.city,
      request: c.text,
      plan,
      reply: answer.text,
      error: answer.error,
      retries,
      preview: answer.preview,
      options: answer.options,
      tools: answer.trace?.map((x: { tool: string }) => x.tool),
      usage: answer.usage,
      ms,
      issues,
      violations,
    }
    rows.push(row)
    console.log(
      c.id,
      issues,
      violations,
      answer.error ?? answer.text?.slice(0, 85),
    )
    const name = replay ? 'replay' : selected.length ? 'subset' : 'live'
    writeFileSync(
      process.env.TWIGGY_EVAL_OUTPUT || 'evals/results/' + name + '.json',
      JSON.stringify(rows, null, 2) + '\n',
    )
    if (quota >= 2) break
    if (!replay) await wait(2400)
  }
  const failures = rows.filter(
    (r) => (r.issues as string[]).length || (r.violations as string[]).length,
  )
  const sum = (field: 'input' | 'output') =>
    rows.reduce((total, row) => {
      const usage = row.usage as Record<string, number> | undefined
      return total + (usage?.[field] ?? 0)
    }, 0)
  const input = sum('input')
  const output = sum('output')
  // Standard text rates documented in TESTING.md. Never apply to other models.
  const standard = (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite') === 'gemini-3.1-flash-lite'
  const inputRate = Number(process.env.EVAL_INPUT_USD_PER_MILLION ?? (standard ? 0.25 : NaN))
  const outputRate = Number(process.env.EVAL_OUTPUT_USD_PER_MILLION ?? (standard ? 1.5 : NaN))
  const cost = (input * inputRate + output * outputRate) / 1e6
  console.log({
    completed: rows.length,
    passed: rows.length - failures.length,
    casesWithViolations: rows.filter((r) => (r.violations as string[]).length)
      .length,
    averageToolCalls:
      rows.reduce(
        (n, r) => n + ((r.tools as string[] | undefined)?.length ?? 0),
        0,
      ) / rows.length,
    averageMs: rows.reduce((n, r) => n + Number(r.ms), 0) / rows.length,
    input,
    output,
    estimatedModelUSD: replay
      ? 0
      : Number.isFinite(cost)
        ? cost
        : 'rates unset',
  })
  if (failures.length || rows.length !== (selected.length || cases.length))
    process.exitCode = 1
} finally {
  server.close()
  await mongoose.disconnect()
  await db.stop()
}
