import type { Plan } from './gemini.js'
import { tighten, type Constraints } from '../guardrails.js'

const numbers: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
}
const exclusions = [
  ['peanut', /\bpeanuts?\b/],
  ['tree_nut', /\btree[ _-]?nuts?\b/],
  ['gluten', /\bgluten\b/],
  ['shellfish', /\bshellfish\b/],
  ['dairy', /\b(?:milk|dairy)\b/],
  ['egg', /\beggs?\b/],
  ['soy', /\bsoy(?:a)?\b/],
] as const

// A planner may infer a filter but cannot relax a limit explicitly written by the user.
export function ground(raw: Plan, message: string): Plan {
  const original = message.toLowerCase()
  const text = original
    .replace(/(\d),(\d{3})\b/g, '$1$2')
    .replace(/मूंगफली|मूँगफली|moongphali|mungfali|moongfali|singdana/g, ' peanut ')
    .replace(/दूध|doodh|dudh/g, ' milk ')
    .replace(/अंडा|अंडे|\band[ae]\b/g, ' egg ')
    .replace(/शाकाहारी|shakahari/g, ' vegetarian ')
    .replace(/जैन/g, ' jain ')
    .replace(/नहीं|मत डालना|mat (?:dalna|daalna|dena)|nahin/g, ' nahi ')
    .replace(/के बिना|ke bina|se allergy/g, ' allergy ')
    .replace(/बिना|\bbina\b/g, ' without ')
    .replace(
      /(\d+)\s*(?:min(?:ute)?s?|मिनट)\s*(?:me|mein|में)(?!\w)/g,
      'in $1 minutes',
    )
    .replace(
      /(?:₹\s*)?(\d+)\s*(?:rupay|rupees|rs|रुपये)?\s*(ke andar|se kam|tak|तक|से कम|के अंदर)/g,
      (_, n, limit) =>
        (['se kam', 'से कम'].includes(limit) ? 'under ' : 'within ') + n,
    )
    .replace(/\s+/g, ' ')
    .trim()
  const p = { ...raw }
  if (
    /\b(bhai|chahiye|dikhao|mangwa|nahi|bina|khaun|teekha|kam teekha|kar do|ke andar)\b|[\u0900-\u097f]/i.test(
      original,
    )
  )
    p.hinglish = true
  if (p.action === 'order' || p.action === 'suggest') {
    if (/\b(kam teekha|kam tikha|zyada teekha nahi)\b/.test(original)) {
      p.maxSpice = 2
      delete p.minSpice
    } else if (/\b(teekha|tikha)\b/.test(original)) p.minSpice = 4
    const portions = original.match(
      /^(?:bhai |mujhe )*(do|teen|दो|तीन)\s+(?!not\b|you\b|we\b|i\b)/,
    )
    if (portions) p.quantity = ['do', 'दो'].includes(portions[1]!) ? 2 : 3
  }
  if (p.restaurantName && !text.includes(p.restaurantName.toLowerCase()))
    delete p.restaurantName
  if (
    p.restaurantName &&
    (/^(office|home|work|twiggy)$/i.test(p.restaurantName) ||
      (!/\b(from|at|restaurant|cafe|se)\b/.test(text) &&
        !/\d/.test(p.restaurantName)))
  )
    delete p.restaurantName
  const explicit: Constraints = {}
  const budget = text.match(
    /\b(under|below|less than|within|up to|at most|max(?:imum)?|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*(\d+)\b(?!\s*(?:mins?|minutes?|hours?|km|hrs?)\b)/,
  )
  if (budget) {
    const cap =
      Number(budget[2]) -
      Number(['under', 'below', 'less than'].includes(budget[1]!))
    if (!Number.isSafeInteger(cap) || cap < 1)
      return {
        action: 'clarify',
        question:
          'No positive menu price fits that budget. What budget should I use?',
      }
    explicit.maxTotal = cap
  }
  const eta = text.match(
    /\b(?:within|in|under|at most)\s*(\d{1,3})\s*(?:minutes?|mins?)\b/,
  )
  if (eta) explicit.maxEta = Number(eta[1]) - Number(eta[0].startsWith('under'))
  if (explicit.maxEta !== undefined && explicit.maxEta < 1)
    return {
      action: 'clarify',
      question:
        'That delivery time is unavailable. What time limit should I use?',
    }
  const excluded = exclusions
    .filter(([, pattern]) => {
      const match = pattern.exec(text)
      if (!match) return false
      const before = text.slice(0, match.index),
        after = text.slice(match.index + match[0].length)
      return (
        /\b(?:no|without|avoid|allergic to|exclude)\s+(?:any\s+)?$/.test(
          before,
        ) || /^[ -]*(?:free|allergy|(?:bilkul )?nahi)\b/.test(after)
      )
    })
    .map(([name]) => name)
  if (excluded.length) explicit.allergens = excluded
  if (/\b(?:nut[ -]free|no nuts|without nuts|allergic to nuts)\b/.test(text))
    explicit.allergens = [
      ...new Set([
        ...(explicit.allergens ?? []),
        'tree_nut' as const,
        'peanut' as const,
      ]),
    ]
  if (/\bjain\b/.test(text)) explicit.diet = 'jain'
  else if (/\b(?:vegetarian|veg)\b/.test(text) && !/\bnon[ -]?veg/.test(text))
    explicit.diet = 'veg'
  p.limits = tighten(p.limits ?? {}, explicit)
  // A diet plus another explicit constraint suffices for read-only suggestions.
  if (
    p.action === 'clarify' &&
    explicit.diet &&
    (excluded.length || budget || eta) &&
    /\b(food|lunch|dinner|breakfast|meal|snack)\b/.test(text) &&
    !/\b(allergic|contains|cannot)\b/i.test(p.question ?? '')
  )
    p.action = 'suggest'
  if (p.action === 'order' || p.action === 'suggest') {
    const count =
      text.match(
        /\bfor (one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\b(?!\s*(?:rupees|minutes|mins|rs|inr)\b)/,
      ) ??
      text.match(
        /^(?:(?:please|order|get|me|bring|send|bhai|add|i want|buy|us)\s+)*(one|two|three|four|five|six|seven|eight|nine|ten|ek|\d{1,3})\s+(?!rupees?\b|minutes?\b|mins?\b|rs\b|inr\b)/,
      )
    if (count) p.quantity = numbers[count[1]!] ?? Number(count[1])
    // A requested list length is independent of the portions in a later selection.
    if (
      /\b(show|list|suggest|recommend|options|choices|recommendations)\b/.test(
        text,
      ) &&
      !count?.[0].startsWith('for ') &&
      !/\b(portions?|servings?|plates?|people|persons?)\b/.test(text)
    )
      p.quantity = 1
    if (p.quantity !== undefined && (p.quantity < 1 || p.quantity > 100))
      return {
        action: 'clarify',
        question: 'How many portions would you like, from 1 to 100?',
      }
    if (p.query) {
      p.query = p.query
        .trim()
        .replace(/\b(brownie|biryani|roll|bowl|salad|jamun|noodle)s$/i, '$1')
      if (
        /^(?:a |some )?(?:(?:vegetarian|veg|nonveg|jain|dairy.free|light|healthy|spicy|mild|gluten.free) )*(?:food|meal|dinner|lunch|breakfast|something|dish|snack)s?$/i.test(
          p.query,
        )
      )
        delete p.query
    }
    if (p.query && /^(?:desserts?|sweets?)$/i.test(p.query)) delete p.query
    const foodRequest = p.restaurantName
      ? text.replace(p.restaurantName.toLowerCase(), '')
      : text
    if (!p.query && !p.cuisine && /\b(?:desserts?|sweets?)\b/.test(foodRequest))
      p.cuisine = 'Desserts'
    const browsing =
      /\b(?:show|list|suggest|options|recommendations|browse|do not add|don.t add|don.t order|do not order|dikhao|batao|mat karo|mat karna)\b|दिखाओ|मत करो/.test(
        text,
      )
    if (browsing) p.action = 'suggest'
    else if (
      /\b(?:order|get me|bring me|send me|mangwa|add)\b/.test(text) ||
      count
    )
      p.action = 'order'
    if (
      !p.query &&
      !p.restaurantName &&
      !p.cuisine &&
      !p.minSpice &&
      !p.maxSpice &&
      !explicit.diet &&
      !budget &&
      !eta &&
      p.question
    )
      p.action = 'clarify'
  }
  return p
}
