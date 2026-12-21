import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as review from '../templates/review.js'
import * as evalT from '../templates/eval.js'
import * as page from '../templates/page.js'
import * as answerKey from '../templates/answer-key.js'
import * as queue from '../templates/queue.js'
import * as rulings from '../templates/rulings.js'
import * as compareT from '../templates/compare.js'
import * as gallery from '../templates/gallery.js'
import * as replay from '../templates/replay.js'
import { esc, markdown, widget, TemplateError } from '../templates/_html.js'
import { readerChecks } from '../daemon/reader-checks.js'
import { buildPreview } from './preview.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const sample = async (n) => JSON.parse(await readFile(join(HERE, 'samples', `${n}.json`), 'utf8'))
// A review decision as the template now requires it: the two frame lines and a basis per option.
const framed = (d) => ({
  what: 'what a person gets', why_you: 'why the reader decides', ...d,
  options: d.options.map((o) => (typeof o === 'string' ? { value: o, basis: `what ${o} changes` } : { basis: 'what it changes', ...o })),
})

const TEMPLATES = [review, evalT, page, answerKey, queue, rulings, compareT, gallery, replay]

describe('contract: every template', () => {
  test('renders sample data to body-inner HTML with no document tags', async () => {
    for (const t of TEMPLATES) {
      const html = t.render(await sample(t.name))
      assert.equal(typeof html, 'string')
      assert.ok(html.length > 0, `${t.name} produced empty output`)
      assert.doesNotMatch(html, /<\s*(html|head|body)\b/i, `${t.name} emitted a document tag`)
    }
  })

  // The daemon allowlist, the preview harness, and the screenshot sweep each
  // enumerate templates separately, so a new one lands registered in only some.
  test('is registered in the preview harness', async () => {
    for (const t of TEMPLATES) {
      const html = await buildPreview(t.name, await sample(t.name))
      assert.ok(html.includes('<html'), `${t.name} missing from the preview template map`)
    }
  })

  test('is registered in the daemon template allowlist', async () => {
    const server = await readFile(join(HERE, '..', 'daemon', 'server.js'), 'utf8')
    const line = server.match(/const TEMPLATES = new Set\(\[([^\]]*)\]\)/)
    assert.ok(line, 'could not find the daemon TEMPLATES allowlist')
    for (const t of TEMPLATES) {
      assert.ok(line[1].includes(`'${t.name}'`), `${t.name} missing from daemon/server.js TEMPLATES`)
    }
  })

  test('never emits sf- classes or data-sid', async () => {
    for (const t of TEMPLATES) {
      const html = t.render(await sample(t.name))
      assert.doesNotMatch(html, /class\s*=\s*("[^"]*|'[^']*)\bsf-/, `${t.name} emitted an sf- class`)
      assert.doesNotMatch(html, /\sdata-sid\s*=/, `${t.name} emitted data-sid`)
    }
  })

  test('throws a readable TemplateError on invalid data', () => {
    for (const t of TEMPLATES) {
      assert.throws(() => t.render(null), TemplateError, `${t.name} did not throw on null`)
      assert.throws(() => t.render([]), TemplateError, `${t.name} did not throw on an array`)
    }
  })
})

describe('escaping', () => {
  test('escapes the five HTML-significant characters', () => {
    assert.equal(esc(`<script>&"'`), '&lt;script&gt;&amp;&quot;&#39;')
  })

  test('user data cannot break out into a live element', () => {
    const html = review.render({
      title: '</h1><script>alert(1)</script>',
      about: 'the work',
      sections: [{ heading: '"><img src=x onerror=alert(1)>', body: 'ok' }],
    })
    // The payload may appear as escaped text; what must not exist is a real tag.
    assert.doesNotMatch(html, /<script\b/)
    assert.doesNotMatch(html, /<img\b/)
    assert.match(html, /&lt;script&gt;/)
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  })

  test('markdown rejects javascript: and data: links', () => {
    const out = markdown('[x](javascript:alert(1)) [y](data:text/html,hi) [ok](https://example.com)')
    assert.doesNotMatch(out, /href="javascript:/)
    assert.doesNotMatch(out, /href="data:/)
    assert.match(out, /href="https:\/\/example\.com"/)
  })
})

describe('markdown tables', () => {
  const TABLE = [
    '| Attempt | Base delay | Cumulative |',
    '|---|---:|:---:|',
    '| 1 | 0s | 0s |',
    '| 2 | **1s** | `2s` |',
  ].join('\n')

  test('renders a real table, not a paragraph of pipes', () => {
    const out = markdown(TABLE)
    assert.match(out, /<table>/)
    assert.equal((out.match(/<tr>/g) || []).length, 3, 'header + 2 body rows')
    assert.equal((out.match(/<th\b/g) || []).length, 3)
    assert.doesNotMatch(out, /<p>\s*\|/, 'fell back to pipe soup')
    assert.doesNotMatch(out, /\|/, 'a literal pipe leaked into the output')
  })

  test('ships inside the horizontal scroll wrapper', () => {
    assert.match(markdown(TABLE), /<div class="sd-tablewrap"><table>/)
  })

  test('carries alignment as a class, because publish strips style attributes', () => {
    const out = markdown(TABLE)
    assert.doesNotMatch(out, /style\s*=/, 'alignment via style would be sanitized away at publish')
    assert.match(out, /<th class="sd-align-right">Base delay<\/th>/)
    assert.match(out, /<th class="sd-align-center">Cumulative<\/th>/)
    assert.match(out, /<th>Attempt<\/th>/, 'an unaligned column must stay unclassed')
    assert.match(out, /<td class="sd-align-right">0s<\/td>/)
  })

  test('every alignment marker maps to its own class', () => {
    const out = markdown('| a | b | c | d |\n| :--- | ---: | :---: | --- |\n| 1 | 2 | 3 | 4 |')
    assert.match(out, /<th class="sd-align-left">a<\/th>/)
    assert.match(out, /<th class="sd-align-right">b<\/th>/)
    assert.match(out, /<th class="sd-align-center">c<\/th>/)
    assert.match(out, /<th>d<\/th>/)
  })

  test('renders inline formatting inside cells', () => {
    const out = markdown(TABLE)
    assert.match(out, /<td[^>]*><strong>1s<\/strong><\/td>/)
    assert.match(out, /<td[^>]*><code>2s<\/code><\/td>/)
  })

  test('escapes cell content — a table is not an HTML escape hatch', () => {
    for (const src of [
      '| h |\n|---|\n| <img src=x onerror=alert(1)> |',
      '| <img src=x onerror=alert(1)> |\n|---|\n| body |',
    ]) {
      const out = markdown(src)
      assert.doesNotMatch(out, /<img\b/, `live element survived in: ${src}`)
      assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/)
    }
  })

  test('accepts rows without leading or trailing pipes', () => {
    const out = markdown('a | b\n--- | ---\n1 | 2')
    assert.match(out, /<th>a<\/th><th>b<\/th>/)
    assert.match(out, /<td>1<\/td><td>2<\/td>/)
  })

  test('an escaped pipe is content, not a column break', () => {
    const out = markdown('| h |\n|---|\n| a \\| b |')
    assert.equal((out.match(/<td/g) || []).length, 1, 'split on an escaped pipe')
    assert.match(out, /<td>a \| b<\/td>/)
  })

  test('an escaped pipe ending the last cell survives', () => {
    // With no trailing delimiter, the final `\|` is content — stripping it
    // leaves a stray backslash where the pipe should be.
    assert.match(markdown('| h | i |\n|---|---|\n| a | ends \\| |'), /<td>ends \|<\/td>/)
    assert.match(markdown('| h | i |\n|---|---|\n| a | ends \\|'), /<td>ends \|<\/td>/)
  })

  /* A single hyphen is a valid GFM delimiter — verified against `marked`, which
     renders `-|-` as a table. Requiring three would drop valid tables. */
  test('separator cells accept one hyphen, matching GFM', () => {
    for (const sep of ['-|-', '--|--', '---|---', ':-|-:']) {
      assert.match(markdown(`a | b\n${sep}\n1 | 2`), /<table>/, `rejected separator: ${sep}`)
    }
  })

  test('a short row is padded to the header width, never dropped', () => {
    const out = markdown('| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 |')
    assert.equal((out.match(/<tr>/g) || []).length, 3, 'a short row was dropped')
    assert.match(out, /<tr><td>1<\/td><td><\/td><td><\/td><\/tr>/)
  })

  /* Surplus cells in a long row are dropped silently. That is GFM behaviour —
     `marked` does the same — so it is pinned, not fixed. */
  test('a long row is truncated to the header width', () => {
    const out = markdown('| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 | SURPLUS |')
    assert.doesNotMatch(out, /SURPLUS/)
    assert.equal((out.match(/<td/g) || []).length, 3)
  })

  test('pipes without a separator row stay prose', () => {
    const out = markdown('this | that | other')
    assert.match(out, /<p>/)
    assert.doesNotMatch(out, /<table>/)
  })

  test('a table ends at a blank line and prose after it still renders', () => {
    const out = markdown('| h |\n|---|\n| 1 |\n\nAfter the table.')
    assert.match(out, /<\/table><\/div>\s*<p>After the table\.<\/p>/)
  })
})

describe('markdown', () => {
  // Child with a hard deadline: a non-advancing loop is a sync spin, so an
  // in-process assertion would wedge the runner instead of going red.
  const renderInChild = (src) =>
    execFileSync(process.execPath, [
      '--input-type=module',
      '-e',
      `import { markdown } from ${JSON.stringify(new URL('../templates/_html.js', import.meta.url).href)}
       process.stdout.write(markdown(${JSON.stringify(src)}))`,
    ], { encoding: 'utf8', timeout: 5000 })

  test('an info-string fence terminates and is parsed as a fence', () => {
    const out = renderInChild('```js title="example"\nconst a = 1\n```')
    assert.match(out, /<pre><code class="language-js">/)
    assert.doesNotMatch(out, /<p>/, 'the fence line leaked into a paragraph')
  })

  // Deep-review finding 0's exact repro shape.
  test('a ```ts {1,3} fence terminates and is parsed as a fence', () => {
    const out = renderInChild('```ts {1,3}\nconst a = 1\n```')
    assert.match(out, /<pre><code class="language-ts">/)
    assert.doesNotMatch(out, /<p>/)
  })

  test('an unterminated info-string fence still terminates', () => {
    assert.match(renderInChild('```ts {1,3}'), /<pre><code class="language-ts">/)
  })

  test('a brace-list with no language does not become a bogus language class', () => {
    const out = renderInChild('``` {1,3}\nb\n```')
    assert.match(out, /<pre><code>/)
    assert.doesNotMatch(out, /language-/)
  })

  test('a mermaid fence with an info string still renders as pre.mermaid', () => {
    assert.match(renderInChild('```mermaid theme=dark\nflowchart LR\n  A --> B\n```'), /<pre class="mermaid">/)
  })

  test('prose after an unparsed fence line still terminates', () => {
    assert.match(renderInChild('~~~\nweird\n~~~\ntail'), /tail/)
  })

  test('a mermaid fence becomes a pre.mermaid element with escaped source', () => {
    const out = markdown('```mermaid\nflowchart LR\n  A[a<br/>b] --> B\n```')
    assert.match(out, /<pre class="mermaid">/)
    assert.match(out, /&lt;br\/&gt;/, 'source must stay escaped until publish-time render')
  })

  test('a plain fence becomes pre > code, not pre.mermaid', () => {
    const out = markdown('```js\nconst a = 1 < 2\n```')
    assert.match(out, /<pre><code class="language-js">/)
    assert.doesNotMatch(out, /class="mermaid"/)
    assert.match(out, /1 &lt; 2/)
  })

  test('a blockquote keeps its lists and paragraphs as blocks', () => {
    const out = markdown('> **The day**\n> - one\n> - two\n>\n> tail')
    assert.match(out, /<blockquote><p><strong>The day<\/strong><\/p>/)
    assert.match(out, /<ul><li>one<\/li><li>two<\/li><\/ul>/)
    assert.match(out, /<p>tail<\/p><\/blockquote>/)
  })

  test('a nested blockquote nests', () => {
    assert.match(renderInChild('> outer\n> > inner'), /<blockquote><p>outer<\/p>\n<blockquote><p>inner<\/p><\/blockquote><\/blockquote>/)
  })
})

describe('widgets', () => {
  test('emits the declarative protocol the chrome binds against', () => {
    const html = widget({ type: 'vote', id: 'w1', prompt: 'Ship?', options: ['yes', 'no'] })
    assert.match(html, /data-widget="vote"/)
    assert.match(html, /data-widget-id="w1"/)
    assert.match(html, /data-option="yes"/)
    assert.match(html, /data-option="no"/)
  })

  test('options are native buttons — the annotation layer swallows non-native clicks', () => {
    const html = widget({ type: 'vote', id: 'w1', prompt: 'Ship?', options: ['yes'] })
    assert.match(html, /<button type="button" data-option="yes">/)
  })

  test('help is prose — it renders as markdown, still escaped', () => {
    const html = widget({ type: 'vote', id: 'w1', prompt: 'Ship?', help: '```diff\n-old\n+new\n```\n\n<b>a</b> **b**', options: ['yes'] })
    assert.match(html, /<div class="sd-widget-help"><pre class="sd-diff">-old\n\+new<\/pre>/)
    assert.match(html, /<p>&lt;b&gt;a&lt;\/b&gt; <strong>b<\/strong><\/p>/)
  })

  test('rejects an unknown widget type and empty options', () => {
    assert.throws(() => widget({ type: 'slider', id: 'w', prompt: 'p', options: ['a'] }), TemplateError)
    assert.throws(() => widget({ type: 'vote', id: 'w', prompt: 'p', options: [] }), TemplateError)
  })

  test('option objects render the basis list above the buttons', () => {
    const html = widget({ type: 'decision', id: 'w1', prompt: 'Retry?', options: [
      { value: 'yes', label: 'Do it', basis: 'Adds 50ms per call', recommended: true },
      { value: 'no', label: 'Skip it', basis: 'Saves the latency' },
    ] })
    const basisIdx = html.indexOf('sd-widget-basis')
    const optionsIdx = html.indexOf('sd-widget-options')
    assert.ok(basisIdx !== -1, 'no sd-widget-basis list')
    assert.ok(optionsIdx !== -1, 'no sd-widget-options')
    assert.ok(basisIdx < optionsIdx, 'basis list must appear before the buttons')
    assert.match(html, /sd-widget-pick/)
    assert.match(html, /recommended/)
  })

  test('two recommended options throw', () => {
    assert.throws(() => widget({ type: 'decision', id: 'w1', prompt: 'p', options: [
      { value: 'a', recommended: true },
      { value: 'b', recommended: true },
    ] }), TemplateError)
  })

  test('plain string options render without a basis list, same shape as before', () => {
    const html = widget({ type: 'vote', id: 'w1', prompt: 'Ship?', options: ['yes', 'no'] })
    assert.doesNotMatch(html, /sd-widget-basis/)
    assert.match(html, /<button type="button" data-option="yes">yes<\/button>/)
    assert.match(html, /<button type="button" data-option="no">no<\/button>/)
  })
})

describe('review', () => {
  describe('tabs', () => {
    const sec = (heading, tab) => (tab === undefined ? { heading, body: heading } : { heading, body: heading, tab })

    test('sections before the first tab stay above it; each tab wraps its run of sections', () => {
      const html = review.render({
        title: 't',
        about: 'the work',
        sections: [sec('intro'), sec('a1', 'A'), sec('a2', 'A'), sec('b1', 'B')],
        decisions: [framed({ id: 'final', question: 'ship?', options: ['yes', 'no'] })],
      })
      const panels = [...html.matchAll(/<div data-tab="([^"]+)">([\s\S]*?)\n<\/div>/g)].map((m) => [m[1], (m[2].match(/<h2>[^<]+/g) || []).length])
      assert.deepEqual(panels, [['A', 2], ['B', 1]])
      assert.ok(html.indexOf('intro') < html.indexOf('data-tab'), 'the untabbed lead section renders above the tabs')
      assert.ok(html.lastIndexOf('data-tab') < html.indexOf('data-widget-id="final"'), 'board-wide decisions stay outside every tab')
    })

    test('a board with no tab field renders exactly as before', () => {
      assert.doesNotMatch(review.render({ title: 't', about: 'the work', sections: [sec('a'), sec('b')] }), /data-tab/)
    })

    test('labels are escaped into the attribute', () => {
      const html = review.render({ title: 't', about: 'the work', sections: [sec('x', 'R&D "plan"'), sec('y', 'Other')] })
      assert.match(html, /data-tab="R&amp;D &quot;plan&quot;"/)
    })

    for (const [name, sections, message] of [
      ['an untabbed section after tabs start', [sec('a', 'A'), sec('b', 'B'), sec('c')], /sections\[2\]\.tab must be a non-empty string/],
      ['a tab reopened after another', [sec('a', 'A'), sec('b', 'B'), sec('c', 'A')], /reopens an earlier tab/],
      ['a single tab', [sec('a', 'A'), sec('b', 'A')], /at least two different labels/],
    ]) {
      test(`throws on ${name}`, () => {
        assert.throws(() => review.render({ title: 't', about: 'the work', sections }), (err) => err instanceof TemplateError && message.test(err.message))
      })
    }
  })

  test('a section never ships pre-closed — an old collapse key is inert, not an error', () => {
    const html = review.render({
      title: 't',
      about: 'the work',
      sections: [{ heading: 'Background', body: 'the derivation', collapse: 'the full derivation' }],
    })
    assert.doesNotMatch(html, /<details/, 'the author cannot hand the reader a closed section')
    assert.match(html, /the derivation/, 'the body still renders')
    assert.doesNotMatch(html, /the full derivation/, 'the old summary label is not emitted')
  })

  test('renders decisions and votes as widgets', async () => {
    const html = review.render(await sample('review'))
    assert.match(html, /data-widget="decision"/)
    assert.match(html, /data-widget-id="budget-location"/)
    assert.match(html, /data-widget="approve"/)
  })

  test('renders section-inline decisions and votes inside the section', () => {
    const html = review.render({
      title: 't',
      about: 'the work',
      sections: [{
        heading: 'Retry budget',
        body: 'context',
        decisions: [framed({ id: 'inline-d', question: 'q', options: ['a', 'b'] })],
        votes: [{ id: 'inline-v', question: 'ok?', type: 'approve' }],
      }],
    })
    const section = html.slice(html.indexOf('<section'), html.indexOf('</section>'))
    assert.match(section, /data-widget-id="inline-d"/)
    assert.match(section, /data-widget-id="inline-v"/)
  })

  test('rejects duplicate widget ids between inline and top-level', () => {
    assert.throws(() => review.render({
      title: 't',
      about: 'the work',
      sections: [{ heading: 'h', decisions: [framed({ id: 'dup', question: 'q', options: ['a'] })] }],
      decisions: [framed({ id: 'dup', question: 'q', options: ['a'] })],
    }), TemplateError)
  })

  test('rejects duplicate widget ids across decisions and votes', () => {
    assert.throws(() => review.render({
      title: 't',
      about: 'the work',
      decisions: [framed({ id: 'dup', question: 'q', options: ['a'] })],
      votes: [{ id: 'dup', question: 'q', options: ['a'] }],
    }), TemplateError)
  })

  test('requires at least one of sections, decisions, or votes', () => {
    assert.throws(() => review.render({ title: 'empty' }), TemplateError)
  })

  describe('decision frame', () => {
    const board = (d) => ({ title: 't', about: 'the work', sections: [{ heading: 'h', body: 'b', decisions: [d] }] })

    test('renders what and why-you above the question, and the basis per option', () => {
      const html = review.render(board(framed({ id: 'd', question: 'Which?', options: ['a', 'b'] })))
      assert.match(html, /<strong>What ships:<\/strong> what a person gets/)
      assert.match(html, /<strong>Why you decide:<\/strong> why the reader decides/)
      assert.ok(html.indexOf('sd-widget-frame') < html.indexOf('sd-widget-prompt'), 'the frame precedes the question')
      assert.match(html, /what a changes/)
    })

    for (const [name, mutate, message] of [
      ['what', (d) => { delete d.what }, /sections\[0\]\.decisions\[0\]\.what/],
      ['why_you', (d) => { delete d.why_you }, /sections\[0\]\.decisions\[0\]\.why_you/],
      ['an option basis', (d) => { d.options[1] = { value: 'b', label: 'B' } }, /sections\[0\]\.decisions\[0\]\.options\[1\]\.basis/],
      ['a string option', (d) => { d.options[0] = 'a' }, /options\[0\]\.basis/],
    ]) {
      test(`a decision missing ${name} fails with the path`, () => {
        const d = framed({ id: 'd', question: 'q', options: ['a', 'b'] })
        mutate(d)
        assert.throws(() => review.render(board(d)), (err) => err instanceof TemplateError && message.test(err.message))
      })
    }

    test('a vote carries no frame and still renders with string options', () => {
      const html = review.render({ title: 't', about: 'the work', votes: [{ id: 'v', question: 'ok?', type: 'approve' }] })
      assert.match(html, /data-widget="approve"/)
      assert.doesNotMatch(html, /sd-widget-frame/)
    })

    test('legacy mode renders a frameless decision as before, and a framed one with its frame', () => {
      const bare = review.render(board({ id: 'd', question: 'q', options: ['a'] }), { legacy: true })
      assert.match(bare, /data-widget-id="d"/)
      assert.doesNotMatch(bare, /sd-widget-frame/)
      const full = review.render(board(framed({ id: 'd', question: 'q', options: ['a'] })), { legacy: true })
      assert.match(full, /sd-widget-frame/)
    })
  })

  describe('about: what the work is, before any ask', () => {
    const board = (extra) => ({ title: 't', sections: [{ heading: 'h', body: 'b' }], ...extra })

    test('renders as a "What this is" block between the summary and the first section', () => {
      const html = review.render(board({ summary: 'Two decisions.', about: 'The chat finds a tool it was not given.\n\nThis round changes how it runs one.' }))
      const at = html.indexOf('class="sd-about')
      assert.ok(at > html.indexOf('Two decisions.'), 'after the summary')
      assert.ok(at < html.indexOf('<section'), 'before the first section')
      assert.match(html, /<div class="sd-about-title">What this is<\/div><p>The chat finds a tool/)
    })

    test('a board without it fails with the path', () => {
      assert.throws(() => review.render(board({})), (err) => err instanceof TemplateError && /review\.about/.test(err.message))
      assert.throws(() => review.render(board({ about: '  ' })), (err) => err instanceof TemplateError && /review\.about/.test(err.message))
    })

    test('legacy mode renders without it, and with it when given', () => {
      assert.doesNotMatch(review.render(board({}), { legacy: true }), /sd-about/)
      assert.match(review.render(board({ about: 'the work' }), { legacy: true }), /sd-about/)
    })
  })

  describe('one "Why you decide" line per decision', () => {
    const two = (a, b) => ({
      title: 't', about: 'the work',
      sections: [{ heading: 'h', body: 'b', decisions: [
        framed({ id: 'first', question: 'q1', options: ['a'], why_you: a }),
        framed({ id: 'second', question: 'q2', options: ['a'], why_you: b }),
      ] }],
    })

    test('two decisions sharing one line fail naming both paths', () => {
      const line = 'Every line a model reads is yours to approve before merge.'
      assert.throws(() => review.render(two(line, ` ${line.toUpperCase()} `)), (err) =>
        err instanceof TemplateError && /decisions\[1\]\.why_you repeats .*decisions\[0\]\.why_you/.test(err.message))
    })

    test('two decisions with their own lines render', () => {
      const html = review.render(two('If the reply shape is wrong the model calls a tool it no longer has.', 'If the key accepts a re-search, a model that forgets the tool passes.'))
      assert.match(html, /data-widget-id="second"/)
    })
  })

  describe('blocks', () => {
    const board = (blocks) => ({ title: 't', about: 'the work', sections: [{ heading: 'H', body: 'prose', blocks }] })

    test('cards render side by side in one grid, each with a title and badges', () => {
      const html = review.render(board([{ kind: 'cards', items: [
        { title: 'Goal', body: 'x', badges: [{ label: 'approved', tone: 'success' }] },
        { title: 'Non-goals', body: 'y' },
      ] }]))
      assert.equal((html.match(/class="sd-grid"/g) || []).length, 1)
      assert.equal((html.match(/class="sd-card"/g) || []).length, 2)
      assert.match(html, /<div class="sd-card-title">Goal<\/div><div class="sd-row"><span class="sd-badge sd-badge-success">approved<\/span><\/div><p>x<\/p>/)
    })

    test('callouts carry their tone; two share a grid, one stands alone', () => {
      const two = review.render(board([{ kind: 'callouts', items: [
        { tone: 'success', title: 'A2', body: 'a' },
        { tone: 'warning', title: 'A3', body: 'b' },
      ] }]))
      assert.match(two, /<div class="sd-grid"><div class="sd-callout sd-callout-success"><div class="sd-callout-title">A2<\/div><p>a<\/p><\/div><div class="sd-callout sd-callout-warning">/)
      const one = review.render(board([{ kind: 'callouts', items: [{ tone: 'info', title: 'A2', body: 'a' }] }]))
      assert.doesNotMatch(one, /sd-grid/)
      assert.match(one, /<div class="sd-callout sd-callout-info">/)
    })

    test('island passes its html through verbatim with title and height', () => {
      const html = review.render(board([{ kind: 'island', title: 'Mockup', height: 360, html: '<div class="sd-grid"><b>raw</b></div>' }]))
      assert.match(html, /<div data-island data-island-title="Mockup" data-island-height="360"><div class="sd-grid"><b>raw<\/b><\/div><\/div>/)
    })

    test('blocks render after the prose and before the inline decisions', () => {
      const html = review.render({
        title: 't',
        about: 'the work',
        sections: [{
          heading: 'H',
          body: 'prose',
          blocks: [{ kind: 'callouts', items: [{ title: 'boxed', body: 'b' }] }],
          decisions: [framed({ id: 'd', question: 'q', options: ['a'] })],
        }],
      })
      assert.ok(html.indexOf('<p>prose</p>') < html.indexOf('sd-callout'))
      assert.ok(html.indexOf('sd-callout') < html.indexOf('data-widget-id="d"'))
    })

    test('dense or many boxes stack into one column; two or three short ones sit side by side', () => {
      const short = (n) => Array.from({ length: n }, (_, i) => ({ title: `c${i}`, body: 'a few words of body' }))
      assert.match(review.render(board([{ kind: 'cards', items: short(3) }])), /class="sd-grid">/)
      assert.match(review.render(board([{ kind: 'cards', items: short(4) }])), /class="sd-grid sd-grid-stack">/)
      const table = { title: 't', body: 'see\n\n| a | b |\n|---|---|\n| 1 | 2 |' }
      assert.match(review.render(board([{ kind: 'cards', items: [short(1)[0], table] }])), /sd-grid-stack/)
      const long = { title: 'l', body: 'word '.repeat(91).trim() }
      assert.match(review.render(board([{ kind: 'cards', items: [short(1)[0], long] }])), /sd-grid-stack/)
      assert.match(review.render(board([{ kind: 'callouts', items: [{ body: 'x ```\ncode\n```' }, { body: 'y' }] }])), /sd-grid-stack/)
      assert.doesNotMatch(review.render(board([{ kind: 'callouts', items: [{ body: 'x' }, { body: 'y' }] }])), /sd-grid-stack/)
    })

    test('a fold renders closed under the prose, its title on the line the reader clicks', () => {
      const html = review.render(board([{ kind: 'fold', title: 'How the 5 of 42 was counted', body: 'Each try was read by hand.' }]))
      assert.match(html, /<p>prose<\/p>\n<details class="sd-collapse sd-fold"><summary>How the 5 of 42 was counted<\/summary><div class="sd-collapse-body"><p>Each try was read by hand\.<\/p><\/div><\/details>/)
      assert.doesNotMatch(html, /<details[^>]*\sopen/)
    })

    test('a fold with no title, no body, or no prose above it throws naming the path', () => {
      assert.throws(() => review.render(board([{ kind: 'fold', body: 'b' }])), /review\.sections\[0\]\.blocks\[0\]\.title/)
      assert.throws(() => review.render(board([{ kind: 'fold', title: 't' }])), /review\.sections\[0\]\.blocks\[0\]\.body/)
      const bare = { title: 't', about: 'the work', sections: [{ heading: 'H', blocks: [{ kind: 'fold', title: 't', body: 'b' }] }] }
      assert.throws(() => review.render(bare), /review\.sections\[0\]\.blocks\[0\]: a fold backs a claim in the section's body/)
    })

    test('an unknown kind, a bad tone, and an empty items list each throw naming the path', () => {
      assert.throws(() => review.render(board([{ kind: 'table' }])), /review\.sections\[0\]\.blocks\[0\]\.kind must be cards, callouts, island, or fold/)
      assert.throws(() => review.render(board([{ kind: 'callouts', items: [{ tone: 'loud', body: 'x' }] }])), /review\.sections\[0\]\.blocks\[0\]\.items\[0\]\.tone must be one of/)
      assert.throws(() => review.render(board([{ kind: 'cards', items: [] }])), /review\.sections\[0\]\.blocks\[0\]\.items must not be empty/)
      assert.throws(() => review.render(board([{ kind: 'cards', items: [{ body: 'no title' }] }])), TemplateError)
    })
  })
})

describe('eval', () => {
  const dossier = (over = {}) => ({
    title: 't',
    cases: [
      { id: 'a', name: 'a first', notes: 'body one' },
      { id: 'b', name: 'b second', notes: 'body two' },
    ],
    ...over,
  })
  const compare = (over = {}) => ({
    title: 't',
    blindKey: { a: 0, b: 1 },
    cases: [
      { id: 'a', candidates: ['left text', 'right text'] },
      { id: 'b', candidates: ['one', 'two'] },
    ],
    ...over,
  })
  const matrix = (over = {}) => ({
    title: 't',
    cases: [{
      id: 'ahmet',
      items: [
        { label: 'Job', note: 'B drops the title', candidates: { B: 'Works at Acme.', C: 'Works as an Engineer at Acme.' } },
        { label: 'Habits', candidates: { B: 'Drinks alcohol.', C: 'Drinks alcohol.' } },
      ],
    }],
    ...over,
  })

  test('run metadata is one prose line, not a row of badges', async () => {
    const html = evalT.render(await sample('eval'))
    assert.match(html, /<span class="sd-muted">dataset<\/span> <strong>frozen-2026-07-28<\/strong>/)
    assert.doesNotMatch(html, /class="sd-badge">dataset/)
  })

  test('the case heading shows the id once when the name repeats it', async () => {
    const html = evalT.render(await sample('eval'))
    assert.match(html, /<span class="sd-mono">pref-001<\/span> Explicit dietary preference/)
    assert.doesNotMatch(html, /pref-001<\/span> pref-001/)
  })

  test('cases summary table appears only when a status or score exists', () => {
    assert.doesNotMatch(evalT.render(dossier()), /<h2>Cases<\/h2>/)
    const withStatus = dossier()
    withStatus.cases[0].status = 'fail'
    assert.match(evalT.render(withStatus), /<h2>Cases<\/h2>/)
  })

  test('dossier mode: notes in a card, one verdict widget per case', () => {
    const html = evalT.render(dossier())
    assert.match(html, /<div class="sd-card"><p>body one<\/p><\/div>/)
    assert.equal([...html.matchAll(/data-widget="rating"/g)].length, 2)
    assert.match(html, /data-widget-id="verdict-a"/)
    assert.match(html, /data-option="pass"/)
    assert.match(html, /data-option="needs-work"/)
  })

  test('dossier mode folds only pass cases, and only above the threshold', () => {
    const big = (status) => ({
      title: 't',
      cases: Array.from({ length: 16 }, (_, i) => ({ id: `c${i}`, status, notes: 'x' })),
    })
    assert.equal([...evalT.render(big('pass')).matchAll(/<details class="sd-collapse">/g)].length, 16)
    assert.doesNotMatch(evalT.render(big('fail')), /<details/)
    const small = dossier()
    small.cases[0].status = 'pass'
    assert.doesNotMatch(evalT.render(small), /<details/)
  })

  const longText = (word) => `${word} paragraph long enough to stay in column mode.\n\nSecond paragraph.`
  const compareLong = (over = {}) => compare({
    cases: [
      { id: 'a', candidates: [longText('left'), longText('right')] },
      { id: 'b', candidates: [longText('one'), longText('two')] },
    ],
    ...over,
  })

  test('compare mode, long candidates: two labeled columns, order follows the blind key', () => {
    const html = evalT.render(compareLong())
    assert.match(html, /<div class="sd-eyebrow">output 1<\/div><p>left paragraph/)
    assert.match(html, /<div class="sd-eyebrow">output 2<\/div><p>right paragraph/)
    // b's key is 1: candidates[1] renders as output 1.
    assert.match(html, /<div class="sd-eyebrow">output 1<\/div><p>two paragraph/)
    assert.match(html, /data-widget-id="cmp-a"/)
    assert.match(html, /data-option="output-1"/)
  })

  test('compare mode, one-line candidates: dense table rows with compact votes, order follows the blind key', () => {
    const html = evalT.render(compare())
    assert.doesNotMatch(html, /sd-rules/)
    assert.match(html, /<th>case<\/th><th>output 1<\/th><th>output 2<\/th><th>pick<\/th>/)
    // b's key is 1: candidates[1] renders in the output-1 column.
    assert.match(html, /<td>two<\/td><td>one<\/td>/)
    assert.match(html, /class="sd-widget-compact"/)
    assert.match(html, /data-widget-id="cmp-a"/)
  })

  test('compare mode: a context column appears only when a case carries context', () => {
    assert.doesNotMatch(evalT.render(compare()), /<th>context<\/th>/)
    const data = compare()
    data.cases[0].context = 'day aim: hotels'
    const html = evalT.render(data)
    assert.match(html, /<th>context<\/th>/)
    assert.match(html, /day aim: hotels/)
    assert.match(html, /<td>—<\/td>/)
  })

  test('compare mode: group starts a new table with a heading', () => {
    const data = compare()
    data.cases[0].group = 'aleks'
    data.cases[1].group = 'sam'
    const html = evalT.render(data)
    assert.match(html, /<h2>aleks <span class="sd-count">1<\/span><\/h2>/)
    assert.match(html, /<h2>sam <span class="sd-count">1<\/span><\/h2>/)
    assert.equal([...html.matchAll(/<div class="sd-tablewrap">/g)].length, 2)
  })

  test('compare mode, long candidates: context renders above the pair, collapsed when long', () => {
    const data = compareLong()
    data.cases[0].context = 'short context line'
    data.cases[1].context = 'x'.repeat(500)
    const html = evalT.render(data)
    assert.match(html, /<div class="sd-muted"><p>short context line<\/p><\/div>/)
    assert.match(html, /<summary>context<\/summary>/)
  })

  test('compare mode never renders which run is which', () => {
    const html = evalT.render(compare())
    assert.doesNotMatch(html, /blindKey/i)
    assert.doesNotMatch(html, /data-option="0"/)
  })

  test('compare mode requires a 0-or-1 blind key entry per case', () => {
    assert.throws(() => evalT.render(compare({ blindKey: undefined })), /requires blindKey/)
    assert.throws(() => evalT.render(compare({ blindKey: { a: 0 } })), /blindKey\["b"\]/)
    assert.throws(() => evalT.render(compare({ blindKey: { a: 2, b: 0 } })), /blindKey\["a"\]/)
  })

  test('compare mode requires exactly two candidates', () => {
    const data = compare()
    data.cases[0].candidates = ['only one']
    assert.throws(() => evalT.render(data), /exactly 2/)
  })

  test('matrix mode: item rows with a plain best? row, never sd-pick-row', () => {
    const html = evalT.render(matrix())
    assert.match(html, /<th class="sd-align-left">item<\/th><th class="sd-align-left">B<\/th>/)
    assert.match(html, /<tr><td class="sd-muted">best\?<\/td><td colspan="2">/)
    assert.doesNotMatch(html, /sd-pick-row/)
    assert.match(html, /data-widget-id="best-ahmet-0"/)
    assert.match(html, /data-widget-id="overall-ahmet"/)
    assert.match(html, />B best</)
    assert.match(html, /data-option="all-bad"/)
  })

  test('matrix mode emphasizes diverging tokens and leaves common ground plain', () => {
    const html = evalT.render(matrix())
    assert.match(html, /<strong>Engineer<\/strong>/)
    assert.doesNotMatch(html, /<strong>Drinks<\/strong>/, 'identical rows must not emphasize')
    assert.match(html, /<td>Drinks alcohol\.<\/td>/)
  })

  test('matrix emphasis matches emails whole — interior @ and dots survive', () => {
    const out = evalT.emphasize('mail a@b.com end.', ['mail a@b.com end,'])
    assert.doesNotMatch(out, /<strong>/, 'edge punctuation must not fake a divergence')
  })

  test('a value most arms share is baseline, not divergence', () => {
    const arms = ['7', '7', '4', '7']
    const at = (i) => evalT.emphasize(arms[i], arms.filter((_, n) => n !== i))
    assert.doesNotMatch(at(0), /<strong>/, 'the shared 7 must recede')
    assert.match(at(2), /<strong>4<\/strong>/, 'the lone 4 must carry the emphasis')
  })

  test('a row that shares nothing emphasizes nothing — no baseline to diverge from', () => {
    const arms = ['33', '32', '30', '31']
    const at = (i) => evalT.emphasize(arms[i], arms.filter((_, n) => n !== i))
    for (let i = 0; i < arms.length; i++) assert.doesNotMatch(at(i), /<strong>/)
  })

  test('two- and three-arm emphasis is unchanged — only 4+ arms shifted', () => {
    assert.match(evalT.emphasize('a x', ['a y']), /<strong>x<\/strong>/)
    assert.doesNotMatch(evalT.emphasize('a x', ['a y']), /<strong>a<\/strong>/)
    assert.match(evalT.emphasize('a x', ['a y', 'a z']), /<strong>x<\/strong>/)
  })

  test('matrix mode rejects items whose candidate keys differ from the case', () => {
    const data = matrix()
    data.cases[0].items[1].candidates = { B: 'x', D: 'y' }
    assert.throws(() => evalT.render(data), /do not match/)
  })

  test('a case carrying two shape fields is rejected, not silently picked', () => {
    assert.throws(() => evalT.render({
      title: 't',
      cases: [{ id: 'a', notes: 'x', candidates: ['1', '2'] }],
    }), /notes and candidates/)
  })

  test('the id strips from the name only at a word boundary', () => {
    const html = evalT.render({ title: 't', cases: [{ id: 'a', name: 'alpha result', notes: 'x' }] })
    assert.match(html, /<span class="sd-mono">a<\/span> alpha result/)
  })

  test('matrix items may order the same candidate keys differently', () => {
    const data = matrix()
    data.cases[0].items[1].candidates = { C: 'Drinks alcohol.', B: 'Drinks alcohol.' }
    const html = evalT.render(data)
    // Columns render in the first item's order regardless.
    assert.match(html, /<th class="sd-align-left">B<\/th><th class="sd-align-left">C<\/th>/)
  })

  test('mixed case shapes are rejected with a readable error', () => {
    assert.throws(() => evalT.render({
      title: 't',
      blindKey: { b: 0 },
      cases: [{ id: 'a', notes: 'x' }, { id: 'b', candidates: ['1', '2'] }],
    }), /mixed case shapes/)
    assert.throws(() => evalT.render({ title: 't', cases: [{ id: 'a' }] }), /none of notes, candidates, or items/)
  })

  test('rejects empty cases and duplicate case ids', () => {
    assert.throws(() => evalT.render({ title: 't', cases: [] }), TemplateError)
    assert.throws(() => evalT.render({
      title: 't',
      cases: [{ id: 'a', notes: 'x' }, { id: 'a', notes: 'y' }],
    }), TemplateError)
  })
})

describe('page', () => {
  test('passes hand-authored HTML through unchanged', () => {
    const html = '<h1>Hi</h1><p>body</p>'
    assert.equal(page.render({ html }), html)
  })

  test('rejects document tags, data-sid, and sf- classes', () => {
    assert.throws(() => page.render({ html: '<body>x</body>' }), TemplateError)
    assert.throws(() => page.render({ html: '<div data-sid="3">x</div>' }), TemplateError)
    assert.throws(() => page.render({ html: '<div class="sf-queue">x</div>' }), TemplateError)
  })

  test('rejects sf- classes in every legal attribute syntax', () => {
    for (const html of [
      '<div class=sf-queue>x</div>',
      "<div class='sf-queue'>x</div>",
      '<div class = sf-queue>x</div>',
      '<div class="sd-card sf-toast">x</div>',
    ]) {
      assert.throws(() => page.render({ html }), TemplateError, `accepted: ${html}`)
    }
  })

  test('does not over-reject legitimate content', () => {
    for (const html of [
      '<div class=sd-card>x</div>',
      '<div class="sd-card sd-tablewrap">x</div>',
      '<p>the sf- prefix is reserved</p>',
      '<div data-surface="sf-ish">x</div>',
    ]) {
      assert.equal(page.render({ html }), html, `wrongly rejected: ${html}`)
    }
  })

  test('rejects a non-string or empty html field', () => {
    assert.throws(() => page.render({ html: 42 }), TemplateError)
    assert.throws(() => page.render({ html: '   ' }), TemplateError)
  })
})

describe('rulings', () => {
  const base = () => sample('rulings')

  test('a case label with no entry in labels throws', async () => {
    const data = await base()
    data.sections[0].cases[0].label = 'undefined_label'
    assert.throws(() => rulings.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /undefined_label/)
      assert.match(err.message, /rulings\.labels/)
      return true
    })
  })

  test('votable cases get compact vote widgets; a skim section gets none', async () => {
    const html = rulings.render(await base())
    const votes = [...html.matchAll(/data-widget-id="(case-[a-z0-9-]+)"/g)].map((m) => m[1])
    assert.equal(votes.length, 2, 'both contested cases votable, routine case not')
    assert.equal(new Set(votes).size, votes.length)
    assert.ok(html.includes('sd-widget-compact'))
  })

  test('a contested case with default options votes key-vs-model; uncontested gets good/bad', async () => {
    const data = await base()
    const contested = data.sections.find((s) => s.options === undefined && s.cases.some((c) => c.counter))
    const html = rulings.render(data)
    const c = contested.cases.find((x) => x.counter)
    assert.ok(html.includes(`data-option="key is good: ${c.label}"`), 'key position missing')
    assert.ok(html.includes(`data-option="model is good: ${c.counter.label}"`), 'model position missing')
    assert.match(html, /data-option="neither"/)
    assert.match(html, /data-option="good"/)
    assert.match(html, /data-option="bad"/)
  })

  test('an ask with options renders its own decision widget inside the callout', async () => {
    const data = await base()
    data.sections[0].cases[0].ask = { text: 'Iterate the prompt, or accept the miss?', options: ['iterate', 'accept'] }
    const html = rulings.render(data)
    const callout = html.slice(html.indexOf('sd-ask'))
    assert.match(callout, /your agent/)
    assert.match(callout, /data-widget-id="ask-/)
    assert.match(callout, /data-option="iterate"/)
    data.sections[0].cases[0].ask = { text: 'x', options: [] }
    assert.throws(() => rulings.render(data), /ask\.options must not be empty/)
  })

  test('case image: string and sized-object forms render; bad px throws', async () => {
    const data = await base()
    data.sections[0].cases[0].image = 'https://x.test/a.jpg'
    data.sections[0].cases[1].image = { src: 'https://x.test/b.jpg', px: 44, round: true }
    const html = rulings.render(data)
    assert.match(html, /<img class="sd-case-image" src="https:\/\/x.test\/a.jpg"/)
    assert.match(html, /class="sd-case-image sd-case-image-round" src="https:\/\/x.test\/b.jpg"[^>]* width="44"/)
    data.sections[0].cases[0].image = { src: 'https://x.test/a.jpg', px: 4 }
    assert.throws(() => rulings.render(data), /px must be a number 16\.\.800/)
  })

  test('a counter puts both verdicts in the title pills, reasoning below', async () => {
    const html = rulings.render(await base())
    assert.match(html, /sd-badge sd-badge-info"[^>]*>key says: in</)
    assert.match(html, /sd-badge sd-badge-warning"[^>]*>model says: out</)
    assert.match(html, /model rationale/)
    assert.match(html, /Model saw no promise\./)
    assert.doesNotMatch(html, /model disagreed — said/, 'the verdict belongs in the pill, not repeated in the block header')
  })

  test('a recorded model verdict that matches the key renders as one aligned pill', async () => {
    const data = await base()
    const plain = data.sections.flatMap((s) => s.cases).find((x) => !x.counter && x.rationale)
    const before = rulings.render(data).match(/model says/g)?.length ?? 0
    plain.model = plain.label
    const html = rulings.render(data)
    assert.match(html, /key \+ model aligned/)
    assert.equal(html.match(/model says/g)?.length ?? 0, before, 'agreement is one pill, not a second verdict')
  })

  test('a bare model label that differs from the key contests the case like a counter', async () => {
    const data = await base()
    const plain = data.sections.flatMap((s) => s.cases).find((x) => !x.counter && x.rationale)
    plain.model = 'out'
    plain.label = 'in'
    const html = rulings.render(data)
    assert.match(html, /sd-badge sd-badge-warning"[^>]*>model says: out</)
    assert.ok(html.includes('data-option="model is good: out"'), 'a recorded disagreement earns the adjudication vote')
    assert.doesNotMatch(html, /key \+ model aligned/)
  })

  test('an undefined model label throws like an undefined case label', async () => {
    const data = await base()
    data.sections[0].cases[0].model = 'nonesuch'
    assert.throws(() => rulings.render(data), /model "nonesuch" has no entry in rulings\.labels/)
  })

  test('counter.saw renders the model input above its rationale, and must be a string', async () => {
    const data = await base()
    const c = data.sections.flatMap((s) => s.cases).find((x) => x.counter)
    c.counter.saw = 'Only the thread text, no calendar.'
    const html = rulings.render(data)
    const sawAt = html.indexOf('what the model saw')
    const reasonAt = html.indexOf('model rationale')
    assert.ok(sawAt >= 0 && sawAt < reasonAt, 'what the model saw must precede its rationale')
    assert.match(html, /Only the thread text, no calendar\./)
    c.counter.saw = 42
    assert.throws(() => rulings.render(data), /counter\.saw must be a non-empty string/)
  })

  test('questions render as decision widgets before any section', async () => {
    const html = rulings.render(await base())
    const qAt = html.indexOf('data-widget-id="question-')
    const sectionAt = html.indexOf('Contested')
    assert.ok(qAt >= 0 && sectionAt >= 0 && qAt < sectionAt)
  })
})

describe('answer-key', () => {
  const base = () => sample('answer-key')

  test('renders teach content before any cell content', async () => {
    const html = answerKey.render(await base())
    const teachAt = html.indexOf('How this eval works')
    const firstCellAt = html.indexOf('Dana Whitfield')
    assert.ok(teachAt >= 0 && firstCellAt >= 0)
    assert.ok(teachAt < firstCellAt, 'teach block must precede the first cell')
  })

  test('groups cells by category and emits one verdict widget per category', async () => {
    const html = answerKey.render(await base())
    const verdicts = [...html.matchAll(/data-widget-id="(verdict-[a-z0-9-]+)"/g)].map((m) => m[1])
    assert.equal(verdicts.length, 2)
    assert.match(verdicts[0], /^verdict-comms-pref-/)
    assert.match(verdicts[1], /^verdict-location-tz-/)
    assert.equal([...html.matchAll(/data-widget-id="cell-[a-z0-9-]+"/g)].length, 3)
  })

  test('punctuation-distinct names get distinct widget ids', async () => {
    const data = await base()
    data.category_labels['C++'] = 'C plus plus'
    data.category_labels['C#'] = 'C sharp'
    const cell = (category) => ({ category, person: 'Same Person', positives: [{ content: 'x' }] })
    data.cells = [cell('C++'), cell('C#')]
    const ids = [...answerKey.render(data).matchAll(/data-widget-id="(cell-[a-z0-9-]+)"/g)].map((m) => m[1])
    assert.equal(ids.length, 2)
    assert.notEqual(ids[0], ids[1], 'C++ and C# must not collapse to one id')
  })

  test('non-Latin names still produce usable, distinct widget ids', async () => {
    const data = await base()
    data.category_labels.comms_pref = 'Communication preferences'
    data.cells = [
      { category: 'comms_pref', person: '田中太郎', positives: [{ content: 'x' }] },
      { category: 'comms_pref', person: 'Ольга Иванова', positives: [{ content: 'y' }] },
    ]
    const ids = [...answerKey.render(data).matchAll(/data-widget-id="(cell-[a-z0-9-]+)"/g)].map((m) => m[1])
    assert.equal(ids.length, 2)
    assert.notEqual(ids[0], ids[1])
    for (const id of ids) assert.match(id, /^cell-comms-pref-[a-z0-9]+$/)
  })

  test('optional fields may be null, the JSON way to say absent', async () => {
    const data = await base()
    data.status_badges = null
    data.how_to_test = null
    const html = answerKey.render(data)
    assert.ok(html.includes('Communication preferences'))
  })

  test('a command-length evidence_copy_prefix throws instead of rendering on every chip', async () => {
    const data = await base()
    data.evidence_copy_prefix = 'psql -d somedb -c "select summary from t where id = " -- '
    assert.throws(() => answerKey.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /evidence_copy_prefix/)
      assert.match(err.message, /inline/)
      return true
    })
    data.evidence_copy_prefix = 'evrow '
    assert.ok(answerKey.render(data).includes('evrow '))
    delete data.evidence_copy_prefix
    assert.ok(answerKey.render(data).includes('sd-evidence'), 'absent prefix renders chips bare')
  })

  test('entry_options adds one compact vote widget per entry, distinct ids, cell override disables', async () => {
    const data = await base()
    data.entry_options = ['agree', 'rule differently']
    const html = answerKey.render(data)
    const entries = data.cells.reduce((n, c) => n + (c.positives?.length ?? 0) + (c.negatives?.length ?? 0), 0)
    const ids = [...html.matchAll(/data-widget-id="(case-[a-z0-9-]+)"/g)].map((m) => m[1])
    assert.equal(ids.length, entries, 'every entry gets a vote widget')
    assert.equal(new Set(ids).size, ids.length, 'vote widget ids must be distinct')
    assert.ok(html.includes('sd-widget-compact'), 'entry votes render compact')

    data.cells = data.cells.map((c) => ({ ...c, entry_options: [] }))
    const off = answerKey.render(data)
    assert.equal([...off.matchAll(/data-widget-id="case-/g)].length, 0, 'per-cell [] switches votes off')
  })

  test('markdown prose is never wrapped in a p — that nests invalidly', async () => {
    const html = answerKey.render(await base())
    assert.doesNotMatch(html, /<p[^>]*>\s*<p>/)
  })

  test('a category with no plain-language label throws', async () => {
    const data = await base()
    delete data.category_labels.comms_pref
    assert.throws(() => answerKey.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /comms_pref/)
      assert.match(err.message, /category_labels/)
      return true
    })
  })

  test('a negative reason with no description throws', async () => {
    const data = await base()
    delete data.reasons.unstated.desc
    assert.throws(() => answerKey.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /reasons\["unstated"\]\.desc/)
      return true
    })
  })

  test('a negative naming a reason absent from the map throws', async () => {
    const data = await base()
    data.cells[0].negatives[1].reason = 'invented_reason'
    assert.throws(() => answerKey.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /invented_reason/)
      return true
    })
  })

  test('unresolved evidence is labelled, never rendered as a bare pointer', async () => {
    const html = answerKey.render(await base())
    assert.match(html, /evrow messages:9902/)
    assert.match(html, /evidence text was not resolved/)
  })

  test('a cell with neither positives nor negatives throws', async () => {
    const data = await base()
    data.cells[1].positives = []
    data.cells[1].negatives = []
    assert.throws(() => answerKey.render(data), TemplateError)
  })

  test('emits no form controls — the publish sanitizer drops them', async () => {
    assert.doesNotMatch(answerKey.render(await base()), /<\s*(input|textarea|select)\b/i)
  })
})

describe('queue', () => {
  const base = () => sample('queue')

  test('open entries render before answered, and only open entries get widgets', async () => {
    const html = queue.render(await base())
    const openAt = html.indexOf('Waiting on you')
    const answeredAt = html.indexOf('Answered')
    assert.ok(openAt >= 0 && answeredAt >= 0 && openAt < answeredAt)
    const ids = [...html.matchAll(/data-widget-id="([^"]+)"/g)].map((m) => m[1])
    assert.deepEqual(ids, ['design-note-extraction-table', 'merge-order-4801', 'pr-4799', 'pr-4801'])
    assert.ok(html.includes('needs your review'), 'answered entry text must still render')
  })

  test('every queue widget carries a print of what its item shows, steady across renders', async () => {
    const prints = (html) => Object.fromEntries([...html.matchAll(/data-widget-id="([^"]+)" data-item-print="([0-9a-f]{12})"/g)].map((m) => [m[1], m[2]]))
    const data = await base()
    const first = prints(queue.render(data))
    assert.deepEqual(Object.keys(first), ['design-note-extraction-table', 'merge-order-4801', 'pr-4799', 'pr-4801'])
    assert.deepEqual(prints(queue.render(data)), first, 'the waiting age is not part of the print')

    data.entries.find((e) => e.id === 'merge-order-4801').question += ' Or hold it?'
    data.open_prs[0].title += ' (rebased)'
    const second = prints(queue.render(data))
    const changed = Object.keys(first).filter((id) => first[id] !== second[id])
    assert.deepEqual(changed, ['merge-order-4801', `pr-${data.open_prs[0].number}`])
  })

  test('answered entries sit inside a collapsed details block', async () => {
    const html = queue.render(await base())
    const answered = html.slice(html.indexOf('<details class="sd-collapse">'))
    assert.ok(answered.includes('<summary>Answered'), 'summary must carry the Answered heading')
    assert.ok(answered.includes('needs your review'), 'answered entry must render inside the collapse body')
  })

  test('an entry with no options gets the approve/reject/discuss default', async () => {
    const html = queue.render(await base())
    const first = html.slice(html.indexOf('design-note-extraction-table'))
    for (const opt of ['approve', 'reject', 'discuss']) {
      assert.ok(first.includes(`data-option="${opt}"`), `default option ${opt} missing`)
    }
    assert.ok(html.includes('data-option="hold for schema PR"'), 'explicit options must be honoured')
  })

  test('open entries carry a live-age time element pinned to filed_at', async () => {
    const html = queue.render(await base())
    const ages = [...html.matchAll(/<time class="sd-muted" datetime="([^"]+)" data-live-age>waiting /g)]
    assert.equal(ages.length, 2, 'one age per open entry, none for answered')
    assert.equal(ages[0][1], '2026-08-03T18:00:00.000Z')
  })

  test('review stamps flag artifacts that changed since the last review', async () => {
    const html = queue.render(await base())
    assert.match(html, /sd-badge-success">current</)
    assert.match(html, /sd-badge-warning">changed since review</)
  })

  test('open PRs render in given order with their dependency', async () => {
    const html = queue.render(await base())
    assert.ok(html.indexOf('#4799') < html.indexOf('#4801'), 'data order is merge order')
    assert.match(html, /waits on #4799/)
  })

  test('open PRs carry an owning-pane column; a PR without one renders a dash', async () => {
    const html = queue.render(await base())
    const prSection = html.slice(html.indexOf('Open PRs'))
    assert.match(prSection, /<th>Pane<\/th>/)
    const row4799 = prSection.slice(prSection.indexOf('#4799'), prSection.indexOf('#4801'))
    assert.match(row4799, /<td>a2<\/td>/)
    const row4801 = prSection.slice(prSection.indexOf('#4801'))
    assert.match(row4801, /<td>—<\/td><td>waits on #4799<\/td>/)
  })

  test('an unknown kind throws a readable TemplateError', async () => {
    const data = await base()
    data.entries[0].kind = 'vibe'
    assert.throws(() => queue.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /kind must be one of/)
      return true
    })
  })

  test('duplicate open-entry ids throw — two widgets must not share a key', async () => {
    const data = await base()
    data.entries[1].id = data.entries[0].id
    assert.throws(() => queue.render(data), TemplateError)
  })

  test('title and body render on the card; a long body folds into a collapse', async () => {
    const data = await base()
    data.entries[0].title = 'Extraction intermediates table'
    data.entries[0].body = 'Short brief with **markdown**.'
    data.entries[1].body = 'x'.repeat(500)
    const html = queue.render(data)
    assert.match(html, /<div class="sd-card-title">Extraction intermediates table<\/div>/)
    assert.match(html, /Short brief with <strong>markdown<\/strong>/)
    const second = html.slice(html.indexOf('merge-order-4801') - 2000, html.indexOf('merge-order-4801') + 2000)
    assert.match(second, /<summary>the brief<\/summary>/)
  })

  test('a question renders its inline markdown, so a merge entry\'s PR link is clickable', async () => {
    const data = await base()
    const merge = data.entries.find((e) => e.id === 'merge-order-4801')
    merge.question = 'Merge [#8884](https://github.com/org/repo/pull/8884) at head `98d72c4`?'
    const html = queue.render(data)
    assert.match(html, /<p><strong>Merge <a href="https:\/\/github.com\/org\/repo\/pull\/8884">#8884<\/a> at head <code>98d72c4<\/code>\?<\/strong><\/p>/)
    assert.ok(!html.includes('[#8884]'), 'the markdown source must not print raw')
    const flagged = readerChecks(html).filter((f) => /PR number/.test(f.detail) && f.sample.includes('#8884'))
    assert.equal(flagged.length, 0, 'a linked PR number in a question is not a bare one')
  })

  test('an open decision with no body and no context_link throws', async () => {
    const data = await base()
    delete data.entries[0].context_link
    assert.throws(() => queue.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /no body and no context_link/)
      return true
    })
    data.entries[0].body = 'The brief.'
    assert.doesNotThrow(() => queue.render(data))
  })

  test('a title that restates the question throws; a short label passes', async () => {
    const data = await base()
    data.entries[0].title = 'Should the extraction intermediates table ship before the schema PR, or wait?'
    assert.throws(() => queue.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /asks a question/)
      return true
    })
    data.entries[0].title = 'x'.repeat(81)
    assert.throws(() => queue.render(data), /title is 81 chars/)
    data.entries[0].title = 'Extraction intermediates table'
    assert.doesNotThrow(() => queue.render(data))
  })

  test('a long body on an open decision needs a read_first; a merge entry is exempt', async () => {
    const data = await base()
    data.entries[0].body = 'x'.repeat(401)
    assert.throws(() => queue.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /no read_first/)
      return true
    })
    data.entries[0].read_first = { url: 'http://127.0.0.1:4400/b/abc', title: 'The design note' }
    assert.doesNotThrow(() => queue.render(data))
    data.entries[1].body = 'x'.repeat(401)
    assert.doesNotThrow(() => queue.render(data), 'merge entries carry the PR as context')
  })

  test('an option label over five words throws and names basis', async () => {
    const data = await base()
    data.entries[0].options = [
      { value: 'close', label: 'Recommended: close it first, the agent adds the change with a test', recommended: true },
      { value: 'accept', label: 'Accept it' },
    ]
    assert.throws(() => queue.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /options\[0\]\.label is 12 words/)
      assert.match(err.message, /"basis"/)
      return true
    })
    data.entries[0].options[0] = { value: 'close', label: 'Close it first', basis: 'The agent adds the change with a test.', recommended: true }
    assert.doesNotThrow(() => queue.render(data))
    data.entries[0].options = ['a plain string label of seven words here']
    assert.throws(() => queue.render(data), /label is 8 words/)
  })

  test('a resolution on a still-open entry throws — that is how a board goes stale', async () => {
    const data = await base()
    data.entries[0].resolution = 'Approved — shipped in the follow-up PR.'
    assert.throws(() => queue.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /still status "open"/)
      return true
    })
    data.entries[0].status = 'answered'
    assert.doesNotThrow(() => queue.render(data))
  })

  test('resolved_at alone also throws, and an answered entry may carry both', async () => {
    const data = await base()
    data.entries[0].resolved_at = '2026-08-18T00:00:00Z'
    assert.throws(() => queue.render(data), TemplateError)
    data.entries[0].status = 'answered'
    data.entries[0].resolution = 'Answered on the board.'
    assert.doesNotThrow(() => queue.render(data))
  })

  test('a seeded board with empty sections still renders', async () => {
    const html = queue.render({ campaign: 'fresh-campaign', entries: [], review_stamps: [], open_prs: [] })
    assert.ok(html.includes('Nothing waiting.'))
    assert.doesNotMatch(html, /Review stamps|Open PRs|Project boards/)
  })

  test('each open PR row offers Merge for me, then I merged it, on one widget', async () => {
    const html = queue.render(await base())
    const section = html.slice(html.indexOf('Open PRs'))
    assert.match(section, /<th>Merge<\/th>/)
    const rows = section.slice(0, section.indexOf('</table>')).split('<tr>').slice(2)
    assert.equal(rows.length, 2)
    for (const [i, id] of ['pr-4799', 'pr-4801'].entries()) {
      assert.equal(rows[i].split('data-widget-id=').length - 1, 1, `${id} row must hold one widget`)
      assert.ok(rows[i].includes(`data-widget-id="${id}"`), `${id} widget missing`)
      const merge = rows[i].indexOf('data-option="merge">Merge for me</button>')
      const merged = rows[i].indexOf('data-option="merged">I merged it</button>')
      assert.ok(merge !== -1 && merged !== -1, `${id} needs both buttons`)
      assert.ok(merge < merged, `${id}: Merge for me comes first`)
    }
  })

  test('a PR number colliding with an entry id throws', async () => {
    const data = await base()
    data.entries[0].id = 'pr-4799'
    assert.throws(() => queue.render(data), TemplateError)
  })

  test('project boards render as a linked section', async () => {
    const html = queue.render(await base())
    const section = html.slice(html.indexOf('Project boards'))
    assert.match(section, /<a href="http:\/\/127\.0\.0\.1:4400\/b\/deadbeef">design coverage<\/a>/)
    assert.match(section, /phase plan with per-PR coverage/)
  })

  test('read_first validation errors name the full field path', async () => {
    const data = await base()
    data.entries[0].read_first = { url: '', title: 'Design board', by: 'agent-a' }
    assert.throws(() => queue.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /entries\[0\]\.read_first\.url/)
      return true
    })
    data.entries[0].read_first = { url: 'http://localhost/b/abc', title: '' }
    assert.throws(() => queue.render(data), (err) => {
      assert.match(err.message, /entries\[0\]\.read_first\.title/)
      return true
    })
    data.entries[0].read_first = { url: 'http://localhost/b/abc', title: 'Board', by: 42 }
    assert.throws(() => queue.render(data), (err) => {
      assert.match(err.message, /entries\[0\]\.read_first\.by/)
      return true
    })
  })

  test('read_first renders above the question, with and without by', async () => {
    const data = await base()
    data.entries[0].read_first = { url: 'http://localhost/b/xyz', title: 'Design notes', by: 'agent-a' }
    const htmlWith = queue.render(data)
    const cardWith = htmlWith.slice(htmlWith.indexOf('design-note-extraction-table') - 500, htmlWith.indexOf('design-note-extraction-table') + 3000)
    assert.match(cardWith, /class="sd-read-first"/)
    assert.match(cardWith, /<a href="http:\/\/localhost\/b\/xyz">Design notes<\/a>/)
    assert.match(cardWith, /by agent-a/)
    const readFirstPos = cardWith.indexOf('sd-read-first')
    const questionPos = cardWith.indexOf('<strong>')
    assert.ok(readFirstPos < questionPos, 'read_first must appear before the question')

    data.entries[0].read_first = { url: 'http://localhost/b/xyz', title: 'Design notes' }
    const htmlWithout = queue.render(data)
    assert.match(htmlWithout, /class="sd-read-first"/)
    assert.doesNotMatch(htmlWithout.slice(htmlWithout.indexOf('sd-read-first'), htmlWithout.indexOf('sd-read-first') + 200), /by /)
  })

  test('string options still produce the approve/reject/discuss default when omitted', async () => {
    const data = await base()
    delete data.entries[0].options
    const html = queue.render(data)
    for (const opt of ['approve', 'reject', 'discuss']) {
      assert.ok(html.includes(`data-option="${opt}"`), `default option ${opt} missing`)
    }
    data.entries[1].options = ['yes', 'no']
    const html2 = queue.render(data)
    assert.ok(html2.includes('data-option="yes"'))
    assert.ok(html2.includes('data-option="no"'))
  })

  test('option objects with basis and recommended render the basis list above the buttons', async () => {
    const data = await base()
    data.entries[0].options = [
      { value: 'approve', label: 'Approve', basis: 'Ships the design as-is.', recommended: true },
      { value: 'reject', label: 'Reject', basis: 'Blocks the PR until revised.' },
    ]
    const html = queue.render(data)
    const card = html.slice(html.indexOf('design-note-extraction-table') - 500, html.indexOf('design-note-extraction-table') + 3000)
    assert.match(card, /class="sd-widget-basis"/)
    assert.match(card, /Ships the design as-is\./)
    assert.match(card, /Blocks the PR until revised\./)
    assert.match(card, /class="sd-widget-pick">recommended</)
    const basisPos = card.indexOf('sd-widget-basis')
    const buttonsPos = card.indexOf('sd-widget-options')
    assert.ok(basisPos < buttonsPos, 'basis list must appear above the buttons')
  })

  test('backlog renders folded under the open asks, one Build this button per row', async () => {
    const data = await base()
    data.backlog = [
      { id: 'dark-mode', title: 'Dark mode for boards', source: 'agent idea, 18 Oct' },
      { id: 'csv-export', title: 'Export feedback as CSV', source: 'you said backlog' },
    ]
    const html = queue.render(data)
    const at = html.indexOf('<summary>Backlog (parked) <span class="sd-count">2</span></summary>')
    assert.ok(at > html.indexOf('Waiting on you') && at < html.indexOf('<summary>Answered'), 'backlog sits between open and answered')
    assert.ok(html.lastIndexOf('<details class="sd-collapse">', at) > html.indexOf('Waiting on you'), 'backlog must be inside a closed details block')
    const section = html.slice(at, html.indexOf('</details>', at))
    assert.match(section, /Dark mode for boards/)
    assert.match(section, /you said backlog/)
    for (const id of ['backlog-dark-mode', 'backlog-csv-export']) {
      assert.ok(section.includes(`data-widget-id="${id}"`), `${id} widget missing`)
    }
    assert.equal([...section.matchAll(/<button type="button" data-option="build">Build this<\/button>/g)].length, 2)
  })

  test('an empty or missing backlog renders nothing', async () => {
    const data = await base()
    assert.doesNotMatch(queue.render(data), /Backlog/)
    data.backlog = []
    assert.doesNotMatch(queue.render(data), /Backlog/)
  })

  test('backlog rows are validated and their ids must be unique', async () => {
    const data = await base()
    data.backlog = [{ id: 'x', title: 'An idea' }]
    assert.throws(() => queue.render(data), /backlog\[0\]\.source/)
    data.backlog = [{ id: 'x', title: 'An idea', source: 'a' }, { id: 'x', title: 'Another', source: 'b' }]
    assert.throws(() => queue.render(data), /duplicate widget id "backlog-x"/)
  })
})

describe('replay', () => {
  const base = () => sample('replay')

  test('each case renders the user card, one reply card per arm, judge badge and reasoning', async () => {
    const html = replay.render(await base())
    assert.match(html, /<div class="sd-card-title">user<\/div>/)
    assert.match(html, /<div class="sd-card-title">full context<\/div>/)
    assert.match(html, /<div class="sd-card-title">summary<\/div>/)
    assert.match(html, /judge: equivalent/)
    assert.match(html, /Both replies retrieve the same document state/)
  })

  test('default vote options are the arms plus tie and all-bad', async () => {
    const data = await base()
    delete data.cases[0].verdict
    delete data.cases[0].ask
    const html = replay.render(data)
    const widgetAt = html.indexOf('data-widget-id="v-pratham-p1"')
    assert.ok(widgetAt >= 0)
    const w = html.slice(widgetAt, html.indexOf('data-widget-id', widgetAt + 1))
    for (const o of ['full context', 'summary', 'tie', 'all-bad']) {
      assert.ok(w.includes(`data-option="${o}"`), `default option "${o}" missing`)
    }
    assert.match(w, /Your call on this exchange\?/)
  })

  test('a verdict override replaces the defaults; "verdict": false renders no widget', async () => {
    const html = replay.render(await base())
    assert.match(html, /data-option="summary weaker"/)
    assert.doesNotMatch(html, /data-option="all-bad"/)
    const data = await base()
    data.cases[1].verdict = false
    assert.equal((replay.render(data).match(/data-widget-id=/g) ?? []).length, 1)
  })

  test('a replies object missing an arm names the arm and the case path', async () => {
    const data = await base()
    delete data.cases[1].replies.summary
    assert.throws(() => replay.render(data), (err) => {
      assert.ok(err instanceof TemplateError)
      assert.match(err.message, /replay\.cases\[1\]\.replies/)
      assert.match(err.message, /"summary"/)
      return true
    })
  })

  test('fewer than 2 arms, more than 4, and duplicate arms throw', async () => {
    const data = await base()
    data.arms = ['solo']
    assert.throws(() => replay.render(data), /at least 2 arms/)
    data.arms = ['a', 'b', 'c', 'd', 'e']
    assert.throws(() => replay.render(data), /at most 4 arms/)
    data.arms = ['full context', 'full context']
    assert.throws(() => replay.render(data), /must be unique/)
  })

  test('duplicate case ids, a judge without a verdict, and a reference without text throw', async () => {
    let data = await base()
    data.cases[1].id = data.cases[0].id
    assert.throws(() => replay.render(data), /duplicate case id/)
    data = await base()
    delete data.cases[0].judge.verdict
    assert.throws(() => replay.render(data), /replay\.cases\[0\]\.judge\.verdict/)
    data = await base()
    data.cases[0].reference = { label: 'x' }
    assert.throws(() => replay.render(data), /replay\.cases\[0\]\.reference\.text/)
  })

  test('a long user message renders a lead cut at a paragraph break, full text collapsed', async () => {
    const data = await base()
    data.cases = [data.cases[0]]
    data.cases[0].user = `${'A'.repeat(400)}\n\n${'B'.repeat(900)}`
    const html = replay.render(data)
    const detailsAt = html.indexOf('<details')
    assert.ok(detailsAt >= 0, 'long message must collapse')
    assert.match(html, /full message \(1,302 chars\)/)
    assert.doesNotMatch(html.slice(0, detailsAt), /BBB/, 'the lead must stop at the paragraph break')
    assert.match(html.slice(detailsAt), /BBB/)
  })

  test('the lead never leaves a code fence open', async () => {
    const data = await base()
    data.cases = [data.cases[0]]
    data.cases[0].user = `intro line\n\n\`\`\`js\n${'const x = 1\n'.repeat(120)}\`\`\``
    const html = replay.render(data)
    const lead = html.slice(0, html.indexOf('<details'))
    assert.match(lead, /intro line/)
    assert.doesNotMatch(lead, /const x = 1/, 'an unclosed fence must fall out of the lead')
    assert.doesNotMatch(lead, /<pre>/)
  })
})
