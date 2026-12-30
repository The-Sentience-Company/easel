/* The index lists every board in one column; a queue is the one the reader looks for first. */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, waitHealthy, makeApi, portFor } from './harness.js'

const PORT = portFor(import.meta.url)
const BASE = `http://127.0.0.1:${PORT}`
const DIR = mkdtempSync(join(tmpdir(), 'sf-index-queue-'))
const SLOW = { timeout: 120000 }
const api = makeApi(BASE)
let daemon
let browser

before(async () => {
  daemon = startDaemon(PORT, DIR)
  await waitHealthy(BASE)
  browser = await (await import('puppeteer')).default.launch({ headless: 'new', args: ['--no-sandbox'] })
}, SLOW)

after(async () => {
  await browser?.close()
  daemon?.kill('SIGTERM')
})

test('only a queue board has its name in the accent colour, in both themes', SLOW, async () => {
  const open = (template, title, body) => {
    const data = join(DIR, `${template}.json`)
    writeFileSync(data, JSON.stringify(body))
    return api('POST', '/api/open', { template, data, title })
  }
  await open('queue', 'Decision queue', { campaign: 'c', entries: [] })
  await open('page', 'A page', { title: 'A page', html: '<p>one</p>' })

  const page = await browser.newPage()
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    await page.goto(BASE, { waitUntil: 'load' })
    await page.waitForFunction(() => document.querySelectorAll('.row .name').length === 2)
    const look = await page.evaluate(() => ({
      text: getComputedStyle(document.body).color,
      names: Object.fromEntries([...document.querySelectorAll('.row .name')].map((n) => [n.textContent, getComputedStyle(n).color])),
    }))
    assert.equal(look.names['A page'], look.text, `${scheme}: other boards keep the text colour`)
    assert.notEqual(look.names['Decision queue'], look.text, `${scheme}: a queue stands out`)
  }
})
