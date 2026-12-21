/* On a queue board an earlier press stays on show only while its entry has not changed
   since: sent, it reads "sent <time>"; unsent, it stays pressed and counted in the tray. */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, waitHealthy, makeApi, portFor } from './harness.js'

const PORT = portFor(import.meta.url)
const BASE = `http://127.0.0.1:${PORT}`
const DATA_DIR = mkdtempSync(join(tmpdir(), 'sf-standing-'))
const SLOW = { timeout: 120000 }
const FILED = new Date(Date.now() - 3600000).toISOString()

const api = makeApi(BASE)
let daemon
let browser

const merge = (question = 'merge #1 when green') => ({
  id: 'merge-1',
  pane: 'p1',
  kind: 'merge',
  question,
  options: [{ value: 'merge', label: 'Merge for me', recommended: true }, { value: 'hold', label: 'Hold' }],
  filed_at: FILED,
  status: 'open',
})
const other = { id: 'other', pane: 'p2', kind: 'merge', question: 'another ask', filed_at: FILED, status: 'open' }
const board = (entries, prs = []) => ({ campaign: 'c', entries, open_prs: prs })
const pr = (title) => ({ number: 7, url: 'https://example.com/pr/7', title })

before(async () => {
  daemon = startDaemon(PORT, DATA_DIR)
  await waitHealthy(BASE)
  browser = await (await import('puppeteer')).default.launch({ headless: 'new', args: ['--no-sandbox'] })
}, SLOW)

after(async () => {
  await browser?.close()
  daemon?.kill('SIGTERM')
})

async function open(name, data) {
  const source = join(DATA_DIR, `${name}.json`)
  writeFileSync(source, JSON.stringify(data))
  const key = (await api('POST', '/api/open', { template: 'queue', data: source })).data.key
  const page = await browser.newPage()
  await page.goto(`${BASE}/b/${key}`, { waitUntil: 'networkidle0', timeout: 60000 })
  let rounds = 1
  const publish = async (next) => {
    writeFileSync(source, JSON.stringify(next))
    await api('POST', `/api/b/${key}/publish`, { note: `round ${++rounds}` })
    await page.waitForFunction((n) => document.querySelectorAll('.sf-round-pill').length === n, {}, rounds)
  }
  const press = async (id, value) => {
    await page.click(`[data-widget-id="${id}"] [data-option="${value}"]`)
    await page.waitForFunction(() => document.querySelector('.sf-queue-count').textContent === '1')
  }
  const send = async () => {
    await page.click('.sf-send-now')
    await page.waitForFunction(() => document.querySelector('.sf-queue-count').textContent === '0')
  }
  const look = (id) => page.evaluate((id) => {
    const widget = document.querySelector(`[data-widget-id="${id}"]`)
    return {
      pressed: [...widget.querySelectorAll('[data-option][aria-pressed="true"]')].map((o) => o.dataset.option),
      chip: widget.querySelector('.sf-prior')?.textContent ?? null,
      unsent: widget.classList.contains('sf-recorded'),
      count: document.querySelector('.sf-queue-count').textContent,
    }
  }, id)
  return { key, page, publish, press, send, look }
}

const NOTHING = { pressed: [], chip: null, unsent: false, count: '0' }
// A clock time after "sent", whatever the locale: a missing send time would read "Invalid Date".
const SENT_TIME = /^sent .*\d{1,2}\D\d{2}/

test('a sent press stays on show while its entry is unchanged, and goes once the entry is reworded', SLOW, async () => {
  const b = await open('sent', board([merge()]))
  await b.press('merge-1', 'merge')
  await b.send()

  await b.publish(board([merge(), other]))
  const same = await b.look('merge-1')
  assert.deepEqual(same.pressed, ['merge'])
  assert.match(same.chip, SENT_TIME, 'the chip says when the press was sent')
  assert.equal(same.unsent, false)
  assert.deepEqual(await b.look('other'), NOTHING, 'an entry never pressed shows nothing')

  await b.publish(board([merge('merge #1: one check is red, merge anyway'), other]))
  assert.deepEqual(await b.look('merge-1'), NOTHING)
  await b.publish(board([merge('merge #1: one check is red, merge anyway')]))
  assert.deepEqual(await b.look('merge-1'), NOTHING, 'a press older than the rewording never comes back')
  await b.page.close()
})

test('an unsent press stays pressed and counted while its entry is unchanged, and is delivered as made', SLOW, async () => {
  const b = await open('unsent', board([merge()]))
  await b.press('merge-1', 'merge')

  await b.publish(board([merge(), other]))
  assert.deepEqual(await b.look('merge-1'), { pressed: ['merge'], chip: null, unsent: true, count: '1' })

  await b.send()
  const sent = (await api('GET', `/api/b/${b.key}/feedback?since=0`)).data.items
  assert.deepEqual(sent.map((i) => [i.widgetId, i.value, i.round]), [['merge-1', 'merge', 1]])
  const after = await b.look('merge-1')
  assert.deepEqual(after.pressed, ['merge'])
  assert.match(after.chip, SENT_TIME)
  assert.equal(after.unsent, false)
  await b.page.close()
})

test('a second press on an unchanged entry replaces the first, unsent and then sent', SLOW, async () => {
  const b = await open('again', board([merge()]))
  await b.press('merge-1', 'merge')
  await b.send()
  await b.publish(board([merge(), other]))

  await b.press('merge-1', 'hold')
  await b.publish(board([merge()]))
  assert.deepEqual(await b.look('merge-1'), { pressed: ['hold'], chip: null, unsent: true, count: '1' })

  await b.send()
  await b.publish(board([merge(), other]))
  const after = await b.look('merge-1')
  assert.deepEqual(after.pressed, ['hold'])
  assert.match(after.chip, SENT_TIME)
  await b.page.close()
})

test('an entry that leaves the queue and comes back word for word the same shows no earlier press', SLOW, async () => {
  const b = await open('back', board([merge()]))
  await b.press('merge-1', 'merge')
  await b.send()
  await b.publish(board([other]))
  await b.publish(board([merge(), other]))
  assert.deepEqual(await b.look('merge-1'), NOTHING)
  await b.page.close()
})

test('an open-PR row follows the same rule', SLOW, async () => {
  const b = await open('pr', board([], [pr('READY: nothing to decide')]))
  await b.press('pr-7', 'merge')
  await b.send()

  await b.publish(board([other], [pr('READY: nothing to decide')]))
  const same = await b.look('pr-7')
  assert.deepEqual(same.pressed, ['merge'])
  assert.match(same.chip, SENT_TIME)

  await b.publish(board([other], [pr('HOLD: left the merge queue, one check is red')]))
  assert.deepEqual(await b.look('pr-7'), NOTHING)
  await b.publish(board([other], [pr('READY: nothing to decide')]))
  assert.deepEqual(await b.look('pr-7'), NOTHING, 'the same title again is a new ask')
  await b.page.close()
})
