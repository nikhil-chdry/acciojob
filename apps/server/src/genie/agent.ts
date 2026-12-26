import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import * as s from '../mcp/schemas.js'
import { type Account, type Constraints, tighten } from '../guardrails.js'
import { type Planner } from './gemini.js'
import { ground } from './ground.js'
import { currentPicks } from './context.js'

type Pending =
  | {
      kind: 'cheaper'
      dishId: string
      quantity: number
      limits: Constraints
      expires: number
    }
  | { kind: 'place'; id: string; expires: number; second: boolean }
  | { kind: 'cancel'; id: string; expires: number }
export type Memory = {
  restrictions?: Constraints
  previous: string[]
  pending?: Pending
  suggestions?: {
    options: { id: string; name: string; price: number }[]
    limits: Constraints
    quantity: number
  }
  replacements?: {
    dishId: string
    quantity: number
    limits: Constraints
    options: { id: string; name: string }[]
  }
}
type Event = (name: string, data: unknown) => void
const errors: Record<string, string> = {
  ALLERGEN_CONFLICT:
    'That conflicts with an allergen restriction. Which other dish would you like?',
  DIET_CONFLICT:
    'That dish doesn’t fit your diet. Which other dish should I check?',
  BUDGET_EXCEEDED:
    'That would exceed your budget. What would you like to change?',
  ETA_EXCEEDED: 'That would take too long. Which other dish should I check?',
  DIFFERENT_RESTAURANT:
    'Your cart is from another restaurant. Say “clear cart” to start over.',
  RESTAURANT_CLOSED:
    'That restaurant is closed. Which other restaurant should I check?',
  INVALID_CONFIRMATION:
    'That preview is no longer valid. Please request a new preview.',
  STALE_CONFIRMATION:
    'Your order details changed. Please request a new preview.',
  TOO_LATE_TO_CANCEL: 'Preparation has started or the order is already closed.',
  EMPTY_CART: 'Your cart is empty. What would you like to eat?',
}
class ToolError extends Error {}
const approval =
  /^(?:yes|yes please|yes,? place (?:it|the order)|confirm|confirm order|haan|han|haan kar do|haan order kar do|हाँ|हां|हाँ कर दो)[.!]?$/iu
const decline = /^(?:no|nope|no thanks|nahi|nahin|nahi rehne do|नहीं)[.!]?$/iu

export async function turn(
  user: Account,
  message: string,
  memory: Memory,
  planner: Planner,
  endpoint: URL,
  authorization: string,
  emit: Event,
) {
  const client = new Client({ name: 'twiggy-genie-chat', version: '1.0.0' })
  const trace: { tool: string; ok: boolean; ms: number }[] = []
  let usage: Awaited<ReturnType<Planner>>['usage']
  const prior = memory.pending
  const replacements = memory.replacements
  const suggestions = memory.suggestions
  delete memory.suggestions
  delete memory.replacements
  delete memory.pending
  const reply = (text: string, extra: Record<string, unknown> = {}) => ({
    text,
    trace,
    usage,
    ...extra,
  })
  async function call<T extends z.ZodType>(
    tool: string,
    schema: T,
    args: Record<string, unknown> = {},
  ): Promise<z.output<T>> {
    const start = Date.now()
    emit('tool_start', { tool })
    const result = await client.callTool({ name: tool, arguments: args })
    const entry = { tool, ok: !result.isError, ms: Date.now() - start }
    trace.push(entry)
    emit('tool_end', entry)
    if (result.isError) {
      const first = (result.content as { text?: string }[])[0]
      throw new ToolError(
        JSON.parse(first?.text ?? '{}').error ?? 'TOOL_FAILED',
      )
    }
    return schema.parse(result.structuredContent)
  }
  async function show(hinglish = false) {
    const { confirmationId, ...preview } = await call(
      'preview_order',
      s.preview,
      { constraints: memory.restrictions },
    )
    memory.pending = {
      kind: 'place',
      id: confirmationId,
      expires: Date.parse(preview.expiresAt),
      second: false,
    }
    const summary = preview.items
      .map((i) => i.quantity + ' × ' + i.name + ' (₹' + i.subtotal + ')')
      .join(', ')
    return reply(
      preview.restaurantName +
        ' — ' +
        summary +
        '. Total ₹' +
        preview.total +
        ' · ' +
        preview.etaMinutes +
        ' min · ' +
        (preview.delivery.address ?? preview.delivery.city) +
        '. ' +
        (hinglish
          ? 'Order place karun? Haan ya nahi?'
          : 'Place this order? Reply yes or no.'),
      { preview },
    )
  }
  try {
    if (decline.test(message))
      return reply('Okay, I won’t proceed. Your cart is unchanged.')
    const yes = approval.test(message)
    if (yes && (!prior || prior.expires <= Date.now()))
      return reply(
        'There’s no active confirmation. Please request a fresh preview.',
      )
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: {
          headers: { Authorization: authorization },
          redirect: 'error',
        },
      }),
    )
    if (yes && prior) {
      // A yes to a search offer must never reach the checkout branch.
      if (prior.kind === 'cheaper') {
        const current = await call('view_cart', s.cart)
        const old = current.items.find((i) => i.dishId === prior.dishId)
        if (!old || !current.restaurantId)
          return reply('Your cart changed. Which dish should I check?')
        const limits = tighten(current.constraints ?? {}, prior.limits)
        const available =
          (limits.maxTotal ?? user.budget) - current.total + old.subtotal
        const maxPrice = Math.floor(available / prior.quantity)
        const options =
          maxPrice < 1
            ? []
            : (
                await call('get_menu', s.menu, {
                  restaurantId: current.restaurantId,
                  maxPrice,
                  maxEta: limits.maxEta,
                  diet: limits.diet,
                  excludeAllergens: limits.allergens,
                })
              ).items
                .filter((d) => !current.items.some((i) => i.dishId === d.id))
                .slice(0, 3)
        if (!options.length)
          return reply(
            'No eligible replacement here fits ₹' +
              available +
              ' for ' +
              prior.quantity +
              ' portions. Your cart is unchanged.',
            { options },
          )
        memory.previous.push(
          'Replacement options for ' +
            prior.quantity +
            ' portions: ' +
            options.map((d) => d.name).join(', '),
        )
        memory.replacements = {
          dishId: prior.dishId,
          quantity: prior.quantity,
          limits,
          options: options.map(({ id, name }) => ({ id, name })),
        }
        return reply(
          options
            .map(
              (d) =>
                prior.quantity +
                ' × ' +
                d.name +
                ' · ₹' +
                d.price * prior.quantity,
            )
            .join('\n') + '\nWhich replacement would you like?',
          { options },
        )
      }
      if (prior.kind === 'cancel') {
        const order = await call('cancel_order', s.order, { orderId: prior.id })
        return reply('Order ' + order.orderId + ' cancelled.', { order })
      }
      const order = await call('place_order', s.placed, {
        confirmationId: prior.id,
        secondConfirmation: prior.second,
      })
      if (order.requiresSecondConfirmation) {
        memory.pending = { ...prior, second: true }
        return reply(
          'This order costs ₹' +
            order.total +
            ', above ₹2,000. Confirm once more by replying yes?',
          { requiresSecondConfirmation: true },
        )
      }
      memory.previous = []
      delete memory.restrictions
      return reply(
        'Order ' +
          order.orderId +
          ' placed for ₹' +
          order.total +
          '. Estimated delivery in ' +
          order.etaMinutes +
          ' minutes.',
        { order },
      )
    }
    if (/^(clear|empty) (my |the )?cart[.!]?$/i.test(message)) {
      const cart = await call('clear_cart', s.cart)
      memory.previous = []
      delete memory.restrictions
      return reply('Your cart is empty.', { cart })
    }
    if (/^preview (my )?(cart|order)[.!]?$/i.test(message)) return await show()
    const cart = await call('view_cart', s.cart)
    if (replacements || suggestions) {
      const selection = message
        .toLowerCase()
        .replace(/^(?:order |add |get me )?(?:the )?/, '')
        .replace(/(?: one)?(?: please)?[.!]?$/, '')
      const index = [
        /^(first|pehla|pehli|पहला)$/,
        /^(second|dusra|doosra|दूसरा)$/,
        /^(third|teesra|तीसरा)$/,
      ].findIndex((r) => r.test(selection.replace(/ (wala|wali|वाला)$/, '')))
      if (suggestions) {
        const byName = suggestions.options.filter(
          (o) => o.name.toLowerCase() === selection,
        )
        const selected =
          suggestions.options[index] ??
          (byName.length === 1 ? byName[0] : undefined)
        if (selected) {
          await call('add_to_cart', s.cart, {
            dishId: selected.id,
            quantity: suggestions.quantity,
            constraints: suggestions.limits,
          })
          return await show(
            !/^(first|second|third)$/.test(selection) && index >= 0,
          )
        }
        if (byName.length > 1)
          return reply('Which option number would you like?')
      }
      if (replacements) {
        const picked =
          replacements.options[index] ??
          replacements.options.find(
            (o) => o.name.toLowerCase() === message.toLowerCase(),
          )
        if (picked) {
          await call('replace_cart_item', s.cart, {
            dishId: replacements.dishId,
            replacementId: picked.id,
            quantity: replacements.quantity,
            constraints: replacements.limits,
          })
          return await show()
        }
      }
    }
    const cancelId = /^cancel order ([a-f0-9]{24})$/i.exec(message)?.[1]
    const context =
      /^(suggest food for right now|abhi kya khaun|what should i eat right now)[?!.]?$/i.test(
        message,
      )
        ? await currentPicks(user.location.city)
        : undefined
    const qty = /^(?:isko |ise )?(do|teen|दो|तीन) (?:kar do|कर दो)[.!]?$/i.exec(
      message,
    )
    const { plan, usage: cost } = qty
      ? {
          plan: {
            action: 'quantity' as const,
            quantity: ['do', 'दो'].includes(qty[1]!.toLowerCase()) ? 2 : 3,
            hinglish: true,
          },
          usage: undefined,
        }
      : context
        ? {
            plan: {
              action: 'suggest' as const,
              hinglish: /abhi/i.test(message),
            },
            usage: undefined,
          }
        : cancelId
          ? {
              plan: {
                action: 'cancel' as const,
                target: cancelId.toLowerCase(),
              },
              usage: undefined,
            }
          : await planner({
              message,
              previous: memory.previous,
              city: user.location.city,
              diet: user.diet,
              allergens: user.allergens,
              budget: user.budget,
              cart: cart.items.map(
                ({ dishId, name, quantity, spiceLevel }) => ({
                  dishId,
                  name,
                  quantity,
                  spiceLevel,
                }),
              ),
            })
    usage = cost
    const p = ground(plan, message)
    if (!['track', 'cancel', 'clear'].includes(p.action)) {
      memory.restrictions = tighten(memory.restrictions ?? {}, p.limits ?? {})
      p.limits = memory.restrictions
    }
    memory.previous = [...memory.previous, message].slice(-4)
    if (p.action === 'clarify') {
      const question = p.question?.split('?')[0]?.trim()
      return reply(
        question &&
          !/order (?:has been )?placed|confirmed|payment|pre.?approved|https?:/i.test(
            question,
          )
          ? question + '?'
          : 'What dish or cuisine would you like?',
      )
    }
    if (p.action === 'preview') return await show(p.hinglish)
    if (p.action === 'clear') {
      const cleared = await call('clear_cart', s.cart)
      memory.previous = []
      delete memory.restrictions
      return reply('Your cart is empty.', { cart: cleared })
    }
    if (p.action === 'track' || p.action === 'cancel') {
      let id = p.target
      if (!id) {
        const { orders } = await call(
          'get_order_history',
          z.object({ orders: z.array(s.order) }),
          { limit: 10 },
        )
        const active = orders.filter(
          (o) => !['CANCELLED', 'DELIVERED'].includes(o.status),
        )
        if (active.length > 1)
          return reply('Which active order do you mean?', {
            orderIds: active.map((o) => o.orderId),
          })
        id = active[0]?.orderId ?? orders[0]?.orderId
      }
      if (!id || !s.orderId.safeParse(id).success)
        return reply('Which order ID would you like me to check?')
      const order = await call('track_order', s.order, { orderId: id })
      if (p.action === 'track')
        return reply(
          'Order ' +
            id +
            ' is ' +
            order.status.toLowerCase().replaceAll('_', ' ') +
            '.',
          { order },
        )
      if (!['PLACED', 'ACCEPTED'].includes(order.status))
        return reply(errors.TOO_LATE_TO_CANCEL!)
      memory.pending = { kind: 'cancel', id, expires: Date.now() + 60000 }
      return reply(
        'Cancel order ' + id + ' for ₹' + order.total + '? Reply yes or no.',
      )
    }
    const target = p.target
      ? cart.items.find((i) => i.dishId === p.target)
      : cart.items.length === 1
        ? cart.items[0]
        : undefined
    if (['swap', 'quantity', 'remove'].includes(p.action) && !target)
      return reply(
        cart.items.length
          ? 'Which item in your cart do you mean?'
          : 'Your cart is empty. Which dish do you mean?',
      )
    if (p.action === 'remove' && target) {
      const updated = await call('remove_from_cart', s.cart, {
        dishId: target.dishId,
      })
      if (!updated.items.length) delete memory.restrictions
      return updated.items.length
        ? await show(p.hinglish)
        : reply('Your cart is empty.', { cart: updated })
    }
    if (p.action === 'quantity' && target) {
      if (!p.quantity) return reply('How many portions would you like?')
      const limits = tighten(cart.constraints ?? {}, p.limits ?? {})
      const proposed =
        cart.total - target.subtotal + p.quantity * target.unitPrice
      const cap = limits.maxTotal ?? user.budget
      if (proposed > cap) {
        memory.pending = {
          kind: 'cheaper',
          dishId: target.dishId,
          quantity: p.quantity,
          limits,
          expires: Date.now() + 300000,
        }
        return reply(
          'That would cost ₹' +
            proposed +
            ', above your ₹' +
            cap +
            ' limit. Should I look for a cheaper replacement?',
          { error: 'BUDGET_EXCEEDED' },
        )
      }
      await call('update_cart_item', s.cart, {
        dishId: target.dishId,
        quantity: p.quantity,
        constraints: p.limits,
      })
      return await show(p.hinglish)
    }
    const limits = tighten(cart.constraints ?? {}, p.limits ?? {})
    const swapping = p.action === 'swap'
    const quantity = swapping ? target!.quantity : (p.quantity ?? 1)
    const available =
      (limits.maxTotal ?? user.budget) -
      cart.total +
      (swapping ? target!.subtotal : 0)
    const maxPrice = Math.floor(available / quantity)
    if (maxPrice < 1) return reply(errors.BUDGET_EXCEEDED!)
    const maxSpice =
      swapping && p.milder
        ? Math.min(target!.spiceLevel - 1, p.maxSpice ?? 5)
        : p.maxSpice
    if (maxSpice !== undefined && maxSpice < 0)
      return reply(
        'That dish already has the lowest spice level. What else would you like?',
      )
    const search = {
      dishName: p.query,
      restaurantName: p.restaurantName,
      cuisine: p.cuisine,
      minSpice: p.minSpice,
      maxSpice,
      maxPrice,
      maxEta: limits.maxEta,
      diet: limits.diet,
      excludeAllergens: limits.allergens,
    }
    let usual: string | undefined
    let restaurantId = cart.restaurantId
    if (p.action === 'usual') {
      const { orders } = await call(
        'get_order_history',
        z.object({ orders: z.array(s.order) }),
        { limit: 10 },
      )
      const last = orders.find((o) => o.status === 'DELIVERED')
      if (!last)
        return reply(
          'I couldn’t find a delivered order. What would you like today?',
        )
      if (last.items.length !== 1)
        return reply('Which dish from your last order would you like?', {
          options: last.items.map((i) => i.name),
        })
      usual = last.items[0]!.dishId
      restaurantId = last.restaurantId
    }
    const result = restaurantId
      ? await call('get_menu', s.menu, { restaurantId, ...search })
      : await call('search_dishes', s.dishes, {
          ...search,
          limit: context ? 50 : 5,
        })
    if ('reason' in result && result.reason) {
      if (result.reason === 'UNAVAILABLE')
        return reply(
          'I couldn’t find a match at any open restaurant in ' +
            user.location.city +
            '. Which other dish should I check?',
        )
      if (result.reason === 'BUDGET_EXCEEDED')
        return reply(
          'No matching dish fits your budget of ₹' +
            available +
            ' for ' +
            quantity +
            ' portion' +
            (quantity === 1 ? '' : 's') +
            '. What would you like to change?',
        )
      if (result.reason === 'ETA_EXCEEDED')
        return reply(
          'No eligible match can arrive within ' +
            limits.maxEta +
            (limits.maxEta === 1 ? ' minute.' : ' minutes.') +
            ' What delivery time works for you?',
        )
      if (result.reason === 'DIET_CONFLICT')
        return reply(
          'The available choices don’t match your diet. Which other dish should I check?',
        )
      if (result.reason === 'ALLERGEN_CONFLICT')
        return reply(
          'The available choices conflict with your allergen restrictions. Which other dish should I check?',
        )
    }
    const choices = result.items
    const eligible = choices.filter(
      (d) =>
        (!usual || d.id === usual) &&
        (!swapping || !cart.items.some((i) => i.dishId === d.id)),
    )
    const dish = eligible[0]
    if (!dish)
      return reply(
        'I couldn’t find a match within your food, budget and delivery limits. Which other dish should I check?',
      )
    if (p.action === 'suggest') {
      if (context)
        eligible.sort((a, b) => context.score(b.name) - context.score(a.name))
      const unique = eligible.filter(
        (d, i) => eligible.findIndex((x) => x.name === d.name) === i,
      )
      const options = [
        ...unique,
        ...eligible.filter((d) => !unique.includes(d)),
      ].slice(0, 3)
      memory.suggestions = { options, limits, quantity }
      memory.previous.push('Options: ' + options.map((d) => d.name).join(', '))
      return reply(
        (context ? context.label + ' · ' + user.location.city + '\n' : '') +
          options
            .map(
              (d, i) =>
                i +
                1 +
                '. ' +
                d.name +
                ' · ₹' +
                d.price +
                ' · ' +
                d.etaMinutes +
                ' min',
            )
            .join('\n') +
          (p.hinglish ? '\nKaunsa chahiye?' : '\nWhich would you like?'),
        {
          options,
          ...(context?.weather ? { weatherSource: context.weather } : {}),
        },
      )
    }
    if (swapping)
      await call('replace_cart_item', s.cart, {
        dishId: target!.dishId,
        replacementId: dish.id,
        constraints: p.limits,
      })
    else
      await call('add_to_cart', s.cart, {
        dishId: dish.id,
        quantity,
        constraints: p.limits,
      })
    return await show(p.hinglish)
  } catch (e) {
    if (e instanceof ToolError)
      return reply(
        errors[e.message] ??
          'I couldn’t complete that request. Please check your cart or orders.',
        { error: e.message },
      )
    throw e
  } finally {
    await client.close()
  }
}
