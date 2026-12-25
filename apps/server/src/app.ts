import express, { type ErrorRequestHandler } from 'express'
import argon2 from 'argon2'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { ZodError } from 'zod'
import { Session, User } from '../../../packages/database/src/commerce.js'
import { authorize, issue } from './auth.js'
import { commerce } from './routes.js'
import { mcp } from './mcp/http.js'
import { chat } from './genie/http.js'
import { gemini, type Planner } from './genie/gemini.js'
import { CommerceError } from './guardrails.js'
import { evaluation, locationFor, login, signup, patch } from './profile.js'

type Account = InstanceType<typeof User>
function publicProfile(u: Account) {
  const { city, address, lat, lng } = u.location
  return {
    email: u.email,
    city,
    address,
    lat,
    lng,
    diet: u.diet,
    allergens: u.allergens,
    budget: u.budget,
  }
}

const hash = (password: string) =>
  argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  })
const dummy = hash('unusable dummy hash for login timing')
function limit(n: number) {
  return rateLimit({
    limit: n,
    windowMs: 60000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'RATE_LIMITED' },
  })
}
const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof CommerceError) {
    res.status(err.status).json({ error: err.message })
  } else if (err instanceof ZodError) {
    res.status(400).json({
      error: 'INVALID_INPUT',
      fields: err.issues.map((i) => i.path.join('.') || 'body'),
    })
  } else if (err.code === 11000) {
    res.status(409).json({ error: 'ACCOUNT_CONFLICT' })
  } else if (err.name === 'VersionError') {
    res.status(409).json({ error: 'RELOAD_PROFILE' })
  } else if (err.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: 'INVALID_REQUEST' })
  } else {
    res.status(500).json({ error: 'SERVER_ERROR' })
  }
}

export function createApp(planner: Planner = gemini, demo = false) {
  const app = express()
  app.disable('x-powered-by')
  // Only enable on a host with a known, fixed ingress proxy.
  if (process.env.TRUST_PROXY_HOPS === '1') app.set('trust proxy', 1)
  app.use(
    helmet(),
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store')
      next()
    },
    express.json({ limit: '8kb' }),
  )
  app.get('/health', (_req, res) => {
    const ok = User.db.readyState === 1
    res
      .status(ok ? 200 : 503)
      .json({ ok, ...(demo ? { temporary: true } : {}) })
  })
  app.post('/api/eval/token', limit(120), async (req, res) => {
    const p = evaluation.parse(req.body)
    const user = await User.create({
      isEval: true,
      location: locationFor(p),
      diet: p.diet,
      allergens: p.allergens,
      budget: p.budget,
    })
    res.json(await issue(user.id, true))
  })
  app.post('/api/auth/signup', limit(10), async (req, res) => {
    const p = signup.parse(req.body)
    const user = await User.create({
      email: p.email,
      passwordHash: await hash(p.password),
      location: locationFor(p),
      diet: p.diet,
      allergens: p.allergens,
      budget: p.budget,
    })
    res.status(201).json(await issue(user.id, false))
  })
  app.post('/api/auth/login', limit(15), async (req, res) => {
    const { email, password } = login.parse(req.body)
    const user = await User.findOne({ email, isEval: false }).select(
      '+passwordHash',
    )
    const valid = await argon2.verify(
      user?.passwordHash ?? (await dummy),
      password,
    )
    if (!valid || !user) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS' })
      return
    }
    res.json(await issue(user.id, false))
  })
  app.post('/api/auth/logout', authorize, async (_req, res) => {
    await Session.deleteOne({ _id: res.locals.sessionId })
    res.sendStatus(204)
  })
  app.get('/api/profile', authorize, (_req, res) => {
    res.json(publicProfile(res.locals.user))
  })
  app.patch('/api/profile', authorize, async (req, res) => {
    const p = patch.parse(req.body)
    const u: Account = res.locals.user
    const old = u.location
    const moved = p.city !== undefined && p.city !== old.city
    if (moved && old.address && !p.address) {
      res.status(400).json({ error: 'NEW_ADDRESS_REQUIRED' })
      return
    }
    if (moved || p.address !== undefined || p.lat !== undefined) {
      u.set(
        'location',
        locationFor({
          city: p.city ?? old.city,
          address: p.address ?? old.address ?? undefined,
          lat: p.lat,
          lng: p.lng,
        }),
      )
    }
    for (const key of ['diet', 'allergens', 'budget'] as const)
      if (p[key] !== undefined) u.set(key, p[key])
    await u.save()
    res.json(publicProfile(u))
  })
  app.post('/api/chat', authorize, limit(60), chat(planner))
  app.use('/api', commerce)
  app.use('/mcp', mcp)
  app.use(
    '/fonts',
    express.static('node_modules/@fontsource-variable/dm-sans/files'),
  )
  app.use(express.static('apps/web'))
  app.use(errors)
  return app
}
