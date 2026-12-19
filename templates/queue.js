/* queue template — per-campaign decision queue: open asks with vote widgets,
   parked backlog ideas, review stamps, and open PRs in merge-dependency order. */

import { createHash } from 'node:crypto'
import { esc, attr, markdown, inline, widget, badge, table, makeIdGuard, requireObject, requireArray, requireString, fail } from './_html.js'

export const name = 'queue'

const KIND_TONES = { decision: 'info', review: 'warning', merge: 'success' }
const STATUSES = new Set(['open', 'answered'])
const DEFAULT_OPTIONS = ['approve', 'reject', 'discuss']
const TITLE_MAX_CHARS = 80
const LABEL_MAX_WORDS = 5
const BODY_COLLAPSE_CHARS = 400

// Everything the reader sees of one item. An earlier press stays on show only while this holds.
const printOf = (...shown) => createHash('sha1').update(JSON.stringify(shown)).digest('hex').slice(0, 12)

export function formatAge(ms) {
  const m = Math.floor(ms / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m`
  if (m < 2880) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}

function validateEntry(e, i) {
  requireObject(e, `queue.entries[${i}]`)
  const path = `queue.entries[${i}]`
  requireString(e.id, `${path}.id`)
  requireString(e.pane, `${path}.pane`)
  requireString(e.question, `${path}.question`)
  const kind = requireString(e.kind, `${path}.kind`)
  if (!(kind in KIND_TONES)) fail(`${path}.kind must be one of ${Object.keys(KIND_TONES).join(', ')}, got "${kind}"`)
  const status = requireString(e.status, `${path}.status`)
  if (!STATUSES.has(status)) fail(`${path}.status must be one of ${[...STATUSES].join(', ')}, got "${status}"`)
  const filedMs = Date.parse(requireString(e.filed_at, `${path}.filed_at`))
  if (Number.isNaN(filedMs)) fail(`${path}.filed_at must be an ISO-8601 timestamp, got "${e.filed_at}"`)
  if (e.context_link !== undefined) requireString(e.context_link, `${path}.context_link`)
  if (e.read_first !== undefined) {
    requireObject(e.read_first, `${path}.read_first`)
    requireString(e.read_first.url, `${path}.read_first.url`)
    requireString(e.read_first.title, `${path}.read_first.title`)
    if (e.read_first.by !== undefined) requireString(e.read_first.by, `${path}.read_first.by`)
  }
  if (e.title !== undefined) requireString(e.title, `${path}.title`)
  if (e.body !== undefined) requireString(e.body, `${path}.body`)
  if (status === 'open' && kind !== 'merge' && !e.body && !e.context_link) {
    fail(`${path} is an open ${kind} with no body and no context_link — the reader would be voting on one sentence; attach the brief or link the board that holds it`)
  }
  if (status === 'open' && e.title && (e.title.length > TITLE_MAX_CHARS || e.title.includes('?'))) {
    fail(`${path}.title is ${e.title.length} chars${e.title.includes('?') ? ' and asks a question' : ''} — the title is a few words above the badges; the question already renders in bold under it, so drop the title or cut it to a label`)
  }
  if (status === 'open' && kind !== 'merge' && e.body && e.body.length > BODY_COLLAPSE_CHARS && !e.read_first) {
    fail(`${path}.body is ${e.body.length} chars with no read_first — that is a relay of another agent's work; that agent publishes its own board and the card links it as read_first, with a body of a few sentences`)
  }
  if (status === 'open' && e.options !== undefined) {
    for (const [j, o] of requireArray(e.options, `${path}.options`).entries()) {
      const label = typeof o === 'string' ? o : (o?.label ?? o?.value)
      const n = typeof label === 'string' ? label.trim().split(/\s+/).length : 0
      if (n > LABEL_MAX_WORDS) {
        fail(`${path}.options[${j}].label is ${n} words — the button is the two or three words the reader picks; the consequence goes in "basis", which renders above the buttons`)
      }
    }
  }
  if (e.resolution !== undefined) requireString(e.resolution, `${path}.resolution`)
  if (e.resolved_at !== undefined) requireString(e.resolved_at, `${path}.resolved_at`)
  if (status === 'open' && (e.resolution !== undefined || e.resolved_at !== undefined)) {
    fail(`${path} carries a resolution but is still status "open", so it renders under "Waiting on you" as though nobody had answered it — set status to "answered"`)
  }
  if (e.options !== undefined && requireArray(e.options, `${path}.options`).length === 0) {
    fail(`${path}.options must not be empty — omit it for the approve/reject/discuss default`)
  }
  return { ...e, filedMs }
}

// The daemon chrome re-renders [data-live-age] from datetime, so the age stays
// live; the text here is only the age as of publish.
function ageMarkup(filedMs) {
  const iso = new Date(filedMs).toISOString()
  return `<time class="sd-muted" datetime="${attr(iso)}" data-live-age>waiting ${formatAge(Date.now() - filedMs)}</time>`
}

function entryBody(body) {
  if (!body) return ''
  if (body.length <= BODY_COLLAPSE_CHARS) return markdown(body)
  return `<details class="sd-collapse"><summary>the brief</summary><div class="sd-collapse-body">${markdown(body)}</div></details>`
}

// The orientation is a board by the agent that did the work; the card links
// it instead of carrying a relay of it.
function readFirst(r) {
  return `<p class="sd-read-first">Read first: <a href="${attr(r.url)}">${esc(r.title)}</a>${r.by ? `<span class="sd-muted"> by ${esc(r.by)}</span>` : ''}</p>`
}

function entryCard(e, i, uniqueId) {
  const open = e.status === 'open'
  const meta = [
    badge(e.kind, KIND_TONES[e.kind]),
    `<span class="sd-badge"><span class="sd-badge-key">pane</span><span class="sd-badge-value">${esc(e.pane)}</span></span>`,
    open ? ageMarkup(e.filedMs) : badge('answered', 'success'),
    e.context_link ? `<a href="${attr(e.context_link)}">context</a>` : '',
  ].filter(Boolean).join('')
  return [
    `<div class="sd-card${open ? ' sd-accent' : ''}">`,
    e.title ? `<div class="sd-card-title">${esc(e.title)}</div>` : '',
    `<div class="sd-row sd-badge-row">${meta}</div>`,
    e.read_first ? readFirst(e.read_first) : '',
    open ? `<p><strong>${inline(e.question)}</strong></p>` : `<p class="sd-muted">${inline(e.question)}</p>`,
    entryBody(e.body),
    open
      ? widget({
          type: 'decision',
          id: uniqueId(e.id, `queue.entries[${i}].id`),
          options: e.options ?? DEFAULT_OPTIONS,
          print: printOf(e.kind, e.pane, e.title, e.read_first, e.question, e.body, e.options, e.context_link, e.filed_at),
        })
      : '',
    '</div>',
  ].filter(Boolean).join('\n')
}

function stampRows(stamps) {
  return stamps.map((s, i) => {
    requireObject(s, `queue.review_stamps[${i}]`)
    const artifact = requireString(s.artifact, `queue.review_stamps[${i}].artifact`)
    const last = requireString(s.last_reviewed_version, `queue.review_stamps[${i}].last_reviewed_version`)
    const current = requireString(s.current_version, `queue.review_stamps[${i}].current_version`)
    const status = last === current ? badge('current', 'success') : badge('changed since review', 'warning')
    return [esc(artifact), esc(last), esc(current), status]
  })
}

function boardRows(boards) {
  return boards.map((b, i) => {
    requireObject(b, `queue.boards[${i}]`)
    const title = requireString(b.title, `queue.boards[${i}].title`)
    const url = requireString(b.url, `queue.boards[${i}].url`)
    if (b.note !== undefined) requireString(b.note, `queue.boards[${i}].note`)
    return [`<a href="${attr(url)}">${esc(title)}</a>`, b.note ? esc(b.note) : '—']
  })
}

function backlogRows(backlog, uniqueId) {
  return backlog.map((b, i) => {
    requireObject(b, `queue.backlog[${i}]`)
    const path = `queue.backlog[${i}]`
    const id = requireString(b.id, `${path}.id`)
    const title = requireString(b.title, `${path}.title`)
    const source = requireString(b.source, `${path}.source`)
    const build = widget({ type: 'decision', id: uniqueId(`backlog-${id}`, `${path}.id`), options: [{ value: 'build', label: 'Build this' }], print: printOf(title, source) })
    return [esc(title), esc(source), build]
  })
}

function prRows(prs, uniqueId) {
  return prs.map((p, i) => {
    requireObject(p, `queue.open_prs[${i}]`)
    const path = `queue.open_prs[${i}]`
    if (typeof p.number !== 'number' && typeof p.number !== 'string') fail(`${path}.number must be a number or string`)
    const url = requireString(p.url, `${path}.url`)
    const title = requireString(p.title, `${path}.title`)
    if (p.pane !== undefined) requireString(p.pane, `${path}.pane`)
    const blocked = p.blocked_by !== undefined && p.blocked_by !== null ? `waits on #${esc(p.blocked_by)}` : '—'
    // `merge` asks the listener to merge; `merged` says the reader already did.
    const mergeWidget = widget({
      type: 'decision',
      id: uniqueId(`pr-${p.number}`, `${path}.number`),
      options: [{ value: 'merge', label: 'Merge for me' }, { value: 'merged', label: 'I merged it' }],
      print: printOf(url, title, p.pane, p.blocked_by),
    })
    return [`<a href="${attr(url)}">#${esc(p.number)}</a>`, esc(title), p.pane ? esc(p.pane) : '—', blocked, mergeWidget]
  })
}

function cardRows(cards) {
  return cards.map((c, i) => {
    const path = `queue.cards[${i}]`
    requireObject(c, path)
    const title = requireString(c.title, `${path}.title`)
    const status = requireString(c.status, `${path}.status`)
    if (c.url !== undefined) requireString(c.url, `${path}.url`)
    if (c.note !== undefined) requireString(c.note, `${path}.note`)
    const tone = /merged|ready/i.test(status) && !/hold/i.test(status) ? 'success' : /hold|blocked/i.test(status) ? 'warning' : 'info'
    return [c.url ? `<a href="${attr(c.url)}">${esc(title)}</a>` : esc(title), badge(status, tone), c.note ? esc(c.note) : '—']
  })
}

export function render(data) {
  requireObject(data, 'queue')
  const campaign = requireString(data.campaign, 'queue.campaign')
  const entries = requireArray(data.entries ?? [], 'queue.entries').map(validateEntry)
  const stamps = requireArray(data.review_stamps ?? [], 'queue.review_stamps')
  const prs = requireArray(data.open_prs ?? [], 'queue.open_prs')
  const boards = requireArray(data.boards ?? [], 'queue.boards')
  const backlog = requireArray(data.backlog ?? [], 'queue.backlog')
  const cards = requireArray(data.cards ?? [], 'queue.cards')
  const uniqueId = makeIdGuard('queue')

  const open = entries.filter((e) => e.status === 'open')
  const answered = entries.filter((e) => e.status === 'answered')

  const openHtml = [
    '<section class="sd-section">',
    `<h2>Waiting on you <span class="sd-count">${open.length}</span></h2>`,
    open.length
      ? open.map((e) => entryCard(e, entries.indexOf(e), uniqueId)).join('\n')
      : '<p class="sd-muted">Nothing waiting.</p>',
    '</section>',
  ].join('\n')

  const backlogHtml = backlog.length
    ? [
        '<section class="sd-section">',
        '<details class="sd-collapse">',
        `<summary>Backlog (parked) <span class="sd-count">${backlog.length}</span></summary>`,
        `<div class="sd-collapse-body">${table(['Idea', 'Where it came from', 'Build'], backlogRows(backlog, uniqueId))}</div>`,
        '</details>',
        '</section>',
      ].join('\n')
    : ''

  const answeredHtml = answered.length
    ? [
        '<section class="sd-section">',
        '<details class="sd-collapse">',
        `<summary>Answered <span class="sd-count">${answered.length}</span></summary>`,
        `<div class="sd-collapse-body">${answered.map((e) => entryCard(e, entries.indexOf(e), uniqueId)).join('\n')}</div>`,
        '</details>',
        '</section>',
      ].join('\n')
    : ''

  const stampsHtml = stamps.length
    ? [
        '<section class="sd-section">',
        `<h2>Review stamps <span class="sd-count">${stamps.length}</span></h2>`,
        table(['Artifact', 'Last reviewed', 'Current', 'Status'], stampRows(stamps)),
        '</section>',
      ].join('\n')
    : ''

  const boardsHtml = boards.length
    ? [
        '<section class="sd-section">',
        `<h2>Project boards <span class="sd-count">${boards.length}</span></h2>`,
        table(['Board', 'What it holds'], boardRows(boards)),
        '</section>',
      ].join('\n')
    : ''

  const prsHtml = prs.length
    ? [
        '<section class="sd-section">',
        `<h2>Open PRs, in merge order <span class="sd-count">${prs.length}</span></h2>`,
        table(['PR', 'Title', 'Pane', 'Waits on', 'Merge'], prRows(prs, uniqueId)),
        '</section>',
      ].join('\n')
    : ''

  const cardsHtml = cards.length
    ? [
        '<section class="sd-section">',
        `<h2>Campaign status <span class="sd-count">${cards.length}</span></h2>`,
        data.cards_summary ? `<p>${esc(requireString(data.cards_summary, 'queue.cards_summary'))}</p>` : '',
        table(['Card', 'Status', 'What it does'], cardRows(cards)),
        '</section>',
      ].filter(Boolean).join('\n')
    : ''

  return [
    `<h1>Decision queue — ${esc(campaign)}</h1>`,
    openHtml,
    backlogHtml,
    answeredHtml,
    stampsHtml,
    prsHtml,
    boardsHtml,
    cardsHtml,
  ].filter(Boolean).join('\n')
}
