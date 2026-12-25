import { createHash, randomBytes } from 'node:crypto'
import type { RequestHandler } from 'express'
import { Session, User } from '../../../packages/database/src/commerce.js'

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}
export async function issue(userId: string, isEval: boolean) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + (isEval ? 24 : 168) * 3600000)
  await Session.create({ userId, tokenHash: digest(token), expiresAt })
  return { token }
}

export const authorize: RequestHandler = async (req, res, next) => {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(
    req.get('authorization') ?? '',
  )?.[1]
  const session =
    token &&
    (await Session.findOne({
      tokenHash: digest(token),
      expiresAt: { $gt: new Date() },
    }))
  const user = session && (await User.findById(session.userId))
  if (!session || !user) {
    res
      .set('WWW-Authenticate', 'Bearer')
      .status(401)
      .json({ error: 'UNAUTHORIZED' })
    return
  }
  res.locals.user = user
  res.locals.sessionId = session.id
  next()
}
