/* The note box's ready-made asks: a click queues the button's own text as an
   ordinary note at the selected spot, so the agent reads the instruction itself. */

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, waitHealthy, makeApi, portFor } from './harness.js'

const PORT = portFor(import.meta.url)
const BASE = `http://127.0.0.1:${PORT}`
const DATA_DIR = mkdtempSync(join(tmpdir(), 'sf-popasks-'))
const PAGE = join(DATA_DIR, 'page.html')
const LABELS = ['Explain this', 'Show the evidence', 'Draw this']

const api = makeApi(BASE)
let daemon
let key
let browser
let pg

before(async () => {
  writeFileSync(PAGE, '<h1>asks</h1><p id="one">the first claim</p><p id="two">the second claim, with a phrase to select</p><p id="three">the third claim</p>')
  daemon = startDaemon(PORT, DATA_DIR)
  await waitHealthy(BASE)
  key = (await api('POST', '/api/open', { file: PAGE, title: 'popover asks' })).data.key
  browser = await (await import('puppeteer')).default.launch({ headless: 'new' })
  pg = await browser.newPage()
  await pg.goto(`${BASE}/b/${key}`, { waitUntil: 'networkidle0' })
  if (!(await pg.evaluate("document.querySelector('.sf-annotate-toggle').classList.contains('sf-on')"))) {
    await pg.click('.sf-annotate-toggle')
  }
})

after(async () => {
  await browser?.close()
  daemon?.kill()
})

async function drafts() {
  const clientId = await pg.evaluate(() => localStorage.getItem('sf-client-id'))
  const { data } = await api('GET', `/api/b/${key}/state?clientId=${clientId}`)
  return data.feedback.filter((i) => i.state === 'draft')
}

const sidOf = (selector) => pg.evaluate((s) => document.querySelector(s).dataset.sid, selector)

test('the note box offers the three asks on one row above the comment field, with the comment field still focused', async () => {
  await pg.click('#one')
  const got = await pg.evaluate(() => ({
    labels: [...document.querySelectorAll('.sf-popover-ask')].map((b) => b.textContent),
    rows: new Set([...document.querySelectorAll('.sf-popover-ask')].map((b) => Math.round(b.getBoundingClientRect().top))).size,
    aboveField: Boolean(document.querySelector('.sf-popover-asks').compareDocumentPosition(document.querySelector('.sf-popover-text')) & Node.DOCUMENT_POSITION_FOLLOWING),
    focused: document.activeElement?.className,
  }))
  assert.deepEqual(got.labels, LABELS)
  assert.equal(got.rows, 1, 'the asks wrapped onto more than one row')
  assert.equal(got.aboveField, true)
  assert.equal(got.focused, 'sf-popover-text')
  await pg.keyboard.press('Escape')
  await pg.waitForFunction(() => !document.querySelector('.sf-popover'))
})

test('a click on an ask queues one note at the selected element whose text is that ask', async () => {
  for (const [i, selector] of ['#one', '#two', '#three'].entries()) {
    await pg.click(selector)
    const text = await pg.evaluate((n) => document.querySelectorAll('.sf-popover-ask')[n].title, i)
    assert.ok(text.startsWith(`${LABELS[i]}: `), `the ${LABELS[i]} text does not open on its label: ${text}`)
    await (await pg.$$('.sf-popover-ask'))[i].click()
    await pg.waitForSelector(`${selector} .sf-marker`)
    assert.equal(await pg.$('.sf-popover'), null, 'the note box stays open after the click')
    const mine = (await drafts()).filter((d) => d.comment === text)
    assert.equal(mine.length, 1, `${LABELS[i]} queued ${mine.length} notes`)
    assert.equal(mine[0].kind, 'annotation')
    assert.equal(mine[0].anchor.sid, await sidOf(selector))
  }
  assert.equal((await drafts()).length, 3)
})

test('words already typed ride along under the ask, and a selection is kept as the anchor', async () => {
  for (const d of await drafts()) await api('DELETE', `/api/b/${key}/feedback/${d.id}`)
  await pg.reload({ waitUntil: 'networkidle0' })
  // Drag across "a phrase to select": the release opens the box on that selection.
  const r = await pg.evaluate(() => {
    const node = document.querySelector('#two').firstChild
    const at = node.textContent.indexOf('a phrase to select')
    const range = document.createRange()
    range.setStart(node, at)
    range.setEnd(node, at + 'a phrase to select'.length)
    const { x, y, width, height } = range.getBoundingClientRect()
    return { x, y, width, height }
  })
  await pg.mouse.move(r.x, r.y + r.height / 2)
  await pg.mouse.down()
  await pg.mouse.move(r.x + r.width, r.y + r.height / 2, { steps: 8 })
  await pg.mouse.up()
  await pg.waitForSelector('.sf-popover-text')
  await pg.type('.sf-popover-text', 'which run was this')
  const text = await pg.evaluate(() => document.querySelectorAll('.sf-popover-ask')[1].title)
  await (await pg.$$('.sf-popover-ask'))[1].click()
  await pg.waitForSelector('#two .sf-marker')
  const queued = await drafts()
  assert.equal(queued.length, 1)
  assert.equal(queued[0].comment, `${text}\n\nwhich run was this`)
  assert.equal(queued[0].anchor.quote, 'a phrase to select')
})

test('noteButtons in config.json sets the asks: its text for a label, the built-in text where none is given', async () => {
  for (const d of await drafts()) await api('DELETE', `/api/b/${key}/feedback/${d.id}`)
  const builtIn = await pg.evaluate(() => {
    document.querySelector('#three').click()
    return document.querySelectorAll('.sf-popover-ask')[2].title
  })
  writeFileSync(join(DATA_DIR, 'config.json'), JSON.stringify({
    noteButtons: [
      { label: 'Explain this', text: '/explain' },
      { label: 'Draw this' },
      { label: 'Shorter', text: 'Cut this to half its length.' },
      { label: 'No text and not built in' },
      { text: 'no label' },
    ],
  }))
  await pg.reload({ waitUntil: 'networkidle0' })
  await pg.click('#one')
  const asks = await pg.evaluate(() => [...document.querySelectorAll('.sf-popover-ask')].map((b) => [b.textContent, b.title]))
  assert.deepEqual(asks, [['Explain this', '/explain'], ['Draw this', builtIn], ['Shorter', 'Cut this to half its length.']])
  await (await pg.$$('.sf-popover-ask'))[0].click()
  await pg.waitForSelector('#one .sf-marker')
  assert.deepEqual((await drafts()).map((d) => d.comment), ['/explain'])

  writeFileSync(join(DATA_DIR, 'config.json'), JSON.stringify({ noteButtons: [] }))
  await pg.reload({ waitUntil: 'networkidle0' })
  await pg.click('#two')
  const row = await pg.evaluate(() => ({
    asks: document.querySelectorAll('.sf-popover-ask').length,
    height: document.querySelector('.sf-popover-asks').getBoundingClientRect().height,
  }))
  assert.deepEqual(row, { asks: 0, height: 0 }, 'an empty list must leave no row above the comment field')
})
