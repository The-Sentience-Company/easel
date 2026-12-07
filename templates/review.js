/* review template — sections of prose, decisions with working submit, votes. */

import { esc, attr, markdown, widget, badge, makeIdGuard, requireObject, requireArray, requireString, fail } from './_html.js'

export const name = 'review'

const CALLOUT_TONES = ['info', 'success', 'warning', 'error']

const renderBadges = (badges, path) => requireArray(badges ?? [], path)
  .map((b) => {
    const label = typeof b === 'string' ? b : b.label
    const tone = typeof b === 'string' ? null : b.tone
    return badge(label, tone, `${path} tone`)
  }).join('')

/** More than three boxes, or any box with a table, a fence or a long body, stack
    in one column: side by side they clip tables and wrap paragraphs word by word. */
const DENSE_WORDS = 90
const isDense = (body) => /\n\s*\|/.test(body) || /```/.test(body) || body.split(/\s+/).filter(Boolean).length > DENSE_WORDS
const gridClass = (bodies) => (bodies.length > 3 || bodies.some(isDense)) ? 'sd-grid sd-grid-stack' : 'sd-grid'

/** Layout blocks under a section's prose: a cards grid, callouts, an island, or a fold. */
const renderBlocks = (blocks, path, sectionBody) => requireArray(blocks, path).map((b, j) => {
  const p = `${path}[${j}]`
  requireObject(b, p)
  if (b.kind === 'cards') {
    const items = requireArray(b.items, `${p}.items`)
    if (items.length === 0) fail(`${p}.items must not be empty`)
    return `<div class="${gridClass(items.map((c) => String(c?.body ?? '')))}">${items.map((c, k) => {
      const cp = `${p}.items[${k}]`
      requireObject(c, cp)
      const badges = renderBadges(c.badges, `${cp}.badges`)
      return [
        '<div class="sd-card">',
        `<div class="sd-card-title">${esc(requireString(c.title, `${cp}.title`))}</div>`,
        badges ? `<div class="sd-row">${badges}</div>` : '',
        markdown(c.body ?? ''),
        '</div>',
      ].filter(Boolean).join('')
    }).join('')}</div>`
  }
  if (b.kind === 'callouts') {
    const items = requireArray(b.items, `${p}.items`)
    if (items.length === 0) fail(`${p}.items must not be empty`)
    const rendered = items.map((c, k) => {
      const cp = `${p}.items[${k}]`
      requireObject(c, cp)
      if (c.tone !== undefined && !CALLOUT_TONES.includes(c.tone)) {
        fail(`${cp}.tone must be one of ${CALLOUT_TONES.join(', ')}, got "${c.tone}"`)
      }
      return [
        `<div class="sd-callout${c.tone ? ` sd-callout-${c.tone}` : ''}">`,
        c.title ? `<div class="sd-callout-title">${esc(c.title)}</div>` : '',
        markdown(c.body ?? ''),
        '</div>',
      ].filter(Boolean).join('')
    })
    // One callout boxes a thing off on its own; two or more sit side by side.
    return rendered.length === 1 ? rendered[0] : `<div class="${gridClass(items.map((c) => String(c.body ?? '')))}">${rendered.join('')}</div>`
  }
  if (b.kind === 'island') {
    requireString(b.html, `${p}.html`)
    if (b.height !== undefined && !(Number.isFinite(b.height) && b.height > 0)) fail(`${p}.height must be a positive number`)
    const title = b.title ? ` data-island-title="${attr(b.title)}"` : ''
    const height = b.height ? ` data-island-height="${b.height}"` : ''
    return `<div data-island${title}${height}>${b.html}</div>`
  }
  if (b.kind === 'fold') {
    // A fold backs a claim in the section's prose, so a section without prose has nothing to fold under.
    if (!String(sectionBody ?? '').trim()) fail(`${p}: a fold backs a claim in the section's body, and this section has none — state the claim in body, or keep the folded text off the board`)
    return [
      '<details class="sd-collapse sd-fold">',
      `<summary>${esc(requireString(b.title, `${p}.title (what is inside, so the reader can skip it unopened)`))}</summary>`,
      `<div class="sd-collapse-body">${markdown(requireString(b.body, `${p}.body`))}</div>`,
      '</details>',
    ].join('')
  }
  fail(`${p}.kind must be cards, callouts, island, or fold`)
})

/** Sections before the first `tab` stay above the tab bar; from there on every
    section names its tab, and a tab's sections sit together. */
const groupTabs = (sections, htmls) => {
  const first = sections.findIndex((s) => s?.tab !== undefined)
  if (first === -1) return htmls.join('\n')
  const tabs = []
  sections.slice(first).forEach((s, k) => {
    const i = first + k
    const label = requireString(s.tab, `review.sections[${i}].tab`)
    const last = tabs[tabs.length - 1]
    if (last?.label === label) return last.htmls.push(htmls[i])
    if (tabs.some((t) => t.label === label)) fail(`review.sections[${i}].tab "${label}" reopens an earlier tab — keep each tab's sections together`)
    tabs.push({ label, htmls: [htmls[i]] })
  })
  if (tabs.length < 2) fail(`review: tabs need at least two different labels, got only "${tabs[0].label}"`)
  return [
    ...htmls.slice(0, first),
    ...tabs.map((t) => `<div data-tab="${attr(t.label)}">\n${t.htmls.join('\n')}\n</div>`),
  ].join('\n')
}

/** `legacy` is set by the daemon for boards opened before decisions carried a
    frame, so a running board keeps publishing; a new board is held to it. */
export function render(data, { legacy = false } = {}) {
  requireObject(data, 'review')
  requireString(data.title, 'review.title')
  if (!legacy || data.about !== undefined) {
    requireString(data.about, 'review.about (what the work is, before any ask: what it does for a person, what was wrong, what this round changes)')
  }

  const sections = requireArray(data.sections ?? [], 'review.sections')
  const decisions = requireArray(data.decisions ?? [], 'review.decisions')
  const votes = requireArray(data.votes ?? [], 'review.votes')
  const metrics = requireArray(data.metrics ?? [], 'review.metrics')

  if (sections.length === 0 && decisions.length === 0 && votes.length === 0) {
    fail('review: needs at least one of sections, decisions, or votes')
  }
  if (metrics.length && sections.length === 0) {
    fail('review: metrics frame the sections below them — a board of only metrics has nothing to frame')
  }

  const uniqueId = makeIdGuard('review')
  // One "Why you decide" line per decision: a sentence true of every decision
  // on the board names none of them.
  const whyYouSeen = new Map()

  const renderDecision = (d, path) => {
    requireObject(d, path)
    const options = requireArray(d.options, `${path}.options`)
    const framed = !legacy || (d.what !== undefined && d.why_you !== undefined)
    if (framed) {
      requireString(d.what, `${path}.what (one sentence: what a person gets or sees when this ships)`)
      requireString(d.why_you, `${path}.why_you (one sentence: why the reader decides this, or what it costs if wrong)`)
      const line = d.why_you.trim().toLowerCase()
      if (whyYouSeen.has(line)) fail(`${path}.why_you repeats ${whyYouSeen.get(line)}.why_you word for word — each decision's line names what that decision alone decides, or what goes wrong if it is wrong`)
      whyYouSeen.set(line, path)
      options.forEach((o, i) => {
        if (typeof o === 'string' || typeof o.basis !== 'string' || !o.basis.trim()) {
          fail(`${path}.options[${i}].basis must be a non-empty string: what picking this option changes for a user or the reader`)
        }
      })
    }
    return [
      '<div class="sd-card">',
      d.detail ? `<div class="sd-muted">${markdown(d.detail)}</div>` : '',
      widget({
        type: 'decision',
        id: uniqueId(d.id, `${path}.id`),
        prompt: requireString(d.question, `${path}.question`),
        help: d.context,
        options,
        frame: framed ? { what: d.what, why_you: d.why_you } : undefined,
      }),
      '</div>',
    ].filter(Boolean).join('\n')
  }

  const renderVote = (v, path) => {
    requireObject(v, path)
    return widget({
      type: v.type === 'approve' ? 'approve' : 'vote',
      id: uniqueId(v.id, `${path}.id`),
      prompt: requireString(v.question, `${path}.question`),
      help: v.context,
      options: requireArray(v.options ?? ['yes', 'no'], `${path}.options`),
    })
  }

  const head = [
    `<h1>${esc(data.title)}</h1>`,
    data.summary ? `<div class="sd-muted">${markdown(data.summary)}</div>` : '',
    data.about ? `<div class="sd-about"><div class="sd-about-title">What this is</div>${markdown(data.about)}</div>` : '',
  ].filter(Boolean).join('\n')

  const metricsHtml = metrics.length
    ? `<section class="sd-section"><div class="sd-metrics">${
        metrics.map((m, i) => {
          requireObject(m, `review.metrics[${i}]`)
          requireString(m.label, `review.metrics[${i}].label`)
          if (m.value === undefined || m.value === null) fail(`review.metrics[${i}].value is required`)
          return [
            '<div class="sd-metric">',
            `<div class="sd-metric-label">${esc(m.label)}</div>`,
            `<div class="sd-metric-value">${esc(m.value)}</div>`,
            m.note ? `<div class="sd-metric-note">${esc(m.note)}</div>` : '',
            '</div>',
          ].filter(Boolean).join('')
        }).join('')
      }</div></section>`
    : ''

  const sectionHtmls = sections.map((s, i) => {
    requireObject(s, `review.sections[${i}]`)
    requireString(s.heading, `review.sections[${i}].heading`)
    const body = markdown(s.body ?? '')
    const badges = renderBadges(s.badges, `review.sections[${i}].badges`)
    const blocks = renderBlocks(s.blocks ?? [], `review.sections[${i}].blocks`, s.body).join('\n')
    const inlineDecisions = requireArray(s.decisions ?? [], `review.sections[${i}].decisions`)
      .map((d, j) => renderDecision(d, `review.sections[${i}].decisions[${j}]`)).join('\n')
    const inlineVotes = requireArray(s.votes ?? [], `review.sections[${i}].votes`)
      .map((v, j) => renderVote(v, `review.sections[${i}].votes[${j}]`)).join('\n')
    return [
      '<section class="sd-section">',
      `<h2>${esc(s.heading)}</h2>`,
      badges ? `<div class="sd-row">${badges}</div>` : '',
      body,
      blocks,
      inlineDecisions,
      inlineVotes,
      '</section>',
    ].filter(Boolean).join('\n')
  })
  const sectionHtml = groupTabs(sections, sectionHtmls)

  const decisionHtml = decisions.length
    ? [
        '<section class="sd-section">',
        '<h2>Decisions</h2>',
        decisions.map((d, i) => renderDecision(d, `review.decisions[${i}]`)).join('\n'),
        '</section>',
      ].join('\n')
    : ''

  const voteHtml = votes.length
    ? [
        '<section class="sd-section">',
        '<h2>Votes</h2>',
        votes.map((v, i) => renderVote(v, `review.votes[${i}]`)).join('\n'),
        '</section>',
      ].join('\n')
    : ''

  return [head, metricsHtml, sectionHtml, decisionHtml, voteHtml].filter(Boolean).join('\n')
}
