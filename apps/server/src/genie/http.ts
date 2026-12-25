import type { RequestHandler } from 'express'
import { z } from 'zod'
import { type Planner, ChatError } from './gemini.js'
import { type Memory, turn } from './agent.js'

const input = z.strictObject({ message: z.string().trim().min(1).max(1200) })
export function chat(planner: Planner): RequestHandler {
  const sessions = new Map<string, { memory: Memory; expires: number }>()
  const busy = new Set<string>()
  return async (req, res) => {
    const { message } = input.parse(req.body)
    const session = String(res.locals.sessionId)
    const user = res.locals.user
    const id = String(user.id)
    if (busy.has(id)) {
      res.status(409).json({ error: 'TURN_IN_PROGRESS' })
      return
    }
    for (const [key, item] of sessions)
      if (item.expires <= Date.now()) sessions.delete(key)
    const memory = sessions.get(session)?.memory ?? { previous: [] }
    if (sessions.size >= 1000) sessions.delete(sessions.keys().next().value!)
    sessions.set(session, { memory, expires: Date.now() + 1800000 })
    busy.add(id)
    const streaming = req.get('accept')?.includes('text/event-stream')
    if (streaming) {
      res.set({
        'Content-Type': 'text/event-stream',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders()
    }
    function emit(name: string, value: unknown) {
      if (streaming && !res.destroyed)
        res.write(
          'event: ' + name + '\ndata: ' + JSON.stringify(value) + '\n\n',
        )
    }
    try {
      // Never derive the bearer-token destination from Host or other caller headers.
      const endpoint = new URL(
        'http://127.0.0.1:' + req.socket.localPort + '/mcp',
      )
      const result = await turn(
        user,
        message,
        memory,
        planner,
        endpoint,
        req.get('authorization')!,
        emit,
      )
      if (res.destroyed) {
        delete memory.pending
        return
      }
      if (streaming) {
        for (const line of result.text.split(/(?<=\n)/))
          emit('text', { text: line })
        emit('done', result)
        res.end()
      } else res.json(result)
    } catch (e) {
      delete memory.pending
      const error =
        e instanceof ChatError ? e : new ChatError(502, 'GENIE_UNAVAILABLE')
      if (streaming) {
        emit('error', { error: error.message })
        res.end()
      } else res.status(error.status).json({ error: error.message })
    } finally {
      busy.delete(id)
    }
  }
}
