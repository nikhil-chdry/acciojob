const $ = (id) => document.getElementById(id)
const paths = {
  sound: 'M3 9h4l5-5v16l-5-5H3Z M16 8q4 4 0 8M19 5q7 7 0 14',
  chat: 'M20 15a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3Z M8 9h7m-7 4h4',
  receipt: 'M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2Z M9 9h6m-6 4h5',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  user: 'M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  bag: 'M5 7h14l2 14H3ZM9 10V6a3 3 0 0 1 6 0v4',
  up: 'M12 20V4m-7 7 7-7 7 7',
  arrow: 'M5 19 19 5M6 5h13v13',
  sliders:
    'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  shield: 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6',
  mic: 'M9 5a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4',
  leaf: 'M20 3Q20 24 6 18Q0 5 20 3ZM3 21 15 9',
  wallet: 'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12q0 2 2 2h15V8M21 12h-6v4h6Z',
}
function el(tag, parent, cls = '', text = '') {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  parent.append(n)
  return n
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS(svg.namespaceURI, 'path')
  for (const [key, value] of Object.entries({
    d: paths[name],
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.85,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }))
    p.setAttribute(key, value)
  svg.append(p)
  return svg
}
for (const i of document.querySelectorAll('i')) i.append(icon(i.dataset.icon))
for (const b of document.querySelectorAll('[data-prompt]')) {
  b.append(icon('arrow'))
  b.onclick = () => send(b.dataset.prompt)
}
function button(parent, text, action, cls = '') {
  const b = el('button', parent, cls, text)
  b.onclick = action
  return b
}
let timer
function notice(msg) {
  clearTimeout(timer)
  $('notice').hidden = false
  $('notice').textContent = msg
  timer = setTimeout(() => ($('notice').hidden = true), 5000)
}
const defaults = { city: 'Bengaluru', diet: 'veg', budget: 500, allergens: [] }
let profile = defaults,
  token = sessionStorage.getItem('twiggy'),
  mode,
  busy = false,
  tracking,
  activeActions
const f = $('settings'),
  fields = f.elements
function friendly(code) {
  return code
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (s) => s.toUpperCase())
}
async function api(path, body, method = body ? 'POST' : 'GET', stream = false) {
  const auth = (token && !path.startsWith('auth/')) || path === 'auth/logout'
  const r = await fetch('/api/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: 'Bearer ' + token } : {}),
      ...(stream ? { Accept: 'text/event-stream' } : {}),
    },
    body: JSON.stringify(body),
  })
  if (r.ok && stream) return r.body.pipeThrough(new TextDecoderStream())
  if (r.status === 204) return
  const data = await r.json()
  if (!r.ok) {
    if (r.status === 401 && auth) {
      sessionStorage.removeItem('twiggy')
      location.reload()
    }
    throw Error(
      friendly(data.error || 'Request failed') +
        (data.fields ? ' • ' + data.fields.join(', ') : ''),
    )
  }
  return data
}
function setToken(value) {
  token = value
  sessionStorage.setItem('twiggy', value)
}
async function guest() {
  if (!token) setToken((await api('eval/token', defaults)).token)
}
for (const a of [
  'peanut',
  'tree_nut',
  'egg',
  'soy',
  'dairy',
  'shellfish',
  'gluten',
]) {
  const label = el('label', $('allergies'))
  const input = el('input', label)
  input.type = 'checkbox'
  input.name = 'allergens'
  input.value = a
  label.append(friendly(a))
}
function preferences() {
  $('city').textContent = profile.city
  $('user').textContent = profile.email
    ? profile.email.slice(0, 1).toUpperCase()
    : 'Sign in'
  $('prefs').replaceChildren()
  const diet = [...fields.diet.options].find(
    (o) => o.value === profile.diet,
  ).text
  for (const [symbol, key, value] of [
    ['leaf', 'Diet', diet],
    [
      'shield',
      'Allergens',
      profile.allergens.map(friendly).join(', ') || 'None set',
    ],
    ['wallet', 'Budget', '₹' + profile.budget],
  ]) {
    const row = el('div', $('prefs'), 'row', key)
    row.prepend(icon(symbol))
    el('b', row, '', value)
  }
}
function settings(next) {
  if (busy) return
  mode = next
  f.reset()
  $('lang').value = localStorage.getItem('voice-language') || 'en-IN'
  const edit = mode === 'edit',
    login = mode === 'login'
  $('title').textContent = edit
    ? 'Your preferences'
    : login
      ? 'Sign in'
      : 'Create account'
  $('credentials').disabled = edit
  $('details').disabled = login
  fields.password.minLength = login ? 1 : 12
  fields.password.autocomplete = login ? 'current-password' : 'new-password'
  for (const key of ['diet', 'city', 'budget', 'address'])
    fields[key].value = profile[key] || ''
  fields.address.required = !edit || !!profile.email || !!profile.address
  for (const c of fields.allergens)
    c.checked = profile.allergens.includes(c.value)
  $('submit').textContent = edit ? 'Save preferences' : $('title').textContent
  $('switch').textContent = edit
    ? profile.email
      ? 'Sign out'
      : 'Sign in or create account'
    : login
      ? 'Create account'
      : 'Back to sign in'
  $('hint').textContent = edit
    ? 'Changes apply to your current cart. Orders are simulated.'
    : (login ? '' : 'Use at least 12 characters for your password. ') +
      (token ? 'Switching accounts leaves this guest cart behind.' : '')
  $('error').textContent = ''
  if (!$('modal').open) $('modal').showModal()
}
$('close').onclick = () => $('modal').close()
$('modal').onclose = () => {
  if (joinCode && !group.open) joinMenu()
}
$('edit').onclick = $('location').onclick = () => settings('edit')
$('login').onclick = () => settings(profile.email ? 'edit' : 'login')
$('switch').onclick = async () => {
  if (mode === 'edit' && profile.email) {
    try {
      await api('auth/logout', {})
      sessionStorage.removeItem('twiggy')
      location.reload()
    } catch (e) {
      $('error').textContent = e.message
    }
  } else settings(mode === 'login' ? 'signup' : 'login')
}
f.onsubmit = async (e) => {
  e.preventDefault()
  const data = new FormData(f),
    body = Object.fromEntries(data)
  if (mode !== 'login') {
    body.budget = Number(body.budget)
    body.allergens = data.getAll('allergens')
    if (
      !body.address ||
      (mode === 'edit' &&
        body.address === profile.address &&
        body.city === profile.city)
    )
      delete body.address
  }
  $('submit').disabled = true
  $('switch').disabled = true
  try {
    if (mode === 'edit') {
      await guest()
      profile = await api('profile', body, 'PATCH')
      localStorage.setItem('voice-language', $('lang').value)
      preferences()
      clearActions()
      await refresh()
      $('modal').close()
    } else {
      setToken((await api('auth/' + mode, body)).token)
      location.reload()
    }
  } catch (e) {
    $('error').textContent = e.message
  } finally {
    $('submit').disabled = $('switch').disabled = false
  }
}
function page(history = false) {
  $('conversation').hidden = history
  $('history').hidden = !history
  $('chat').classList.toggle('active', !history)
  $('orders').classList.toggle('active', history)
  $('side').classList.remove('open')
}
$('chat').onclick = () => page()
$('orders').onclick = () => {
  page(true)
  orders()
}
$('mobileCart').onclick = () => $('side').classList.toggle('open')
$('closeCart').onclick = () => $('side').classList.remove('open')
function clearActions() {
  activeActions?.remove()
  activeActions = null
}
const basket = $('basket'),
  empty = basket.firstElementChild
function render(cart) {
  sharing(cart)
  basket.replaceChildren()
  $('count').textContent = $('badge').textContent = cart.items.reduce(
    (n, i) => n + i.quantity,
    0,
  )
  $('count').hidden = !cart.items.length
  if (!cart.items.length) {
    basket.append(empty)
    return
  }
  el('h3', basket, '', cart.restaurantName)
  for (const item of cart.items) {
    const block = el('div', basket, 'item'),
      row = el('div', block, 'row')
    el('b', row, '', item.name)
    el('b', row, '', '₹' + item.subtotal)
    if (item.allergens.length)
      el('p', block, '', 'Contains ' + item.allergens.map(friendly).join(', '))
    const step = el('div', block, 'step')
    button(step, '−', () => adjust(item, -1)).ariaLabel =
      'Decrease ' + item.name
    step.append(String(item.quantity))
    button(step, '+', () => adjust(item, 1)).ariaLabel = 'Increase ' + item.name
  }
  el(
    'h3',
    basket,
    '',
    '₹' + cart.total + ' total · ' + cart.etaMinutes + ' min',
  )
  button(basket, 'Review order', () => send('Preview my cart'), 'primary')
  button(basket, 'Clear cart', () => send('Clear cart'))
}
async function refresh() {
  try {
    const cart = await api('cart')
    if (cart.items.length) shareEnd = (await api('group')).expiresAt
    render(cart)
  } catch (e) {
    basket.replaceChildren()
    el('p', basket, '', e.message)
    button(basket, 'Retry', refresh)
    button(basket, 'Clear cart', () => send('Clear cart'))
  }
}
function lock(value) {
  busy = value
  for (const key of ['send', 'edit', 'login', 'location'])
    $(key).disabled = value
}
async function adjust(item, delta) {
  if (busy) return
  lock(true)
  clearActions()
  try {
    const quantity = item.quantity + delta
    render(
      await api(
        'cart/items/' + item.dishId,
        quantity ? { quantity } : undefined,
        quantity ? 'PATCH' : 'DELETE',
      ),
    )
  } catch (e) {
    notice(e.message)
    await refresh()
  } finally {
    lock(false)
  }
}
const purchases = $('purchases')
async function watchOrder(box, order) {
  if (['DELIVERED', 'CANCELLED'].includes(order.status)) return
  const line = el('p', box, 'tracking', 'Connecting to order updates…')
  line.setAttribute('role', 'status')
  try {
    const stream = await api(
      'orders/' + order.orderId + '/events',
      undefined,
      'GET',
      true,
    )
    const reader = stream.getReader()
    let buffer = ''
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += chunk.value
      const events = buffer.split('\n\n')
      buffer = events.pop()
      for (const event of events) {
        const { status } = JSON.parse(event.slice(6))
        line.textContent = 'Order status · ' + friendly(status)
        if (['DELIVERED', 'CANCELLED'].includes(status)) return
      }
    }
  } catch {}
  line.textContent = 'Tracking interrupted. Open Orders for the latest status.'
}
async function orders() {
  clearTimeout(tracking)
  try {
    const rows = token ? await api('orders') : []
    purchases.replaceChildren()
    if (!rows.length) el('p', purchases, '', 'You haven’t placed an order yet.')
    let live = false
    for (const order of rows) {
      const a = el('article', purchases)
      el('h3', a, '', friendly(order.status) + ' · ₹' + order.total)
      el(
        'p',
        a,
        '',
        order.items.map((i) => i.quantity + ' × ' + i.name).join(', '),
      )
      el(
        'div',
        a,
        '',
        new Date(order.createdAt).toLocaleString('en-IN') +
          ' · ' +
          order.delivery.city,
      )
      if (!['DELIVERED', 'CANCELLED'].includes(order.status)) live = true
      if (['PLACED', 'ACCEPTED'].includes(order.status))
        button(a, 'Cancel order', () => send('Cancel order ' + order.orderId))
    }
    if (live) tracking = setTimeout(orders, 5000)
  } catch (e) {
    notice(e.message)
  }
}
function scroll() {
  $('scroll').scrollTop = $('scroll').scrollHeight
}
function assistant() {
  const sender = el('div', $('log'), 'sender')
  el('img', sender).src = 'genie.svg'
  sender.append('Genie')
  return el('div', $('log'), 'bubble')
}
function actions(box, result) {
  const choices = el('div', box, 'actions')
  activeActions = choices
  if (result.preview || result.requiresSecondConfirmation) {
    button(
      choices,
      result.preview ? 'Yes, place order' : 'Yes, confirm again',
      () => send('yes'),
      'primary',
    )
    button(choices, 'No', () => send('no'))
  } else if (
    result.text.startsWith('Cancel order ') &&
    result.text.endsWith('Reply yes or no.')
  ) {
    button(choices, 'Yes, cancel order', () => send('yes'))
    button(choices, 'Keep order', () => send('no'))
  } else if (result.options) {
    result.options
      .slice(0, 3)
      .forEach((_, i) =>
        button(choices, 'Option ' + (i + 1), () =>
          send(['first', 'second', 'third'][i]),
        ),
      )
  } else if (result.order) {
    button(choices, 'View orders', () => $('orders').click())
  }
  if (!choices.childElementCount) clearActions()
}
async function send(message) {
  message = message.trim()
  if (!message || busy) return
  window.speechSynthesis?.cancel()
  lock(true)
  page()
  clearActions()
  $('welcome').hidden = true
  $('message').value = ''
  $('message').style.height = ''
  el('div', $('log'), 'bubble mine', message)
  const box = assistant(),
    trace = el('details', box),
    summary = el('summary', trace, '', 'Thinking…'),
    text = el('div', box)
  scroll()
  let result,
    step,
    count = 0
  try {
    await guest()
    const stream = await api('chat', { message }, 'POST', true)
    const reader = stream.getReader()
    let buffer = ''
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += chunk.value
      let end
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const [event, line] = buffer.slice(0, end).split('\n')
        buffer = buffer.slice(end + 2)
        const data = JSON.parse(line.slice(6))
        switch (event.slice(7)) {
          case 'tool_start':
            summary.textContent = friendly(data.tool) + '…'
            step = el('div', trace, '', data.tool)
            count++
            break
          case 'tool_end':
            step.append((data.ok ? ' ✓ ' : ' × ') + data.ms + ' ms')
            break
          case 'text':
            text.append(data.text)
            break
          case 'done':
            result = data
            break
          case 'error':
            throw Error(friendly(data.error))
        }
        scroll()
      }
    }
    if (!result)
      throw Error(
        'Connection interrupted. Check your cart and orders before retrying.',
      )
    text.textContent = result.text
    if (result.weatherSource) {
      const met = result.weatherSource === 'MET Norway'
      const source = el(
        'a',
        box,
        'weather',
        met
          ? 'Forecast by MET Norway · rounded for food picks'
          : 'Weather by Open-Meteo',
      )
      source.href = met
        ? 'https://api.met.no/weatherapi/locationforecast/2.0/documentation'
        : 'https://open-meteo.com/'
      source.target = '_blank'
      source.rel = 'noopener noreferrer'
      const license = el('a', box, 'weather', 'CC BY 4.0')
      license.href = 'https://creativecommons.org/licenses/by/4.0/'
      license.target = '_blank'
      license.rel = 'noopener noreferrer'
    }
    if (readAloud) speak(result)
    actions(box, result)
    if (result.order) watchOrder(box, result.order)
  } catch (e) {
    text.textContent =
      e.message + ' · Check your cart and orders before retrying.'
  } finally {
    if (count)
      summary.textContent = count + ' tool call' + (count > 1 ? 's' : '')
    else trace.remove()
    if (token) await refresh()
    lock(false)
    scroll()
  }
}
$('composer').onsubmit = (e) => {
  e.preventDefault()
  send($('message').value)
}
$('message').oninput = (e) => {
  const t = e.target
  t.style.height = 'auto'
  t.style.height = t.scrollHeight + 'px'
}
$('message').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $('composer').requestSubmit()
  }
}
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
$('mic').hidden = !Speech
$('mic').onclick = () => {
  const rec = new Speech()
  window.speechSynthesis?.cancel()
  rec.lang = localStorage.getItem('voice-language') || 'en-IN'
  rec.onresult = (e) => {
    $('message').value = e.results[0][0].transcript
    $('message').focus()
  }
  rec.onerror = () =>
    notice('Dictation unavailable. Type your request instead.')
  rec.onend = () => {
    $('mic').disabled = false
    $('message').placeholder = 'Ask Genie for anything delicious…'
  }
  try {
    rec.start()
  } catch {
    return notice('Microphone unavailable. Please type instead.')
  }
  $('mic').disabled = true
  $('message').placeholder = 'Listening…'
}
let readAloud = false
$('speak').hidden = !window.speechSynthesis || !window.SpeechSynthesisUtterance
$('speak').onclick = () => {
  readAloud = !readAloud
  $('speak').setAttribute('aria-pressed', String(readAloud))
  $('speak').title = readAloud ? 'Mute spoken replies' : 'Read replies aloud'
  if (readAloud) speak({ text: 'Spoken replies on.' })
  else window.speechSynthesis.cancel()
}
function speak(result) {
  // Keep addresses, order IDs and the contents of a confirmation out of audio.
  const words = result.preview
    ? result.preview.items.map((i) => i.quantity + ' ' + i.name).join(', ') +
      '. Total ' +
      result.preview.total +
      ' rupees. Please review the order on screen.'
    : result.text.replace(/[a-f0-9]{24}/gi, '').replace(/₹(\d+)/g, '$1 rupees')
  const speech = new SpeechSynthesisUtterance(words)
  speech.lang = localStorage.getItem('voice-language') || 'en-IN'
  speech.onerror = (e) => {
    if (!['canceled', 'interrupted'].includes(e.error))
      notice('Speech unavailable for this voice.')
  }
  window.speechSynthesis.speak(speech)
}
const invite = $('invite'),
  group = $('group')
let joinCode = location.hash.match(/^#join=([a-zA-Z0-9_-]{43})$/)?.[1]
let shareEnd,
  shareTimer,
  shareEpoch = 0
$('dismiss').onclick = () => group.close()
group.onclose = () => {
  if (joinCode && !$('modal').open) {
    history.replaceState(null, '', location.pathname)
    joinCode = undefined
  }
  invite.replaceChildren()
}
async function shareLink() {
  if (busy) return
  lock(true)
  try {
    const { code, expiresAt } = await api('group', {})
    shareEnd = expiresAt
    await refresh()
    invite.replaceChildren()
    el(
      'p',
      invite,
      '',
      'Anyone with this link can add items for 30 minutes. Only you can check out. Creating a new link closes the old one.',
    )
    const url = el('input', invite)
    url.readOnly = true
    url.ariaLabel = 'Group link'
    url.value = location.origin + '/#join=' + code
    const copy = button(
      invite,
      'Copy link',
      async () => {
        try {
          await navigator.clipboard.writeText(url.value)
          copy.textContent = 'Copied'
        } catch {
          url.select()
          copy.textContent = 'Select and copy the link'
        }
      },
      'primary',
    )
    group.showModal()
  } catch (e) {
    notice(e.message)
  } finally {
    lock(false)
  }
}
function sharing(cart) {
  clearTimeout(shareTimer)
  const epoch = ++shareEpoch
  const panel = $('sharing')
  panel.replaceChildren()
  panel.hidden = !cart.items.length
  if (panel.hidden) {
    shareEnd = null
    return
  }
  if (!shareEnd || Date.parse(shareEnd) <= Date.now()) {
    button(panel, 'Start group order', shareLink)
    return
  }
  el(
    'small',
    panel,
    '',
    'Group open until ' +
      new Date(shareEnd).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
  )
  button(panel, 'New link', shareLink)
  button(panel, 'Stop sharing', async () => {
    if (busy) return
    lock(true)
    try {
      await api('group', undefined, 'DELETE')
      await refresh()
    } catch (e) {
      notice(e.message)
    } finally {
      lock(false)
    }
  })
  const poll = async () => {
    if (epoch !== shareEpoch) return
    if (!busy && !document.hidden) {
      try {
        const updated = await api('cart')
        if (epoch !== shareEpoch) return
        if (busy) {
          shareTimer = setTimeout(poll, 5000)
          return
        }
        if (JSON.stringify(updated.items) !== JSON.stringify(cart.items)) {
          clearActions()
          render(updated)
          notice('Group cart changed. Review it again before ordering.')
          return
        }
        if (Date.parse(shareEnd) <= Date.now()) {
          sharing(updated)
          return
        }
      } catch {
        notice('Group updates paused. Retrying…')
      }
    }
    if (epoch === shareEpoch) shareTimer = setTimeout(poll, 5000)
  }
  shareTimer = setTimeout(poll, 5000)
}
async function joinMenu(added) {
  if (!joinCode) return
  invite.replaceChildren()
  if (!group.open) group.showModal()
  const code = joinCode
  const caption = el('p', invite, '', 'Finding eligible dishes…')
  try {
    await guest()
    const menu = await api('group/menu', { code })
    if (!group.open || code !== joinCode) return
    caption.textContent =
      menu.restaurant + ' · The host reviews and places the order.'
    if (added) el('strong', invite, '', added + ' added to the group cart.')
    const diet = [...fields.diet.options].find(
      (o) => o.value === profile.diet,
    ).text
    button(
      invite,
      diet +
        ' · ' +
        (profile.allergens.map(friendly).join(', ') || 'No allergens set') +
        ' · Edit',
      () => {
        group.close()
        settings('edit')
      },
    )
    if (!menu.items.length)
      el(
        'p',
        invite,
        '',
        'No more dishes fit both profiles and the remaining host budget.',
      )
    for (const item of menu.items) {
      const row = el('div', invite, 'item')
      el('b', row, '', item.name + ' · ₹' + item.price)
      if (item.allergens.length)
        el(
          'div',
          row,
          '',
          'Contains ' + item.allergens.map(friendly).join(', '),
        )
      button(row, 'Add one', async () => {
        for (const b of invite.querySelectorAll('button')) b.disabled = true
        try {
          await api('group/items', { code, dishId: item.id })
          if (group.open) await joinMenu(item.name)
        } catch (e) {
          caption.textContent = e.message
          for (const b of invite.querySelectorAll('button')) b.disabled = false
        }
      })
    }
  } catch (e) {
    caption.textContent = e.message
  }
}
preferences()
render({ items: [] })
fetch('/health')
  .then((r) => r.json())
  .then((info) => {
    if (info.temporary)
      document.querySelector('footer small').textContent =
        'Temporary demo · Data resets when the server stops.'
  })
  .catch(() => notice('Unable to check server health.'))
if (token) {
  lock(true)
  try {
    profile = await api('profile')
    preferences()
    await refresh()
  } catch (e) {
    notice(e.message)
  } finally {
    lock(false)
  }
}
if (joinCode) await joinMenu()
