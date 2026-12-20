/* A press left unsent when a new round lands stays an unsent press: the Send tray
   lists and counts it, and the page never draws it as an answer from that round. */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, waitHealthy, makeApi, portFor } from './harness.js'

const PORT = portFor(import.meta.url)
const BASE = `http://127.0.0.1:${PORT}`
const DATA_DIR = mkdtempSync(join(tmpdir(), 'sf-priordraft-'))
const SLOW = { timeout: 120000 }

const api = makeApi(BASE)
let daemon
let browser

const queue = (note) => ({
  campaign: 'c',
  entries: [{
    id: 'merge-1',
    pane: 'p1',
    kind: 'merge',
    question: `merge #1 ${note}`,
    options: [{ value: 'merge', label: 'Merge for me', recommended: true }, { value: 'hold', label: 'Hold' }],
    filed_at: new Date().toISOString(),
    status: 'open',
  }],
})

before(async () => {
  daemon = startDaemon(PORT, DATA_DIR)
  await waitHealthy(BASE)
  browser = await (await import('puppeteer')).default.launch({ headless: 'new', args: ['--no-sandbox'] })
}, SLOW)

after(async () => {
  await browser?.close()
  daemon?.kill('SIGTERM')
})

const look = (page) => page.evaluate(() => {
  const widget = document.querySelector('[data-widget-id="merge-1"]')
  return {
    pressed: [...widget.querySelectorAll('[data-option][aria-pressed="true"]')].map((o) => o.dataset.option),
    chip: widget.querySelector('.sf-prior')?.textContent ?? null,
    count: document.querySelector('.sf-queue-count').textContent,
    rows: [...document.querySelectorAll('.sf-queue-item.sf-item-draft .sf-item-comment')].map((n) => n.textContent),
  }
})

test('a press left unsent when the next round lands stays in the Send tray and is not drawn as an answer', SLOW, async () => {
  const source = join(DATA_DIR, 'queue.json')
  writeFileSync(source, JSON.stringify(queue('r1')))
  const key = (await api('POST', '/api/open', { template: 'queue', data: source })).data.key
  const page = await browser.newPage()
  await page.goto(`${BASE}/b/${key}`, { waitUntil: 'networkidle0', timeout: 60000 })
  await page.click('[data-widget-id="merge-1"] [data-option="merge"]')
  await page.waitForFunction(() => document.querySelector('.sf-queue-count').textContent === '1')

  writeFileSync(source, JSON.stringify(queue('r2')))
  await api('POST', `/api/b/${key}/publish`, { note: 'round 2' })
  await page.waitForFunction(() => document.querySelectorAll('.sf-round-pill').length === 2)

  const after = await look(page)
  assert.deepEqual(after.pressed, [], 'an unsent press is not drawn as the chosen button')
  assert.equal(after.chip, null, 'an unsent press gets no "r1: merge" chip')
  assert.equal(after.count, '1', 'the tray still counts the unsent press')
  assert.deepEqual(after.rows, ['merge-1: merge'])

  await page.click('.sf-send-now')
  await page.waitForFunction(() => document.querySelector('.sf-queue-count').textContent === '0')
  const sent = (await api('GET', `/api/b/${key}/feedback?since=0`)).data.items
  assert.deepEqual(sent.map((i) => [i.widgetId, i.value, i.round]), [['merge-1', 'merge', 1]])
  await page.close()
})

test('an open queue entry pressed and sent on round 1 shows no earlier press once round 2 lands', SLOW, async () => {
  const source = join(DATA_DIR, 'queue-sent.json')
  writeFileSync(source, JSON.stringify(queue('r1')))
  const key = (await api('POST', '/api/open', { template: 'queue', data: source })).data.key
  const page = await browser.newPage()
  await page.goto(`${BASE}/b/${key}`, { waitUntil: 'networkidle0', timeout: 60000 })
  await page.click('[data-widget-id="merge-1"] [data-option="merge"]')
  await page.waitForFunction(() => document.querySelector('.sf-queue-count').textContent === '1')
  await page.click('.sf-send-now')
  await page.waitForFunction(() => document.querySelector('.sf-queue-count').textContent === '0')

  writeFileSync(source, JSON.stringify(queue('r2')))
  await api('POST', `/api/b/${key}/publish`, { note: 'round 2' })
  await page.waitForFunction(() => document.querySelectorAll('.sf-round-pill').length === 2)

  const after = await look(page)
  assert.deepEqual(after.pressed, [], 'the round-1 press is not drawn as the chosen button')
  assert.equal(after.chip, null, 'no "r1: merge" chip on an entry still open')
  assert.equal(await page.$eval('[data-widget-id="merge-1"]', (w) => w.classList.contains('sf-prior-answered')), false)
  await page.close()
})
