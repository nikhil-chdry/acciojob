import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import mongoose from 'mongoose'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import { createApp } from '../apps/server/src/app.ts'
import { seed } from '../packages/database/src/importer.ts'
import { Order } from '../packages/database/src/commerce.ts'
const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
let browser, server, page
try {
  await mongoose.connect(db.getUri('twiggy_web_test'))
  await seed()
  server = createApp(
    process.env.WEB_LIVE === '1'
      ? undefined
      : async ({ message }) => ({
          plan: {
            action: 'suggest',
            query: message.includes('salad') ? 'salad' : 'rasmalai',
          },
        }),
  ).listen(0, '127.0.0.1')
  await once(server, 'listening')
  browser = await chromium.launch({
    channel: process.env.TEST_CHANNEL || 'chrome',
    headless: true,
  })
  page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  // Stub device APIs so CI never records a microphone or plays audio.
  await page.addInitScript(() => {
    window.spoken = []
    window.speechSynthesis.speak = (u) => window.spoken.push(u.text)
    window.SpeechRecognition = class {
      start() {
        this.onresult({
          results: [[{ transcript: 'Show me rasmalai options' }]],
        })
        this.onend()
      }
    }
  })
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.setDefaultTimeout(process.env.WEB_LIVE === '1' ? 30000 : 10000)
  const click = (sel) => page.locator(sel).click()
  const wait = (sel) => page.locator(sel).waitFor()
  await page.goto('http://127.0.0.1:' + server.address().port)
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [
    [1360, 850],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    if (process.env.WEB_SHOTS)
      await page.screenshot({
        path: process.env.WEB_SHOTS + '/' + width + '.png',
      })
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  }
  await click('#mobileCart')
  await click('#edit')
  await page.fill('[name=budget]', '1500')
  await page.check('[value=peanut]')
  await click('#submit')
  await wait('#prefs b:text("Peanut")')
  await click('#closeCart')
  await page.setViewportSize({ width: 1360, height: 850 })
  await click('#login')
  await click('#switch')
  const email = 'tester@example.org',
    password = 'example only 1234'
  async function credentials() {
    await page.fill('[name=email]', email)
    await page.fill('[name=password]', password)
  }
  await credentials()
  await page.fill('[name=address]', 'Test street')
  await click('#submit')
  await wait('#user:text-is("T")')
  await click('#login')
  await click('#switch')
  await wait('#user:text-is("Sign in")')
  await click('#login')
  await credentials()
  await click('#submit')
  await wait('#user:text-is("T")')
  await click('#mic')
  assert.equal(await page.inputValue('#message'), 'Show me rasmalai options')
  await page.fill('#message', '')
  await click('#speak')
  if (process.env.WEB_LIVE === '1') {
    await click('.cards button:last-child')
    await wait('#send:enabled')
    await wait('#log summary')
    await wait('.actions button:first-child')
    console.log(
      'Live Gemini suggestions',
      await page.locator('#log').innerText(),
    )
  } else {
    await page.fill('#message', 'Show me salad options')
    await click('#send')
    await wait('#log :text("find a match")')
    await wait('#send:enabled')
    await page.fill('#message', 'Show me rasmalai options')
    await click('#send')
  }
  await wait('.actions button:first-child')
  await wait('#send:enabled')
  await click('.actions button:first-child')
  await wait('#basket .step')
  assert.equal(await page.locator('#badge').innerText(), '1')
  await wait('#send:enabled')
  assert.ok(
    await page.evaluate(
      () =>
        window.spoken.length >= 3 &&
        window.spoken.every((t) => !t.includes('Test street')),
    ),
  )
  await click('#sharing button')
  await wait('#invite input')
  const link = await page.inputValue('#invite input')
  await click('#dismiss')
  const friend = await browser.newPage({
    viewport: { width: 390, height: 844 },
  })
  friend.setDefaultTimeout(10000)
  await friend.goto(link)
  await friend.locator('#invite button:text("Edit")').click()
  await friend.check('[value=peanut]')
  await friend.locator('#submit').click()
  await friend.locator('#invite button:text("Peanut")').waitFor()
  await friend.locator('#invite .item button').first().click()
  await friend.locator('#invite strong').waitFor()
  assert.ok(
    !(await friend.locator('#invite').innerText()).includes('Test street'),
  )
  await wait('#badge:text-is("2")')
  assert.equal(await page.locator('.actions .primary').count(), 0)
  await click('#sharing button:text("Stop sharing")')
  await wait('#sharing button:text("Start group order")')
  await friend.reload()
  await friend.locator('#invite :text("Link expired")').waitFor()
  await friend.close()
  await click('.step button:last-child >> nth=0')
  await wait('#badge:text-is("3")')
  await click('.step button:first-child >> nth=0')
  await wait('#badge:text-is("2")')
  await click('#basket .primary')
  await wait('.actions .primary')
  await wait('#send:enabled')
  assert.equal(await Order.countDocuments(), 0)
  await click('.actions .primary')
  await wait('#badge:text-is("0")')
  await wait('.tracking:text("Placed")')
  await click('#orders')
  await wait('article')
  assert.equal(await Order.countDocuments(), 1)
  await click('article button')
  await wait('#send:enabled')
  await click('.actions button:first-child')
  await wait('#log :text("cancelled.")')
  await wait('.tracking:text("Cancelled")')
  assert.equal((await Order.findOne()).status, 'CANCELLED')
  await page.reload()
  await wait('#send:enabled')
  await click('#now')
  await wait('.actions button:first-child')
  await wait('#send:enabled')
  assert.equal(await page.locator('#badge').innerText(), '0')
  console.log(
    'Context',
    (await page.locator('.bubble:not(.mine)').innerText()).slice(0, 140),
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS mobile layout, preferences, signup, logout, login, voice API stubs, group add and revocation, suggestions, cart edits, preview, approval, order history and cancellation',
  )
} catch (e) {
  if (page) console.log((await page.locator('body').innerText()).slice(-650))
  throw e
} finally {
  await browser?.close()
  server?.close()
  await mongoose.disconnect()
  await db.stop()
}
