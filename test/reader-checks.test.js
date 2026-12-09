import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readerChecks, formatFindings, sinceLast } from '../daemon/reader-checks.js'

// Helper: a paragraph whose text is exactly n copies of "word".
const wallP = (n) => `<p>${'word '.repeat(n).trim()}</p>`

describe('wall', () => {
  test('paragraph over 110 words is flagged', () => {
    const findings = readerChecks(wallP(112))
    assert.equal(findings.length, 1)
    assert.equal(findings[0].type, 'wall')
    assert.match(findings[0].detail, /112-word paragraph/)
  })

  test('paragraph at or under 110 words is clean', () => {
    assert.equal(readerChecks(wallP(110)).length, 0)
  })
})

describe('frame', () => {
  const decision = (inner) => `<div data-widget="decision" data-widget-id="d1">${inner}<div class="sd-widget-options"><button type="button" data-option="a">a</button></div></div>`

  test('a decision without the frame lines is flagged by widget id', () => {
    const findings = readerChecks(decision('<div class="sd-widget-prompt">q</div>'))
    assert.equal(findings.filter((f) => f.type === 'frame').length, 1)
    assert.match(findings.find((f) => f.type === 'frame').sample, /d1/)
  })

  test('a decision carrying the frame is clean, and a vote needs none', () => {
    assert.equal(readerChecks(decision('<div class="sd-widget-frame"><p>x</p></div><div class="sd-widget-prompt">q</div>')).filter((f) => f.type === 'frame').length, 0)
    const vote = '<div data-widget="approve" data-widget-id="v1"><div class="sd-widget-prompt">ok?</div><div class="sd-widget-options"><button type="button" data-option="yes">yes</button></div></div>'
    assert.equal(readerChecks(vote).filter((f) => f.type === 'frame').length, 0)
  })
})

const ABOUT = '<div class="sd-about"><div class="sd-about-title">What this is</div><p>The chat finds a tool it was not given and runs it; this round changes how it runs one.</p></div>'

describe('about', () => {
  const section = '<section class="sd-section"><h2>h</h2><p>b</p></section>'
  const types = (html, opts) => readerChecks(html, opts).map((f) => f.type)

  test('a review board with no "What this is" block is flagged; other templates are not', () => {
    assert.deepEqual(types(section, { template: 'review' }), ['about'])
    assert.deepEqual(types(section, { template: 'queue' }), [])
    assert.deepEqual(types(section), [])
  })

  test('a block that says what the work is passes; one that opens on the ask or a status is flagged with its first words', () => {
    assert.deepEqual(types(ABOUT + section, { template: 'review' }), [])
    for (const opener of ['What I need from you', '5 decisions, then one approve.', 'One pick.', 'Round 4: done.', 'Approve the three lines below.', 'Sign off one case.']) {
      const html = `<div class="sd-about"><div class="sd-about-title">What this is</div><p>${opener}</p></div>` + section
      const f = readerChecks(html, { template: 'review' }).filter((x) => x.type === 'about')
      assert.equal(f.length, 1, opener)
      assert.match(f[0].detail, /opens on the ask or a status/)
      assert.ok(f[0].sample.startsWith(opener.split(' ').slice(0, 3).join(' ')), f[0].sample)
    }
  })

  test('a count that goes on to say what the work is in the same paragraph passes', () => {
    const p = '5 decisions, then one approve. First: which screens the rule covers. The rule is drafted around the recommended answers below; the PR opens with this text and merges only after you approve it here.'
    assert.deepEqual(types(`<div class="sd-about"><div class="sd-about-title">What this is</div><p>${p}</p></div>` + section, { template: 'review' }), [])
  })
})

describe('stack', () => {
  test('a stacked grid is reported once per block; a plain grid is not', () => {
    const html = '<div class="sd-grid sd-grid-stack"><div class="sd-card">a</div></div><div class="sd-grid"><div class="sd-card">b</div></div>'
    const f = readerChecks(html).filter((x) => x.type === 'stack')
    assert.equal(f.length, 1)
    assert.match(f[0].detail, /1 block/)
  })
})

describe('shorthand', () => {
  test('undefined token in prose is flagged', () => {
    const html = '<p>APR-01 shipped last week.</p>'
    const findings = readerChecks(html)
    assert.equal(findings.length, 1)
    assert.equal(findings[0].type, 'shorthand')
    assert.match(findings[0].sample, /APR-01/)
  })

  test('token defined in any table cell (including second column) is not flagged', () => {
    // False positive fix: the old code only read the first <td> per row.
    const html = `
      <table>
        <tr><td>Campaign tracker</td><td>APR-01</td></tr>
      </table>
      <p>APR-01 shipped last week.</p>`
    assert.equal(readerChecks(html).filter((f) => f.type === 'shorthand').length, 0)
  })

  test('token defined in first column is also not flagged', () => {
    const html = `
      <table><tr><td>APR-01</td><td>approval queue</td></tr></table>
      <p>APR-01 shipped last week.</p>`
    assert.equal(readerChecks(html).filter((f) => f.type === 'shorthand').length, 0)
  })

  test('token inside a code span is not flagged', () => {
    const html = '<p>The <code>APR-01</code> handler runs first.</p>'
    assert.equal(readerChecks(html).filter((f) => f.type === 'shorthand').length, 0)
  })
})

describe('pointer', () => {
  test('"see round N" phrase is flagged', () => {
    const html = '<p>For details see round 9.</p>'
    const findings = readerChecks(html)
    assert.equal(findings.length, 1)
    assert.equal(findings[0].type, 'pointer')
  })

  test('"full text: /" phrase is flagged', () => {
    const html = '<p>Full text: /data/file.txt</p>'
    const findings = readerChecks(html).filter((f) => f.type === 'pointer')
    assert.equal(findings.length, 1)
  })
})

describe('label', () => {
  test('button over three words is flagged, as the text asks for two or three', () => {
    const html = '<button data-option="a">Approve as written today</button>'
    const findings = readerChecks(html)
    assert.equal(findings.length, 1)
    assert.equal(findings[0].type, 'label')
    assert.match(findings[0].detail, /4-word button/)
  })

  test('button of three words or fewer is clean', () => {
    const html = '<button data-option="a">Approve as written</button>'
    assert.equal(readerChecks(html).filter((f) => f.type === 'label').length, 0)
  })

  test('a button without data-option is not checked', () => {
    const html = '<button>Submit this very long label text here</button>'
    assert.equal(readerChecks(html).filter((f) => f.type === 'label').length, 0)
  })
})

describe('formatting', () => {
  test('html tag printed as escaped text is flagged', () => {
    const html = '<p>Use &lt;br to break lines.</p>'
    const findings = readerChecks(html).filter((f) => f.type === 'formatting')
    assert.equal(findings.length, 1)
    assert.match(findings[0].detail, /html tag/)
  })

  test('unfilled placeholder is flagged', () => {
    const html = '<p>PR {TICKET_ID} was merged.</p>'
    const findings = readerChecks(html).filter((f) => f.type === 'formatting')
    assert.equal(findings.length, 1)
    assert.match(findings[0].detail, /placeholder/)
  })

  test('bare PR number with no link is flagged', () => {
    const html = '<p>See #6485 for details.</p>'
    const findings = readerChecks(html).filter((f) => f.type === 'formatting')
    assert.equal(findings.length, 1)
    assert.match(findings[0].detail, /PR number/)
  })

  test('a tag, a placeholder or a stacked-grid class quoted inside a fence or a code span is not flagged', () => {
    const fence = '<pre><code>-    ? `&lt;p&gt;&lt;b&gt;x&lt;/b&gt;&lt;/p&gt;` {TICKET_ID}\n const n = html.match(/class="sd-grid sd-grid-stack"/g)</code></pre>'
    const html = `<p>The diff:</p>${fence}<p>Write <code>&lt;br/&gt;</code> in a label.</p>`
    assert.deepEqual(readerChecks(html).filter((f) => f.type === 'formatting' || f.type === 'stack'), [])
    assert.equal(readerChecks(html + '<p>Use &lt;br here.</p>').filter((f) => f.type === 'formatting').length, 1)
  })

  test('linked PR number is not flagged', () => {
    const html = '<p>See <a href="https://github.com/org/repo/pull/6485">#6485</a> for details.</p>'
    assert.equal(readerChecks(html).filter((f) => f.type === 'formatting').length, 0)
  })
})

describe('blockquote false positive fix', () => {
  test('200-word paragraph inside a blockquote yields no wall finding', () => {
    const html = `<blockquote>${wallP(200)}</blockquote>`
    assert.equal(readerChecks(html).filter((f) => f.type === 'wall').length, 0)
  })

  test('escaped tags inside a blockquote yield no formatting finding', () => {
    const html = '<blockquote><p>Example: &lt;br tags break lines.</p></blockquote>'
    assert.equal(readerChecks(html).filter((f) => f.type === 'formatting').length, 0)
  })

  test('a wall paragraph outside a blockquote is still flagged', () => {
    const html = `<blockquote>${wallP(200)}</blockquote>${wallP(112)}`
    const walls = readerChecks(html).filter((f) => f.type === 'wall')
    assert.equal(walls.length, 1)
  })

  test('hex colours inside a baked diagram or a style block are not bare PR numbers', () => {
    const html = '<svg><g style="fill:#333;stroke:#000"><text>node</text></g></svg><style>.x{color:#a5d8ff}</style><p>one short line.</p>'
    assert.equal(readerChecks(html).filter((f) => f.type === 'formatting').length, 0)
  })

  test('a bare PR number in prose is still flagged', () => {
    const html = '<svg><g style="fill:#333"></g></svg><p>merged as #4123 this morning.</p>'
    assert.equal(readerChecks(html).filter((f) => f.type === 'formatting').length, 1)
  })
})

describe('table', () => {
  const row = (...cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`
  const table = (rows) => `<table><thead><tr><th>Run</th><th>Case</th></tr></thead><tbody>${rows}</tbody></table>`
  // The real shape: one row per (run, miss) pair, so each run label repeats.
  const crossProduct = table(
    ['before', 'before', 'before', 'cut 1', 'cut 1', 'cut 1', 'cut 2', 'cut 2', 'final', 'final']
      .map((r, i) => row(r, `case ${i}`)).join(''),
  )

  test('a first column repeating under half is flagged, with the worst value', () => {
    const findings = readerChecks(crossProduct)
    assert.deepEqual(findings.map((f) => f.type), ['table'])
    assert.match(findings[0].detail, /10-row table, 4 distinct values in the first column/)
    assert.match(findings[0].sample, /"before" 3 times/)
  })

  test('one row per thing is clean, however long', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row(`case ${i}`, 'what it did')).join('')
    assert.equal(readerChecks(table(rows)).length, 0)
  })

  test('a table under six body rows never fires, even repeating every value', () => {
    const rows = Array.from({ length: 5 }, () => row('same', 'x')).join('')
    assert.equal(readerChecks(table(rows)).length, 0)
  })

  test('exactly half distinct fires; just over half does not', () => {
    const half = ['a', 'a', 'b', 'b', 'c', 'c'].map((v) => row(v, 'x')).join('')
    assert.equal(readerChecks(table(half)).length, 1, 'three of six is the boundary and counts')
    const over = ['a', 'a', 'b', 'c', 'd', 'e'].map((v) => row(v, 'x')).join('')
    assert.equal(readerChecks(table(over)).length, 0, 'five of six is not a cross product')
  })

  test('header rows are not counted as body rows', () => {
    // Five body rows plus a header must stay under the six-row floor.
    const rows = Array.from({ length: 5 }, () => row('same', 'x')).join('')
    assert.equal(readerChecks(table(rows)).length, 0)
  })

  test('a quoted specimen is not the author\'s own table', () => {
    assert.equal(readerChecks(`<blockquote>${crossProduct}</blockquote>`).length, 0)
  })
})

describe('prose', () => {
  // Three paragraphs of 100 words each: no single one is a wall, the section is.
  const paras = Array.from({ length: 3 }, () => wallP(100)).join('')
  const section = (inner) => `<section class="sd-section"><h2>Data flow</h2>${inner}</section>`

  test('a 300-word section of only paragraphs is flagged with its heading', () => {
    const findings = readerChecks(section(paras))
    assert.deepEqual(findings.map((f) => f.type), ['prose'])
    assert.match(findings[0].detail, /300-word section/)
    assert.equal(findings[0].sample, 'Data flow')
  })

  test('the same section with a table, a list, a diagram, or a block is clean', () => {
    for (const block of ['<table><tr><td>x</td></tr></table>', '<ul><li>x</li></ul>', '<div class="sd-grid"></div>', '<div class="sd-callout">x</div>', '<div class="sd-diagram"><svg><text>a</text></svg></div>', '<div class="sd-diagram sd-diagram-themed"><svg></svg></div>']) {
      assert.equal(readerChecks(section(paras + block)).length, 0, block)
    }
  })

  test('a section at or under 250 words is clean', () => {
    assert.equal(readerChecks(section(wallP(100) + wallP(100) + wallP(50))).length, 0)
  })
})

describe('fold', () => {
  // Stamped as publish stamps it; the title's four words count as folded.
  const fold = (n) => `<details class="sd-collapse sd-fold" data-sid="s-1"><summary>How it was counted</summary><div class="sd-collapse-body">${wallP(n)}</div></details>`
  const section = (shown, ...folds) => `<section class="sd-section"><h2>What it costs</h2>${wallP(shown)}${folds.map(fold).join('')}</section>`
  const found = (html) => readerChecks(html).filter((f) => f.type === 'fold')

  test('a fold shorter than the prose it sits under is clean', () => {
    assert.equal(found(section(100, 60)).length, 0)
    assert.equal(found(section(100, 40, 40)).length, 0)
  })

  test('more folded than shown is flagged with both counts and the heading', () => {
    const findings = found(section(60, 40, 40))
    assert.equal(findings.length, 1)
    assert.match(findings[0].detail, /88 words folded under 60 shown/)
    assert.equal(findings[0].sample, 'What it costs')
  })

  test('a fold over 250 words is flagged even under longer prose', () => {
    const html = `<section class="sd-section"><h2>What it costs</h2>${wallP(100).repeat(4)}<ul><li>x</li></ul>${fold(100).replace(wallP(100), wallP(100).repeat(3))}</section>`
    assert.match(found(html)[0].detail, /304-word fold/)
  })

  test('a section with no fold is never flagged', () => {
    assert.equal(found('<section class="sd-section"><h2>h</h2><p>b</p></section>').length, 0)
  })

  test('a fenced text in a fold is not counted, its prose is', () => {
    const fenced = (prose, code) => `<details class="sd-collapse sd-fold"><summary>Preview: the assembled prompt</summary><div class="sd-collapse-body">${wallP(prose)}<pre><code>${wallP(code)}</code></pre></div></details>`
    const page = (prose) => `<section class="sd-section"><h2>What it costs</h2>${wallP(100)}${fenced(prose, 400)}</section>`
    assert.equal(found(page(20)).length, 0)
    assert.match(found(page(150))[0].detail, /154 words folded under 100 shown/)
  })

  test('a table of terms in a fold is not counted, another table is', () => {
    const table = (head) => `<div class="sd-tablewrap"><table><thead><tr><th>${head}</th><th>Meaning</th></tr></thead><tbody><tr><td>run</td><td>${wallP(120)}</td></tr></tbody></table></div>`
    const folded = (head) => `<details class="sd-collapse sd-fold"><summary>Terms used on this board</summary><div class="sd-collapse-body">${table(head)}</div></details>`
    const page = (head) => `<section class="sd-section"><h2>What it costs</h2>${wallP(100)}${folded(head)}</section>`
    assert.equal(found(page('Term')).length, 0)
    assert.match(found(page('Test'))[0].detail, /words folded under 100 shown/)
  })
})

describe('clean board', () => {
  test('a well-formed board yields zero findings', () => {
    const html = `
      <table>
        <tr><td>APR-01</td><td>approval queue card</td></tr>
        <tr><td>SCR-01</td><td>screenshot service ticket</td></tr>
      </table>
      <p>APR-01 and SCR-01 are the two tickets in scope.</p>
      <p>Each has a clear owner and a deadline.</p>
      <button data-option="yes">Approve</button>
      <button data-option="no">Defer</button>`
    assert.equal(readerChecks(html).length, 0)
  })
})

describe('sinceLast', () => {
  test('a finding present last round is carried, a new one is fresh', () => {
    const prev = readerChecks(wallP(112))
    const cur = readerChecks(`${wallP(112)}<p>merged as #4123 today.</p>`)
    const { fresh, carried } = sinceLast(cur, prev)
    assert.equal(carried, 1)
    assert.deepEqual(fresh.map((f) => f.type), ['formatting'])
  })

  test('the first round carries nothing', () => {
    const cur = readerChecks(wallP(112))
    assert.deepEqual(sinceLast(cur, []), { fresh: cur, carried: 0 })
  })
})

describe('formatFindings', () => {
  test('returns empty string for zero findings', () => {
    assert.equal(formatFindings([]), '')
  })

  test('includes reader checks header and bullet format', () => {
    const findings = readerChecks(wallP(112))
    const out = formatFindings(findings)
    assert.match(out, /^reader checks:/)
    assert.match(out, /• 112-word paragraph/)
    assert.match(out, /rule:/)
  })
})

test('a long review section with a table is clean: the one documented bar is 250 words with no structure', () => {
  const para = ('<p>' + 'word '.repeat(100) + '</p>').repeat(3)
  const section = (inner) => `${ABOUT}<section class="sd-section"><h2>B. Triage</h2>${inner}</section>`
  const types = (html, opts) => readerChecks(html, opts).map((f) => f.type)
  assert.deepEqual(types(section(para + '<table><tr><td>a</td></tr></table>' + para), { template: 'review' }), [])
  assert.deepEqual(types(section(para + para), { template: 'review' }), ['prose'])
  assert.deepEqual(types(section(para + '<div class="sd-diagram-error">Diagram did not render</div>' + para), { template: 'review' }), ['prose'], 'a diagram that failed to render is not structure')
})
