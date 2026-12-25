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
  await click('.step button:last-child')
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
  assert.deepEqual(errors, [])
  console.log(
    'PASS mobile layout, preferences, signup, logout, login, suggestions, cart edits, preview, approval, order history and cancellation',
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
