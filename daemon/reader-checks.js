/* What a cold reader trips on, found by pattern on the built html. Advisory
   only: publish prints each finding with its rule and refuses nothing. */

const strip = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
const words = (s) => strip(s).split(/\s+/).filter(Boolean)

const POINTERS = /\b(see round \d+|as (?:we )?discussed|your round[- ]\d+ ruling|full (?:text|note): \/|section \d+[a-z]? of the (?:approved|earlier)|on the other board)\b/gi
const RULES = {
  wall: 'Every paragraph takes the shape of what it is made of (authoring.md)',
  shorthand: 'Gloss every internal name, the first time it appears (authoring.md)',
  pointer: 'Restate, never point (authoring.md)',
  label: 'A decision carries the basis for answering it — the label is two or three words (authoring.md)',
  formatting: 'Look at the page before announcing it',
  prose: 'A long section carries a list, table, or block (review.md)',
  block: 'Parallel or boxed content leaves the prose and takes a block: cards, callouts, or an island (review.md)',
  table: 'One row per thing, not one per pair — a repeating first column is a cross product (authoring.md)',
  frame: 'A decision carries what it builds, why the reader decides it, and what each option changes (authoring.md)',
  stack: 'Cards and callouts hold two or three short parallel things; dense or many boxes were stacked, and read better as prose or a table (review.md)',
  fold: 'A fold holds what backs one claim in the prose above it; the rest stays off the board (review.md)',
  about: 'The board says what the work is before any ask or status (authoring.md)',
}

const ASK_OR_STATUS = /^(what i need from you|i need you to|ask:|approve\b|please (approve|review|decide|pick)|pick one|your call|one (decision|check|call|pick|question)\b|\d+ (decisions?|calls?|picks?|questions?)\b|sign off|round \d+\b|status:)/i

const STRUCTURE = /<table|<ul|<ol|<pre|<details|sd-grid|sd-card|sd-callout|data-island/
const BLOCK = /sd-grid|sd-callout|data-island/
const TERM_TABLE = /<table\b[^>]*>\s*(?:<thead[^>]*>\s*)?<tr[^>]*>\s*<th[^>]*>\s*(?:terms?|words?|names?)\s*<\/th>[\s\S]*?<\/table>/gi

export function readerChecks(html, { template } = {}) {
  // Quoted specimens are not the author's prose; baked diagrams and styles are not prose at all.
  html = html.replace(/<(blockquote|svg|style)\b[\s\S]*?<\/\1>/gi, ' ')
  const findings = []
  const add = (type, detail, sample) => findings.push({ type, rule: RULES[type], detail, sample })

  // Walls: a paragraph over ~110 words.
  for (const m of html.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g)) {
    const w = words(m[1])
    if (w.length > 110) add('wall', `${w.length}-word paragraph`, w.slice(0, 8).join(' ') + ' …')
  }

  // Prose-only sections: over 250 words with nothing but paragraphs.
  for (const m of html.matchAll(/<section\b[^>]*\bsd-section\b[^>]*>([\s\S]*?)<\/section>/g)) {
    const heading = strip((m[1].match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || ['', ''])[1])
    const w = words(m[1].replace(/<h2[^>]*>[\s\S]*?<\/h2>/, ' '))
    if (w.length > 250 && !STRUCTURE.test(m[1])) {
      add('prose', `${w.length}-word section with no list, table, or block`, heading)
    } else if (template === 'review' && w.length > 500 && !BLOCK.test(m[1])) {
      // A table clears the 250-word bar; past 500 words a review section holds
      // parallel or boxed content somewhere, and that takes a block.
      add('block', `${w.length}-word section with no cards, callouts, or island`, heading)
    }
    // A fold's own prose past 250 words, or more of it folded than shown, is content moved out of
    // sight rather than cut. A fenced text and a table of terms are looked up, not read, so neither counts.
    const inFolds = [...m[1].matchAll(/<details\b[^>]*\bsd-fold\b[^>]*>([\s\S]*?)<\/details>/g)].map((f) => f[1])
    const folds = inFolds.map((h) => words(h.replace(/<pre\b[\s\S]*?<\/pre>/g, ' ').replace(TERM_TABLE, ' ')).length)
    const folded = folds.reduce((a, n) => a + n, 0)
    const shown = w.length - inFolds.reduce((a, h) => a + words(h).length, 0)
    if (folds.some((n) => n > 250)) add('fold', `${Math.max(...folds)}-word fold`, heading)
    else if (folded > shown) add('fold', `${folded} words folded under ${shown} shown`, heading)
  }

  // A first column that repeats is a cross product flattened to one row per pair.
  // Both conditions hold together: a short table and a table of distinct labels stay clean.
  for (const m of html.matchAll(/<table\b[\s\S]*?<\/table>/g)) {
    const body = [...m[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
      .map((r) => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => strip(c[1])))
      .filter((cells) => cells.length)
    if (body.length < 6) continue
    const first = body.map((r) => r[0] ?? '')
    const counts = new Map()
    for (const v of first) counts.set(v, (counts.get(v) ?? 0) + 1)
    if (counts.size * 2 > body.length) continue
    const [worst, n] = [...counts].sort((a, b) => b[1] - a[1])[0]
    add('table', `${body.length}-row table, ${counts.size} distinct values in the first column`, `"${worst}" ${n} times`)
  }

  // Shorthand: campaign codes, callsigns, ticket ids and snake_case outside code,
  // not defined in any table cell.
  const prose = html.replace(/<(pre|code)[\s\S]*?<\/\1>/g, ' ')
  const defined = new Set([...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].flatMap((m) => strip(m[1]).split(/[,/·]/).map((t) => t.trim())))
  const tokens = new Map()
  for (const m of strip(prose).matchAll(/\b([A-Z]{2,5}-\d{1,4}|[a-z]{2}-[a-z]\d|[a-z]+_[a-z_]+[a-z]|[A-Z][A-Z0-9]{2,}(?:-[A-Z0-9]+)+)\b/g)) {
    const t = m[1]
    if ([...defined].some((d) => d.includes(t))) continue
    tokens.set(t, (tokens.get(t) ?? 0) + 1)
  }
  if (tokens.size) add('shorthand', `${tokens.size} undefined token${tokens.size > 1 ? 's' : ''}`, [...tokens.keys()].slice(0, 8).join(', '))

  // Pointers.
  const pointers = [...strip(prose).matchAll(POINTERS)].map((m) => m[0])
  if (pointers.length) add('pointer', `${pointers.length} pointer${pointers.length > 1 ? 's' : ''} to content not on this round`, [...new Set(pointers)].slice(0, 5).join(' · '))

  // Decisions published without the frame: boards opened before the review
  // template required it, and other templates' decision widgets.
  const unframed = [...html.matchAll(/<div data-widget="decision"[^>]*data-widget-id="([^"]*)"[^>]*>([\s\S]*?)<div class="sd-widget-options"/g)]
    .filter((m) => !m[2].includes('sd-widget-frame')).map((m) => m[1])
  if (unframed.length) add('frame', `${unframed.length} decision${unframed.length > 1 ? 's' : ''} without "What this is" and "Why you decide" lines`, unframed.slice(0, 5).join(', '))

  // The "What this is" block: a review board opened before the template required
  // it has none; one that opens on the ask or a status has it filled with the wrong thing.
  if (template === 'review') {
    const at = html.indexOf('class="sd-about')
    if (at === -1) add('about', 'no "What this is" block before the first section', '')
    else {
      const first = html.slice(at).match(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/)
      const text = first ? strip(first[1]) : ''
      // A count or ask that goes on to say what the work is in the same paragraph is fine.
      if (ASK_OR_STATUS.test(text) && words(text).length < 20) add('about', 'the "What this is" block opens on the ask or a status', text.split(' ').slice(0, 8).join(' ') + ' …')
    }
  }

  // Grids the template stacked because their boxes were dense or too many.
  const stacked = (html.match(/class="sd-grid sd-grid-stack"/g) || []).length
  if (stacked) add('stack', `${stacked} block${stacked > 1 ? 's' : ''} of cards or callouts stacked into one column`, '')

  // Labels: a button over five words.
  for (const m of html.matchAll(/<button[^>]*data-option="[^"]*"[^>]*>([\s\S]*?)<\/button>/g)) {
    const w = words(m[1])
    if (w.length > 5) add('label', `${w.length}-word button`, w.slice(0, 8).join(' ') + ' …')
  }

  // Formatting bugs.
  const escaped = (html.match(/&lt;(br|details|summary|b|i|p)\b/g) || []).length
  if (escaped) add('formatting', `${escaped} html tag${escaped > 1 ? 's' : ''} printed as text`, (html.match(/&lt;[a-z]+[^&]{0,20}/) || [''])[0])
  const placeholders = html.match(/\{[A-Z_]{2,}\}/g)
  if (placeholders) add('formatting', `${placeholders.length} unfilled placeholder${placeholders.length > 1 ? 's' : ''}`, [...new Set(placeholders)].slice(0, 5).join(' '))
  const bare = [...strip(prose.replace(/<a\b[\s\S]*?<\/a>/g, ' ')).matchAll(/(?<![\w/])#\d{3,5}\b/g)].map((m) => m[0])
  if (bare.length) add('formatting', `${bare.length} PR number${bare.length > 1 ? 's' : ''} with no link`, [...new Set(bare)].slice(0, 6).join(' '))
  const dashRows = (html.match(/<tr>(?:<td[^>]*>\s*[—–-]\s*<\/td>){2,}<\/tr>/g) || []).length
  if (dashRows) add('formatting', `${dashRows} table row${dashRows > 1 ? 's' : ''} of only dashes`, '')

  return findings
}

/** Findings not present in the previous round's set, plus a count of the ones that were. */
export function sinceLast(current, previous) {
  const key = (f) => `${f.type}|${f.detail}|${f.sample}`
  const seen = new Set(previous.map(key))
  const fresh = current.filter((f) => !seen.has(key(f)))
  return { fresh, carried: current.length - fresh.length }
}

/** The publish-output shape: one line per finding, rule first. Returns '' when clean. */
export function formatFindings(findings) {
  if (!findings.length) return ''
  return 'reader checks:\n' + findings.map((f) => `• ${f.detail}${f.sample ? ` — "${f.sample}"` : ''}\n    rule: ${f.rule}`).join('\n')
}
