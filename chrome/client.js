// easel chrome runtime. Owns all sf-* DOM (vocabulary documented in docs/api.md);
// styling lives in easel.css. No framework, no build step.

import { WB } from './whiteboard-protocol.js'

const KEY = document.body.dataset.key
const CONTENT = document.getElementById('sf-content')
const CHROME = document.getElementById('sf-chrome')

const CLIENT_ID_STORAGE = 'sf-client-id'
let clientId = localStorage.getItem(CLIENT_ID_STORAGE)
if (!clientId) {
  clientId = crypto.randomUUID()
  localStorage.setItem(CLIENT_ID_STORAGE, clientId)
}

const api = {
  async get(path) {
    const res = await fetch(path)
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText)
    return res.json()
  },
  async send(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) {
      // The payload rides along: a 409 conflict is told apart by its code, never
      // by its message text.
      const payload = await res.json().catch(() => ({}))
      const err = new Error(payload.error || res.statusText)
      err.body = payload
      throw err
    }
    return res.json()
  },
}

const QUEUE_HOTKEY = 'f'
const QUEUE_HOTKEY_LABEL = 'press f'
const CHAT_HOTKEY = 'c'
const CHAT_HOTKEY_LABEL = 'press c'
const THEME_HOTKEY = 't'
const ANNOTATE_HOTKEY = 'a'
const ROUND_BACK_HOTKEY = 'q'
const ROUND_FORWARD_HOTKEY = 'w'
const TAB_BACK_HOTKEY = 'z'
const TAB_FORWARD_HOTKEY = 'x'
const NEXT_PICK_HOTKEY = 'n'
const PREV_PICK_HOTKEY = 'b'
const WIDTH_NARROW_HOTKEY = 'e'
const WIDTH_WIDEN_HOTKEY = 'r'
const SEND_HOTKEY = 's'
const SEND_HOTKEY_LABEL = 'Cmd+Shift+S'
const COMPACT_QUERY = '(max-width: 1500px)'
const WIDTH_MIN = 600
const WIDTH_MAX = 1400
const WIDTH_KEY_STEP = 40
const MARKER_HUES = 6
const TABLE_ROW_TAGS = new Set(['TR', 'TABLE', 'THEAD', 'TBODY'])

const state = {
  data: null,          // last /state payload
  viewingRound: null,  // null = follow latest
  annotating: false,
  diffView: true,
  roundsExpanded: false, // false = pills scroll on one line; true = wrap to a grid
  compact: false,      // true = the whole chrome collapses to one row
  draftsByKey: new Map(), // anchor key (sid, or sid@x,y for pins) -> draft items, for page-side removal
}

// ---------------------------------------------------------------- chrome DOM

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

// Inline style, not the hidden attribute: easel.css sets explicit display
// on chrome classes, which would override the UA's [hidden] rule.
function show(node, on) {
  node.style.display = on ? '' : 'none'
}

const ui = {}

// The shell's inline THEME_SCRIPT applies the same override before first paint.
const THEME_STORAGE = 'sf-theme'
const FAMILY_STORAGE = 'sf-theme-family'
const LOOK_STORAGE = 'sf-diagram-look'
const WRAP_STORAGE = 'sf-wrap-code'
const WIDTH_STORAGE = 'sf-width'
const COMPACT_STORAGE = 'sf-chrome-compact'
const THEME_FAMILIES = [
  ['', 'Default'],
  ['lantern', 'Lantern'],
  ['fig', 'Fig'],
]

function themeMode() {
  const stored = localStorage.getItem(THEME_STORAGE)
  return stored === 'light' || stored === 'dark' ? stored : 'auto'
}

// A ?theme= pin names a theme FAMILY and beats the picker; the mode cycle
// still applies within either.
const pinnedTheme = () => new URLSearchParams(location.search).get('theme')

function themeFamily() {
  return pinnedTheme() || localStorage.getItem(FAMILY_STORAGE) || ''
}

function setThemeFamily(fam) {
  if (fam) localStorage.setItem(FAMILY_STORAGE, fam)
  else localStorage.removeItem(FAMILY_STORAGE)
  syncThemeToggle()
  if (wbReady) postToWhiteboard({ type: WB.themeChanged, theme: wbTheme() })
}

function syncThemeToggle() {
  const fam = themeFamily()
  const mode = themeMode()
  const effective =
    mode === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode
  document.documentElement.dataset.theme = fam ? `${fam}-${effective}` : effective
  ui.themeToggle.textContent = `[T]heme: ${mode}`
  for (const btn of ui.themePick?.querySelectorAll('[data-family]') || []) {
    btn.classList.toggle('sf-on', btn.dataset.family === fam)
  }
}

function applyWidth(px) {
  document.documentElement.style.setProperty('--content-max', `${px}px`)
  localStorage.setItem(WIDTH_STORAGE, px)
}

function nudgeWidth(dir) {
  const cur = parseInt(ui.widthSlider.value) || 1040
  const next = Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, cur + dir * WIDTH_KEY_STEP))
  ui.widthSlider.value = next
  applyWidth(next)
}

// Collapsing hides the settings cluster (theme, width), the diff legend and the
// round note — everything a reader can re-open, nothing they act on.
function applyCompact(on) {
  state.compact = on
  CHROME.classList.toggle('sf-compact', on)
  ui.compactToggle.classList.toggle('sf-on', !on)
  ui.compactToggle.setAttribute('aria-expanded', String(!on))
  ui.compactToggle.title = on
    ? 'Expand the bar: theme, page width, diff legend, round note'
    : 'Collapse the bar to one row'
  ui.compactToggle.setAttribute('aria-label', ui.compactToggle.title)
}

function cycleTheme() {
  const next = { auto: 'light', light: 'dark', dark: 'auto' }[themeMode()]
  if (next === 'auto') localStorage.removeItem(THEME_STORAGE)
  else localStorage.setItem(THEME_STORAGE, next)
  syncThemeToggle()
  if (wbReady) postToWhiteboard({ type: WB.themeChanged, theme: wbTheme() })
}

function buildChrome() {
  CHROME.replaceChildren()

  const topbar = el('div', 'sf-topbar')
  const brand = el('a', 'sf-brand', 'easel')
  brand.href = '/'
  brand.title = 'All sessions'
  ui.themePick = el('div', 'sf-theme-pick')
  for (const [fam, label] of THEME_FAMILIES) {
    const btn = el('button', 'sf-theme-pick-btn', label)
    btn.type = 'button'
    btn.dataset.family = fam
    btn.title = fam ? `${label} theme` : 'The stock theme'
    btn.onclick = () => setThemeFamily(fam)
    ui.themePick.appendChild(btn)
  }
  ui.tunerToggle = el('button', 'sf-tuner-toggle', '⚙')
  ui.tunerToggle.type = 'button'
  ui.tunerToggle.title = 'Tune the theme: colors, fonts, size'
  ui.tunerToggle.onclick = () => toggleTuner()
  ui.themePick.appendChild(ui.tunerToggle)
  ui.title = el('div', 'sf-title')
  ui.wipMarker = el('div', 'sf-wip-marker', 'unpublished changes')
  ui.wipMarker.title = 'unpublished changes' // collapsed, it is a dot with no room for the words
  show(ui.wipMarker, false)
  ui.agent = el('div', 'sf-agent')
  ui.agentLabel = el('span', 'sf-agent-label', '')
  ui.cancelWait = el('button', 'sf-cancel-wait', 'Cancel')
  ui.cancelWait.type = 'button'
  ui.cancelWait.title = 'Stop the agent waiting on this board'
  show(ui.cancelWait, false)
  ui.cancelWait.onclick = () => api.send('POST', `/api/b/${KEY}/cancel-waiting`).catch(() => {})
  ui.agent.append(ui.agentLabel, ui.cancelWait)
  ui.status = el('div', 'sf-status')
  ui.statusDot = el('span', 'sf-status-dot')
  ui.statusLabel = el('span', 'sf-status-label', 'connecting')
  ui.status.append(ui.statusDot, ui.statusLabel)
  ui.themeToggle = el('button', 'sf-theme-toggle')
  ui.themeToggle.type = 'button'
  ui.themeToggle.title = `Cycle theme: auto → light → dark (press ${THEME_HOTKEY})`
  ui.themeToggle.onclick = cycleTheme
  syncThemeToggle()
  ui.widthSlider = el('input', 'sf-width-slider')
  ui.widthSlider.type = 'range'
  ui.widthSlider.min = String(WIDTH_MIN)
  ui.widthSlider.max = String(WIDTH_MAX)
  ui.widthSlider.step = '20'
  ui.widthSlider.title = 'Page width — E narrows, R widens; double-click to reset to the theme default'
  ui.widthSlider.value = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--content-max')) || 1040
  ui.widthSlider.oninput = () => applyWidth(ui.widthSlider.value)
  ui.widthSlider.ondblclick = () => {
    document.documentElement.style.removeProperty('--content-max')
    localStorage.removeItem(WIDTH_STORAGE)
    ui.widthSlider.value = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--content-max')) || 1040
  }
  ui.width = el('span', 'sf-width')
  ui.width.append(el('span', 'sf-width-keys', '[E]'), ui.widthSlider, el('span', 'sf-width-keys', '[R]'))
  ui.annotateToggle = el('button', 'sf-annotate-toggle', '[A]nnotate')
  ui.annotateToggle.type = 'button'
  ui.annotateToggle.title = `Annotate mode (press ${ANNOTATE_HOTKEY})`
  ui.annotateToggle.onclick = () => setAnnotating(!state.annotating)
  ui.nextPick = el('button', 'sf-next-pick')
  ui.nextPick.type = 'button'
  ui.nextPick.title = `Jump to the next unanswered pick on this board (press ${NEXT_PICK_HOTKEY}; ${PREV_PICK_HOTKEY} goes back)`
  ui.nextPick.onclick = () => stepPick(1)
  show(ui.nextPick, false)
  // Panel launchers live in the always-visible topbar: the panels themselves are
  // display:none until sf-open, so nothing inside them can be the opener.
  ui.queueToggle = el('button', 'sf-queue-toggle sf-empty', '[F]eedback')
  ui.queueToggle.type = 'button'
  ui.queueToggle.title = `Feedback panel (${QUEUE_HOTKEY_LABEL})`
  ui.queueToggleCount = el('span', 'sf-queue-count', '0')
  ui.queueToggle.appendChild(ui.queueToggleCount)
  ui.queueToggle.onclick = () => toggleQueue()

  ui.sendNow = el('button', 'sf-send-now', 'Send')
  ui.sendNow.type = 'button'
  ui.sendNow.title = `Send queued feedback to the agent (${SEND_HOTKEY_LABEL})`
  ui.sendNow.onclick = sendDrafts
  show(ui.sendNow, false)
  ui.chatToggle = el('button', 'sf-chat-toggle', '[C]hat')
  ui.chatToggle.type = 'button'
  ui.chatToggle.title = `Conversation panel (${CHAT_HOTKEY_LABEL})`
  ui.chatToggle.onclick = () => toggleChat()
  ui.endSession = el('button', 'sf-end-session', 'End')
  ui.endSession.type = 'button'
  ui.endSession.title = 'End this board: the agent stops waiting and nothing more can be sent'
  ui.endSession.onclick = endSession
  ui.compactToggle = el('button', 'sf-chrome-toggle') // the chevron is drawn in CSS
  ui.compactToggle.type = 'button'
  ui.compactToggle.onclick = () => {
    applyCompact(!state.compact)
    localStorage.setItem(COMPACT_STORAGE, state.compact ? '1' : '0')
  }

  topbar.append(brand, ui.themePick, ui.title, ui.wipMarker, ui.agent, ui.status, ui.themeToggle, ui.width, ui.nextPick, ui.annotateToggle, ui.sendNow, ui.queueToggle, ui.chatToggle, ui.endSession, ui.compactToggle)

  // A narrow viewport opens collapsed; once the button is pressed that choice
  // is the browser's, at every width.
  const storedCompact = localStorage.getItem(COMPACT_STORAGE)
  applyCompact(storedCompact ? storedCompact === '1' : matchMedia(COMPACT_QUERY).matches)

  ui.rounds = el('div', 'sf-rounds')
  show(ui.rounds, false)

  ui.queue = el('aside', 'sf-queue')
  ui.queueHeader = el('div', 'sf-queue-header', 'Feedback')
  ui.queueCount = el('span', 'sf-queue-count', '0')
  ui.queueHeader.appendChild(ui.queueCount)
  ui.queueHeader.onclick = () => toggleQueue()
  ui.queueList = el('div', 'sf-queue-list')
  ui.queueSend = el('button', 'sf-queue-send', 'Send')
  ui.queueSend.type = 'button'
  ui.queueSend.title = `Send queued feedback to the agent (${SEND_HOTKEY_LABEL})`
  ui.queueSend.onclick = sendDrafts
  ui.queue.append(ui.queueHeader, ui.queueList, ui.queueSend)

  ui.chat = el('aside', 'sf-chat')
  const chatHeader = el('div', 'sf-chat-header', 'Conversation')
  chatHeader.onclick = () => toggleChat()
  ui.chatLog = el('div', 'sf-chat-log')
  ui.chatWorking = el('div', 'sf-chat-working')
  ui.chatWorking.append(el('span', 'sf-spinner'), el('span', null, 'Working…'))
  ui.chatCancel = el('button', 'sf-chat-cancel', 'Cancel')
  ui.chatCancel.type = 'button'
  ui.chatCancel.onclick = () => api.send('POST', `/api/b/${KEY}/cancel-waiting`).catch(() => {})
  ui.chatWorking.appendChild(ui.chatCancel)
  show(ui.chatWorking, false)
  ui.chatForm = el('form', 'sf-chat-form')
  ui.chatInput = el('textarea', 'sf-chat-input')
  ui.chatInput.placeholder = 'Message the agent…'
  ui.chatInput.rows = 2
  ui.chatSubmit = el('button', 'sf-chat-submit', 'Send')
  ui.chatSubmit.type = 'submit'
  ui.chatForm.append(ui.chatInput, ui.chatSubmit)
  ui.chatForm.onsubmit = async (e) => {
    e.preventDefault()
    const text = ui.chatInput.value.trim()
    if (!text) return
    ui.chatInput.value = ''
    try {
      // Through the mutation chain (no overtaking an in-flight click); withDrafts is
      // unconditional so a just-queued draft rides along — the server no-ops when empty.
      const res = await enqueueMutation(() => api.send('POST', `/api/b/${KEY}/chat`, { clientId, text, withDrafts: true }))
      if (res.submitted?.length) {
        toast(`Sent chat + ${res.submitted.length} feedback item${res.submitted.length === 1 ? '' : 's'}`)
        sync()
      }
    } catch (err) {
      toast(`Send failed: ${err.message}`)
    }
    show(ui.chatWorking, true)
  }
  submitOnEnter(ui.chatInput, () => ui.chatForm.requestSubmit())
  ui.chat.append(chatHeader, ui.chatLog, ui.chatWorking, ui.chatForm)

  ui.audit = el('div', 'sf-audit')
  ui.auditBadge = el('button', 'sf-audit-badge')
  ui.auditBadge.type = 'button'
  ui.auditBadge.onclick = () => ui.audit.classList.toggle('sf-open')
  ui.auditList = el('div', 'sf-audit-list')
  ui.audit.append(ui.auditBadge, ui.auditList)
  show(ui.audit, false)

  // Not a modal: an ended board stays readable, so this reports the state and
  // the disabled controls enforce it.
  ui.endedBanner = el('div', 'sf-ended-banner', 'This board has ended. Nothing more can be sent to the agent.')
  show(ui.endedBanner, false)

  ui.gateBanner = el('div', 'sf-gate-banner')
  show(ui.gateBanner, false)

  ui.toasts = el('div', 'sf-toasts')

  CHROME.append(topbar, ui.rounds, ui.queue, ui.chat, ui.audit, ui.endedBanner, ui.gateBanner, ui.toasts)

  // The gate can reveal itself before the first render — its safety timeout and
  // its button are inline, so the chrome learns about it from the event.
  window.addEventListener('sf-gate-revealed', (e) => reportForcedReveal(e.detail?.reason))
  if (document.body.dataset.gateForced) reportForcedReveal(document.body.dataset.gateForced)
}

function toast(text) {
  const t = el('div', 'sf-toast', text)
  ui.toasts.appendChild(t)
  setTimeout(() => t.remove(), 4000)
}

// ---------------------------------------------------------------- rendering

let syncSeq = 0

async function sync(round = state.viewingRound) {
  const seq = ++syncSeq
  const qs = new URLSearchParams({ clientId })
  if (round != null) qs.set('round', String(round))
  let data
  try {
    data = await api.get(`/api/b/${KEY}/state?${qs}`)
  } catch (err) {
    toast(`Sync failed: ${err.message}`)
    return
  }
  if (seq !== syncSeq) return // a newer sync superseded this response
  state.data = data
  if (data.seq != null) eventSeq = data.seq
  render()
}

/* Each sync replaces the whole body, resetting every <details> to its authored
   state and moving the page under a reader scrolled past it. */
const readerToggled = new Map() // sid -> the open state the reader chose
const asRendered = new Map()    // sid -> the state this render left it in

/* Only what the reader touched; a later round is free to change the rest. Inserting
   a <details open> fires toggle too — an event matching this render is that echo. */
CONTENT.addEventListener(
  'toggle',
  (e) => {
    if (!(e.target instanceof HTMLDetailsElement)) return
    const sid = e.target.dataset.sid
    if (!sid || asRendered.get(sid) === e.target.open) return
    readerToggled.set(sid, e.target.open)
  },
  true
)

// toggle does not bubble, hence the capture listener above.
function restoreDetails() {
  asRendered.clear()
  for (const d of CONTENT.querySelectorAll('details[data-sid]')) {
    const was = readerToggled.get(d.dataset.sid)
    if (was !== undefined) d.open = was
    asRendered.set(d.dataset.sid, d.open)
  }
}

// Headed sections/cards get a heading toggle plus a foot "collapse section"
// control; foot-collapse scrolls the heading back into view (no jump).
function attachCollapse() {
  const make = (host, head, withFoot) => {
    if (head.querySelector('.sf-sec-toggle')) return
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'sf-sec-toggle'
    btn.title = 'collapse / expand'
    btn.setAttribute('aria-expanded', 'true')
    head.appendChild(btn)
    let foot = null
    if (withFoot) {
      foot = document.createElement('button')
      foot.type = 'button'
      foot.className = 'sf-sec-foot'
      foot.textContent = 'collapse section'
      host.appendChild(foot)
    }
    const set = (collapsed, scrollBack) => {
      host.classList.toggle('sf-collapsed', collapsed)
      btn.setAttribute('aria-expanded', String(!collapsed))
      if (collapsed) {
        const hidden = [...host.children].filter((n) => n !== head && n !== foot && !n.classList.contains('sf-sec-toggle')).length
        host.dataset.sfHidden = `${hidden} ${hidden === 1 ? 'block' : 'blocks'} hidden — click to expand`
      }
      if (collapsed && scrollBack) head.scrollIntoView({ block: 'start' })
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      set(!host.classList.contains('sf-collapsed'), false)
    })
    foot?.addEventListener('click', (e) => {
      e.stopPropagation()
      set(true, true)
    })
    // The whole collapsed drawer expands on click; expanded sections ignore this.
    host.addEventListener('click', (e) => {
      if (!host.classList.contains('sf-collapsed')) return
      if (e.target.closest('.sf-sec-toggle')) return
      e.stopPropagation()
      set(false, false)
    })
  }
  for (const s of CONTENT.querySelectorAll('.sd-section')) {
    const h = s.querySelector(':scope > h1, :scope > h2, :scope > h3')
    if (h) make(s, h, true)
  }
  for (const c of CONTENT.querySelectorAll('.sd-card')) {
    const t = c.querySelector(':scope > .sd-card-title')
    if (t) make(c, t, false)
  }
}

// Sibling runs of [data-tab] panels become one tab set. The bar is chrome outside
// every sid, so a click on it switches tabs and never opens an annotation.
const tabChoice = new Map() // set index -> label the reader picked; survives rebuilds and round flips
let tabSets = []
const tabStripObserver = new ResizeObserver((entries) => entries.forEach((e) => markTabOverflow(e.target)))

// A hand-edited or truncated link must fall back to the first tab, not abort the render.
const hashValue = (name) => {
  const m = location.hash.match(new RegExp(`^#${name}=(.+)$`))
  try {
    return m ? decodeURIComponent(m[1]) : null
  } catch {
    return null
  }
}
const hashTab = () => hashValue('tab')

window.addEventListener('hashchange', () => {
  const set = tabSets[0]
  const k = set ? set.panels.findIndex((p) => p.dataset.tab === hashTab()) : -1
  if (k !== -1) selectTab(set, k)
  linkedPick = hashValue('pick')
  openLinkedPick()
})

function attachTabs() {
  tabSets = []
  tabStripObserver.disconnect()
  for (const first of CONTENT.querySelectorAll('[data-tab]')) {
    if (first.previousElementSibling?.matches('[data-tab]')) continue
    const panels = [first]
    for (let n = first.nextElementSibling; n?.matches('[data-tab]'); n = n.nextElementSibling) panels.push(n)
    buildTabSet(panels)
  }
}

function buildTabSet(panels) {
  // The strip scrolls and fades at its edges; the bar around it stays opaque so text never shows through.
  const set = { index: tabSets.length, bar: el('div', 'sf-tabs'), strip: el('div', 'sf-tabs-strip'), tabs: [], panels }
  set.strip.setAttribute('role', 'tablist')
  set.bar.appendChild(set.strip)
  panels.forEach((panel, i) => {
    const tab = el('button', 'sf-tab')
    tab.type = 'button'
    tab.id = `sf-tab-${set.index}-${i}`
    tab.setAttribute('role', 'tab')
    tab.append(el('span', 'sf-tab-label', panel.dataset.tab))
    tab.onclick = () => selectTab(set, i)
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', tab.id)
    set.strip.appendChild(tab)
    set.tabs.push(tab)
    // Reading straight through should not mean scrolling back up to the bar.
    const pager = el('div', 'sf-tab-pager')
    for (const [cls, kicker, to, arrow, key] of [
      ['sf-tab-prev', 'Previous tab', i - 1, '←', TAB_BACK_HOTKEY],
      ['sf-tab-next', 'Next tab', i + 1, '→', TAB_FORWARD_HOTKEY],
    ]) {
      if (!panels[to]) continue
      const btn = el('button', cls)
      btn.type = 'button'
      const text = el('span', 'sf-tab-pager-text')
      text.append(el('span', 'sf-tab-pager-kicker', kicker), el('span', 'sf-tab-pager-label', panels[to].dataset.tab))
      const parts = [el('kbd', 'sf-tab-pager-key', key.toUpperCase()), el('span', 'sf-tab-pager-arrow', arrow), text]
      btn.append(...(to < i ? parts : parts.reverse()))
      btn.title = `${kicker}: ${panels[to].dataset.tab} (${key.toUpperCase()})`
      btn.onclick = () => selectTab(set, to, { focus: true })
      pager.appendChild(btn)
    }
    panel.appendChild(pager)
  })
  set.bar.addEventListener('keydown', (e) => {
    const at = set.tabs.indexOf(document.activeElement)
    if (at === -1) return
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: set.tabs.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    selectTab(set, (to + set.tabs.length) % set.tabs.length, { focus: true })
  })
  set.strip.addEventListener('scroll', () => markTabOverflow(set.strip), { passive: true })
  set.bar.appendChild(el('span', 'sf-tab-keys', `[${TAB_BACK_HOTKEY.toUpperCase()}]·[${TAB_FORWARD_HOTKEY.toUpperCase()}]`))
  panels[0].before(set.bar)
  tabSets.push(set)
  const wanted = tabChoice.get(set.index) ?? (set.index === 0 ? hashTab() : null)
  selectTab(set, Math.max(0, panels.findIndex((p) => p.dataset.tab === wanted)), { scroll: false })
  tabStripObserver.observe(set.strip)
}

// A strip that scrolls sideways hides its scrollbar, so a fade marks the edge with more tabs.
function markTabOverflow(strip) {
  const more = []
  if (strip.scrollLeft > 1) more.push('start')
  if (strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1) more.push('end')
  strip.dataset.sfMore = more.join(' ')
}

// The bar never moves on screen: stuck, the new tab opens at its top under it; not
// yet stuck, the page stays put. Panel min-height keeps a short tab from clamping the scroll.
function selectTab(set, i, { scroll = true, focus } = {}) {
  const was = set.tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true')
  if (was === i) return
  set.tabs.forEach((t, k) => {
    t.setAttribute('aria-selected', String(k === i))
    t.tabIndex = k === i ? 0 : -1
  })
  set.panels.forEach((p, k) => { p.hidden = k !== i })
  const label = set.panels[i].dataset.tab
  tabChoice.set(set.index, label)
  if (set.index === 0) history.replaceState(null, '', `${location.pathname}${location.search}#tab=${encodeURIComponent(label)}`)
  const tab = set.tabs[i]
  set.strip.scrollLeft = tab.offsetLeft - set.strip.clientWidth / 2 + tab.offsetWidth / 2
  if (focus) tab.focus({ preventScroll: true })
  if (!scroll) return
  const bar = getComputedStyle(set.bar)
  const panelTop = set.panels[i].getBoundingClientRect().top + window.scrollY
    - set.bar.offsetHeight - (parseFloat(bar.marginBottom) || 0) - (parseFloat(bar.top) || 0)
  if (window.scrollY > panelTop) window.scrollTo({ top: panelTop })
}

// Z/X step the tab set nearest the viewport: the one on screen, else the closest off it.
function stepTab(delta) {
  const gap = (set) => {
    const top = set.bar.getBoundingClientRect().top
    const bottom = set.panels.find((p) => !p.hidden).getBoundingClientRect().bottom
    return Math.max(0, top - window.innerHeight, -bottom)
  }
  const set = [...tabSets].sort((a, b) => gap(a) - gap(b))[0]
  if (!set) return
  const at = set.tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true')
  if (set.panels[at + delta]) selectTab(set, at + delta)
}

// A node in a hidden panel has no box to scroll to, so its tab opens first.
function revealTabFor(node) {
  for (const set of tabSets) {
    const k = set.panels.findIndex((p) => p.contains(node))
    if (k !== -1 && set.panels[k].hidden) selectTab(set, k, { scroll: false })
  }
}

// What a hidden tab holds that the reader would otherwise miss: this round's changes and annotations.
function refreshTabBadges() {
  for (const set of tabSets) {
    set.tabs.forEach((tab, k) => {
      const panel = set.panels[k]
      tab.querySelector('.sf-tab-count')?.remove()
      const notes = panel.querySelectorAll('.sf-marker').length
      if (notes) tab.append(el('span', 'sf-tab-count', String(notes)))
      const diff = DIFF_KINDS.find((kind) => panel.querySelector(`.sf-diff-${kind}`))
      if (diff) tab.dataset.sfDiff = diff
      else delete tab.dataset.sfDiff
      tab.title = [panel.dataset.tab, diff && `${diff} this round`, notes && `${notes} annotated`].filter(Boolean).join(' · ')
    })
    // Badges widen tabs without resizing the strip, so its observer would not see them.
    markTabOverflow(set.strip)
  }
}

// Queue boards emit <time data-live-age datetime>; recompute so a long-open
// tab never shows a stale "waiting" age. Publish-time text is the fallback.
function refreshLiveAges() {
  for (const t of CONTENT.querySelectorAll('time[data-live-age]')) {
    const ms = Date.parse(t.getAttribute('datetime') || '')
    if (Number.isNaN(ms)) continue
    const m = Math.floor((Date.now() - ms) / 60000)
    const age = m < 1 ? 'just now' : m < 60 ? `${m}m` : m < 2880 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
    t.textContent = `waiting ${age}`
  }
}
setInterval(refreshLiveAges, 30_000)

function render() {
  const d = state.data
  if (!d) return
  ui.title.textContent = d.board.title || d.board.file || d.board.key

  const showWip = d.wip && state.viewingRound == null
  const html = showWip ? d.wip.html : d.currentRound.html
  // Rebuilding on a feedback-only sync would reload every island frame (a flicker
  // per queued note); the key needs round/WIP identity — island-only publishes keep host html identical.
  const contentKey = (showWip ? `wip|${d.wip.updatedAt}` : `r${state.viewingRound ?? d.currentRound.seq}`) + `|${html}`
  const rebuild = state.renderedContentKey !== contentKey
  if (rebuild) {
    CONTENT.innerHTML = html
    state.renderedContentKey = contentKey
    restoreDetails()
    refreshLiveAges()
    attachCollapse()
  }
  CONTENT.classList.toggle('sf-wip', Boolean(showWip))
  show(ui.wipMarker, Boolean(d.wip))

  renderRounds(d)
  if (rebuild && !showWip && state.diffView && d.diff) applyDiff(d.diff)
  // Feedback is tied to the round it was left on; other rounds' items stay out.
  // A draft not yet stamped with a round (null) belongs to the round on screen.
  const roundFeedback = d.feedback.filter((i) => i.round == null || i.round === d.currentRound.seq)
  if (!rebuild) clearAnnotations()
  // Assigns the marker ids the queue rows label themselves with, so it runs first.
  markAnnotated(roundFeedback)
  // Send delivers every unsent draft whatever its round, so the tray lists them all.
  renderQueue(d.feedback.filter((i) => i.state === 'draft' || roundFeedback.includes(i)))
  renderChat(d.chat)
  renderAudit(d.audit)
  resolveGate(d.audit)
  setAgentWaiting(d.agentWaiting)
  // A tab that arrives after the end never sees the `end` event, so status is
  // the only thing that tells it. The server refuses the writes either way.
  // Belt-and-braces, deliberately untested: no second render of an ended
  // board is reachable today, so setEnded()'s own call always suffices.
  if (d.board.status !== 'open') {
    setEnded()
    disableContentControls()
  }
  markRecordedWidgets(roundFeedback)
  markPriorVerdicts(d)
  if (rebuild) {
    attachWhiteboardButtons()
    attachWrapButtons()
    mountIslands(d, showWip)
    // After the wrap chips: a pre in a hidden panel measures like one in a closed <details>.
    attachTabs()
  }
  refreshTabBadges()
  refreshNextPick()
  openLinkedPick()
}

// A pick is a widget; open means no answer clicked, sent, or carried from an earlier round.
function openPicks() {
  if (ended || state.data?.board.template === 'queue') return []
  return [...CONTENT.querySelectorAll('[data-widget]:not(.sf-recorded, .sf-prior-answered)')]
}

function refreshNextPick() {
  const left = openPicks().length
  show(ui.nextPick, state.data.board.template !== 'queue')
  ui.nextPick.disabled = left === 0
  ui.nextPick.textContent = left ? `[N]ext pick · ${left} left` : 'No open picks here'
}

// Whether a pick sits below the reading line. One in a hidden tab has no box: left of
// the open tab it is behind once the tab bar is in view, right of it ahead until that tab is scrolled past.
function pickAhead(pick, line) {
  const set = tabSets.find((s) => s.panels.some((p) => p.hidden && p.contains(pick)))
  if (set) {
    const shown = set.panels.find((p) => !p.hidden)
    return shown.compareDocumentPosition(pick) & Node.DOCUMENT_POSITION_FOLLOWING
      ? shown.getBoundingClientRect().bottom >= line
      : set.bar.getBoundingClientRect().top >= window.innerHeight
  }
  // A pick folded away stands where the block that folds it does.
  let boxed = pick
  while (!boxed.getClientRects().length && boxed !== CONTENT) boxed = boxed.parentElement
  return boxed.getBoundingClientRect().top >= line
}

// While the pick the last jump landed on is still on screen, steps go from it;
// once the reader scrolls away, from the top of what they are reading.
let lastPick = null
function stepPick(delta) {
  const open = openPicks()
  if (!open.length) return
  const line = CHROME.getBoundingClientRect().bottom
  const box = lastPick?.getBoundingClientRect()
  const here = Boolean(box) && box.bottom > line && box.top < window.innerHeight
  const pool = here ? open.filter((w) => w !== lastPick) : open
  const ahead = here
    ? (w) => lastPick.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING
    : (w) => pickAhead(w, line)
  const target = delta > 0 ? pool.find(ahead) ?? pool[0] : pool.findLast((w) => !ahead(w)) ?? pool.at(-1)
  jumpToPick(target ?? lastPick)
}

function jumpToPick(pick) {
  for (let n = pick.parentElement; n !== CONTENT; n = n.parentElement) {
    if (n.tagName === 'DETAILS') n.open = true
    else if (n.classList.contains('sf-collapsed')) n.click()
  }
  lastPick = pick
  revealNode(pick, false)
}

// Read at load: opening the first tab rewrites the hash before the first render ends.
let linkedPick = hashValue('pick')
function openLinkedPick() {
  const pick = linkedPick && CONTENT.querySelector(`[data-widget-id="${CSS.escape(linkedPick)}"]`)
  linkedPick = null
  if (pick) jumpToPick(pick)
}

// The clock time for a press sent today, with the day and month in front for an older one.
function sentAt(iso) {
  const at = new Date(iso)
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (at.toDateString() === new Date().toDateString()) return time
  return `${at.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`
}

// A queue entry still listed waits on the reader, so an earlier press shows only while the entry
// has not changed since it: data-item-since is the round the entry's words date from.
function markStandingPresses(d, onScreen) {
  for (const w of CONTENT.querySelectorAll('[data-widget].sf-prior-answered')) {
    w.classList.remove('sf-prior-answered')
    if (!w.classList.contains('sf-recorded')) w.querySelectorAll('[data-option]').forEach((o) => o.removeAttribute('aria-pressed'))
  }
  for (const widget of CONTENT.querySelectorAll('[data-widget][data-item-since]:not(.sf-recorded)')) {
    const since = Number(widget.dataset.itemSince)
    const presses = d.feedback.filter((i) =>
      i.kind === 'widget' && i.widgetId === widget.dataset.widgetId && i.round != null && i.round >= since && i.round < onScreen)
    // A draft is the reader's latest press on the widget: Send leaves none behind.
    const press = presses.find((i) => i.state === 'draft') ?? presses.at(-1)
    if (!press) continue
    for (const opt of widget.querySelectorAll('[data-option]')) {
      if (opt.dataset.option === press.value) opt.setAttribute('aria-pressed', 'true')
    }
    if (press.state === 'draft') {
      widget.classList.add('sf-recorded')
      continue
    }
    widget.classList.add('sf-prior-answered')
    const tag = document.createElement('span')
    tag.className = 'sf-prior'
    tag.textContent = `sent ${sentAt(press.submittedAt)}`
    tag.title = 'your press, sent then; this entry has not changed since'
    widget.querySelector('.sd-widget-options')?.appendChild(tag)
  }
}

// A widget answered on an earlier round shows that verdict as a badge, so a
// cert-style eval never re-fights orientation against an unmarked page.
function markPriorVerdicts(d) {
  CONTENT.querySelectorAll('.sf-prior').forEach((n) => n.remove())
  const onScreen = state.viewingRound ?? d.currentRound.seq
  if (d.board.template === 'queue') return markStandingPresses(d, onScreen)
  const prior = new Map()
  for (const item of d.feedback) {
    // An unsent draft is not a verdict; it waits in the Send tray instead.
    if (item.kind !== 'widget' || item.state === 'draft' || item.round == null || item.round >= onScreen) continue
    const seen = prior.get(item.widgetId)
    if (!seen || item.round > seen.round || (item.round === seen.round && item.id > seen.id)) prior.set(item.widgetId, item)
  }
  for (const [widgetId, item] of prior) {
    const widget = CONTENT.querySelector(`[data-widget-id="${CSS.escape(widgetId)}"]`)
    if (!widget) continue
    const tag = document.createElement('span')
    tag.className = 'sf-prior'
    tag.textContent = `r${item.round}: ${item.value}`
    tag.title = `your verdict on round ${item.round}`
    widget.querySelector('.sd-widget-options')?.appendChild(tag)
    // The earlier choice also shows as the pressed button; the buttons stay
    // live, so a click on this round records a new answer.
    widget.classList.add('sf-prior-answered')
    for (const opt of widget.querySelectorAll('[data-option]')) {
      if (opt.dataset.option === item.value) opt.setAttribute('aria-pressed', 'true')
    }
  }
}

// Undoes markAnnotated for a marker-only refresh over live content: stale
// markers, pins, and anchor classes go; the html itself stays (frames included).
function clearAnnotations() {
  CONTENT.querySelectorAll('.sf-marker').forEach((m) => m.remove())
  for (const n of CONTENT.querySelectorAll('.sf-annotated, .sf-annotated-col')) {
    n.classList.remove('sf-annotated', 'sf-annotated-col')
    delete n.dataset.markerHue
  }
}

// Islands render in an opaque-origin sandboxed frame: author CSS runs there,
// never on this origin. The frame's nonced shim reports its height.
function mountIslands(d, showWip) {
  for (const node of CONTENT.querySelectorAll('.sd-island[data-island-index]')) {
    const index = Number(node.dataset.islandIndex)
    if (!Number.isInteger(index) || index < 0) continue
    const frame = document.createElement('iframe')
    frame.className = 'sd-island-frame'
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.dataset.islandIndex = String(index)
    const round = showWip ? 'wip' : String(state.viewingRound ?? d.currentRound.seq)
    frame.src = `/island-frame?key=${encodeURIComponent(KEY)}&index=${index}&round=${round}`
    const declared = Number(node.dataset.islandHeight)
    frame.style.height = `${Number.isFinite(declared) && declared > 0 ? Math.min(declared, 4000) : 320}px`
    if (node.dataset.islandTitle) frame.title = node.dataset.islandTitle
    // The frame boots with no idea whether annotate mode is on; tell it on load.
    frame.addEventListener('load', () => postIslandMode(frame))
    node.appendChild(frame)
  }
}

// Sandboxed frames have an opaque origin, so '*' is the only addressable target.
function postIslandMode(frame) {
  frame.contentWindow?.postMessage({ easelIslandMode: true, annotating: state.annotating }, '*')
}

window.addEventListener('message', (event) => {
  const m = event.data || {}
  if (m.easelIsland !== true) return
  const frame = CONTENT.querySelector(`.sd-island-frame[data-island-index="${Number(m.index)}"]`)
  if (!frame || event.source !== frame.contentWindow) return
  const h = Number(m.height)
  if (Number.isFinite(h) && h > 0) frame.style.height = `${Math.min(Math.max(h, 40), 4000)}px`
  if (m.click && state.annotating) islandPinClick(frame, m.click)
})

// A click inside an island frame arrives as frame-relative coordinates; anchor
// it to the island's sid as a fractional point and open the normal popover.
function islandPinClick(frame, click) {
  const host = frame.closest('[data-sid]')
  const round4 = (v) => Math.round(Math.min(1, Math.max(0, Number(v))) * 1e4) / 1e4
  const x = round4(click.x)
  const y = round4(click.y)
  if (!host || !Number.isFinite(x) || !Number.isFinite(y)) return
  const r = frame.getBoundingClientRect()
  const at = { clientX: r.left + Number(click.cx || 0), clientY: r.top + Number(click.cy || 0) }
  const quote = String(click.label || '').slice(0, 200) || undefined
  const drafts = state.draftsByKey.get(`${host.dataset.sid}@${x},${y}`)
  if (drafts?.length) openDraftManager(host, at, drafts, { x, y, quote })
  else openPopover(host, at, { x, y, quote })
}

// Re-applied on every render: innerHTML replacement wipes DOM-only state.
// Drafts are sorted last so the live draft's choice wins the option marking.
function markRecordedWidgets(items) {
  // Marker-only refreshes keep the DOM, so a removed widget draft must unmark.
  for (const w of CONTENT.querySelectorAll('[data-widget].sf-recorded')) {
    w.classList.remove('sf-recorded')
    for (const opt of w.querySelectorAll('[data-option]')) opt.removeAttribute('aria-pressed')
  }
  const widgetItems = items.filter((i) => i.kind === 'widget')
  widgetItems.sort((a, b) => (a.state === 'draft' ? 1 : 0) - (b.state === 'draft' ? 1 : 0))
  for (const item of widgetItems) {
    const widget = CONTENT.querySelector(`[data-widget-id="${CSS.escape(item.widgetId)}"]`)
    if (!widget) continue
    widget.classList.add('sf-recorded')
    for (const opt of widget.querySelectorAll('[data-option]')) {
      opt.setAttribute('aria-pressed', String(opt.dataset.option === item.value))
    }
  }
}

// Outside the strip while it scrolls (so the hint cannot scroll away), inside it
// once expanded (where the full-width strip would otherwise strand it on its own line).
function placeRoundKeys(strip) {
  if (state.roundsExpanded) strip.prepend(ui.roundKeys)
  else strip.before(ui.roundKeys)
}

function centreActivePill(strip, pill) {
  if (!pill) return
  strip.scrollLeft = pill.offsetLeft - strip.clientWidth / 2 + pill.offsetWidth / 2
}

// Offered only once the pills really overflow their line — on a short board the
// strip already fits, so a collapse control would name a problem nobody has.
function renderRoundsToggle(strip, activePill, count) {
  const btn = el('button', 'sf-rounds-expand')
  btn.type = 'button'
  const paint = () => {
    btn.textContent = state.roundsExpanded ? '[⌃] One line' : `[⌄] All ${count}`
    btn.title = state.roundsExpanded ? 'Collapse the revisions back to one line' : 'Show every revision at once'
  }
  paint()
  btn.onclick = () => {
    state.roundsExpanded = !state.roundsExpanded
    strip.classList.toggle('sf-expanded', state.roundsExpanded)
    placeRoundKeys(strip)
    paint()
    if (!state.roundsExpanded) centreActivePill(strip, activePill)
  }
  show(btn, false)
  ui.rounds.appendChild(btn)
  requestAnimationFrame(() => {
    show(btn, state.roundsExpanded || strip.scrollWidth > strip.clientWidth + 1)
    if (!state.roundsExpanded) centreActivePill(strip, activePill)
  })
}

function renderRounds(d) {
  ui.rounds.replaceChildren()
  const showPills = d.rounds.length >= 2
  const annotated = d.feedback.some((i) => i.anchor?.sid && i.kind !== 'widget')
  // The legend explains the annotation marker too, so it has to outlive the
  // pills: on round 1 a marked node had nothing telling the reader what it was.
  show(ui.rounds, showPills || annotated)
  if (!showPills && !annotated) return
  const latest = d.rounds.length ? d.rounds[d.rounds.length - 1].seq : null
  const active = state.viewingRound ?? latest
  // The strip scrolls rather than wraps, so sixty rounds cost one line, not four.
  const strip = el('div', 'sf-round-strip')
  strip.classList.toggle('sf-expanded', state.roundsExpanded)
  let activePill = null
  if (showPills) {
    const keys = el('span', 'sf-round-keys', '[Q]·[W]')
    keys.title = 'Q: previous revision · W: next revision'
    ui.roundKeys = keys
    ui.rounds.appendChild(strip)
    placeRoundKeys(strip)
  }
  for (const r of showPills ? d.rounds : []) {
    const pill = el('button', 'sf-round-pill', `r${r.seq}`)
    pill.type = 'button'
    pill.dataset.round = String(r.seq)
    if (r.note) pill.title = r.note
    if (r.seq === latest) pill.classList.add('sf-round-current')
    if (r.seq === active) {
      pill.classList.add('sf-round-active')
      activePill = pill
    }
    pill.onclick = () => {
      state.viewingRound = r.seq === latest ? null : r.seq
      sync(r.seq === latest ? null : r.seq)
    }
    strip.appendChild(pill)
  }
  if (showPills) renderRoundsToggle(strip, activePill, d.rounds.length)
  const legend = el('div', 'sf-diff-legend')
  if (showPills) {
    for (const k of ['added', 'removed', 'modified', 'moved']) legend.appendChild(el('span', `sf-legend-${k}`, k))
  }
  if (annotated) {
    const entry = el('span', 'sf-legend-annotated')
    entry.append(el('span', 'sf-item-marker', 'A1'), 'annotated — matches its feedback row')
    legend.appendChild(entry)
  }
  ui.rounds.appendChild(legend)
  // The note said what changed and only a hover revealed it, so nobody read it.
  const activeRound = d.rounds.find((r) => r.seq === active)
  if (showPills && activeRound?.note) {
    const note = el('div', 'sf-round-note')
    note.append(el('span', 'sf-round-note-seq', `r${activeRound.seq}`), activeRound.note)
    ui.rounds.appendChild(note)
  }
}

const DIFF_KINDS = ['added', 'modified', 'moved']

function applyDiff(diff) {
  for (const k of DIFF_KINDS) {
    for (const sid of diff[k] || []) {
      const node = CONTENT.querySelector(`[data-sid="${CSS.escape(sid)}"]`)
      if (node) node.classList.add(`sf-diff-${k}`)
    }
  }
}

function renderQueue(items) {
  ui.queueList.replaceChildren()
  const drafts = items.filter((i) => i.state === 'draft')
  ui.queueCount.textContent = String(drafts.length)
  ui.queueToggleCount.textContent = String(drafts.length)
  ui.queueToggle.classList.toggle('sf-empty', drafts.length === 0)
  ui.queueSend.textContent = drafts.length ? `Send ${drafts.length}` : 'Send'
  ui.queueSend.disabled = drafts.length === 0
  ui.sendNow.textContent = `Send ${drafts.length}`
  show(ui.sendNow, drafts.length > 0)
  state.draftCount = drafts.length
  ui.chatSubmit.textContent = drafts.length ? 'Send with feedback' : 'Send'
  for (const item of items) {
    if (item.kind === 'chat') continue
    const row = el('div', 'sf-queue-item')
    row.classList.add(item.state === 'draft' ? 'sf-item-draft' : 'sf-item-submitted')
    if (item.kind === 'widget') row.classList.add('sf-item-widget')
    const sid = item.anchor?.sid
    if (sid) {
      row.dataset.sid = sid
      row.dataset.markerKey = anchorKey(item.anchor)
      const mark = state.markerIds?.get(anchorKey(item.anchor))
      if (mark) {
        row.dataset.markerHue = String(mark.hue)
        row.appendChild(el('span', 'sf-item-marker', mark.id))
      }
      row.onmouseenter = () => highlightAnchor(sid, true)
      row.onmouseleave = () => highlightAnchor(sid, false)
      row.onclick = (e) => {
        if (e.target.closest('button')) return
        revealAnchor(sid)
      }
    }
    row.appendChild(el('div', 'sf-item-excerpt', item.anchor?.quote || item.excerpt || ''))
    if (item.kind === 'widget') {
      row.appendChild(el('div', 'sf-item-comment', `${item.widgetId}: ${item.value}`))
    } else if (item.comment) {
      row.appendChild(el('div', 'sf-item-comment', item.comment))
    }
    if (item.images?.length) {
      row.appendChild(el('div', 'sf-item-images', item.images.length === 1 ? '1 image' : `${item.images.length} images`))
    }
    row.appendChild(el('span', 'sf-item-round', `r${item.round}`))
    if (item.state === 'draft') {
      const remove = el('button', 'sf-item-remove', '×')
      remove.type = 'button'
      remove.title = 'Remove from queue'
      remove.onclick = () => removeFeedback(item.id)
      row.appendChild(remove)
    }
    ui.queueList.appendChild(row)
  }
}

const removing = new Set()

// A swallowed failure here is why removal was reported as impossible: the row
// stayed and nothing said why.
async function removeFeedback(id) {
  if (removing.has(id)) return
  removing.add(id)
  try {
    await api.send('DELETE', `/api/b/${KEY}/feedback/${id}`)
    toast('Removed')
  } catch (err) {
    toast(`Remove failed: ${err.message}`)
  } finally {
    removing.delete(id)
  }
  sync()
}

// Single writer for the panel's open state: the topbar button, the panel header
// and the hotkey all route here so the toggle's sf-on class cannot drift.
function togglePanel(panel, button, force) {
  const open = panel.classList.toggle('sf-open', force)
  button.classList.toggle('sf-on', open)
  return open
}

const toggleQueue = (force) => togglePanel(ui.queue, ui.queueToggle, force)
const toggleChat = (force) => togglePanel(ui.chat, ui.chatToggle, force)

// Enter submits, Shift+Enter is a newline. IME composition must pass through:
// picking a candidate fires Enter and would otherwise submit a half-typed word.
function submitOnEnter(field, submit) {
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    submit()
  })
}

function typingInFormField(target) {
  if (!target) return false
  return target.isContentEditable || ['TEXTAREA', 'INPUT', 'SELECT'].includes(target.tagName)
}

async function sendDrafts() {
  try {
    // Through the mutation chain: Send must not overtake an in-flight click.
    const res = await enqueueMutation(() => api.send('POST', `/api/b/${KEY}/send`, { clientId }))
    const n = res.submitted.length
    toast(n ? `Sent ${n} item${n === 1 ? '' : 's'}` : 'Nothing to send')
    sync()
  } catch (err) {
    toast(`Send failed: ${err.message}`)
  }
}

// A note still being typed in the pop-up is part of what the shortcut means to send.
async function sendFromShortcut() {
  await queueOpenPopover?.()
  sendDrafts()
}

// Session ids are UUID-length; the bubble shows a short form and the full id
// stays on the title attribute.
function callsign(agent) {
  return agent.length <= 8 ? agent : agent.slice(0, 8)
}

function renderChat(messages) {
  ui.chatLog.replaceChildren()
  for (const m of messages) {
    const bubble = el('div', `sf-chat-msg ${m.role === 'agent' ? 'sf-msg-agent' : 'sf-msg-user'}`)
    if (m.agent) {
      const tag = el('span', 'sf-msg-agent-id', callsign(m.agent))
      tag.title = m.agent
      bubble.appendChild(tag)
    }
    bubble.appendChild(el('span', 'sf-msg-text', m.text))
    ui.chatLog.appendChild(bubble)
  }
  ui.chatLog.scrollTop = ui.chatLog.scrollHeight
  const last = messages[messages.length - 1]
  if (last && last.role === 'agent') show(ui.chatWorking, false)
}

function renderAudit(audit) {
  const findings = audit?.findings || []
  const hasFindings = findings.length > 0
  show(ui.audit, hasFindings)
  if (!hasFindings) return
  ui.auditBadge.textContent = `layout ${findings.length}`
  ui.auditList.replaceChildren()
  for (const f of findings) {
    ui.auditList.appendChild(el('div', `sf-audit-finding sf-sev-${f.severity}`, `${f.type}: ${f.detail}`))
  }
}

/* Reveal once the content is actually painted. An error-severity finding holds
   the gate, but only until the inline safety timeout — never indefinitely. */
function resolveGate(audit) {
  if (!document.body.classList.contains('sf-gated')) return
  const held = (audit?.findings || []).some((f) => f.severity === 'error')
  if (held) {
    const card = document.querySelector('.sf-gate-card')
    if (card && !card.classList.contains('sf-gate-held')) {
      card.classList.add('sf-gate-held')
      card.querySelector('.sf-gate-title').textContent = 'Fixing a layout issue…'
      card.querySelector('.sf-gate-copy').textContent =
        'The layout audit reported an error. Your agent has been notified; this reveals on the next clean publish.'
    }
    return
  }
  window.__sfRevealGate?.()
}

function reportForcedReveal(reason) {
  if (!reason) return
  ui.gateBanner.textContent =
    reason === 'timeout'
      ? 'This board may have layout issues. It was revealed after the safety timeout so review is never blocked.'
      : 'This board may have layout issues. You chose to show it before the layout check finished.'
  show(ui.gateBanner, true)
}

function setAgentWaiting(waiting) {
  ui.agent.classList.toggle('sf-agent-waiting', waiting)
  ui.agentLabel.textContent = waiting ? 'agent waiting' : ''
  ui.agent.title = waiting ? 'agent waiting' : '' // narrow enough, the label drops to the spinner
  show(ui.cancelWait, waiting)
}

// A pin (island click point) is its own anchor: each unique point gets its own
// marker id, while plain annotations still share one marker per sid.
const isPin = (anchor) => Number.isFinite(anchor?.x) && Number.isFinite(anchor?.y)
const anchorKey = (anchor) => (isPin(anchor) ? `${anchor.sid}@${anchor.x},${anchor.y}` : anchor?.sid)

// Markers are real nodes, not ::before pseudo-elements: they carry a number that
// keys them to their panel row, and they have to be hoverable and clickable.
function markAnnotated(items) {
  state.draftsByKey = new Map()
  state.commentsByKey = new Map()
  state.markerIds = new Map()
  const order = []
  // Submitted first, drafts after: a draft queued before another tab's Send keeps a
  // lower id, and the chips the agent receives count submitted items only.
  const ordered = [...items.filter((i) => i.state !== 'draft'), ...items.filter((i) => i.state === 'draft')]
  for (const item of ordered) {
    const sid = item.anchor?.sid
    if (!sid || item.kind === 'widget') continue
    const key = anchorKey(item.anchor)
    if (!state.markerIds.has(key)) {
      state.markerIds.set(key, {
        id: markerId(order.length),
        hue: order.length % MARKER_HUES,
        sid,
        pin: isPin(item.anchor) ? { x: item.anchor.x, y: item.anchor.y, quote: item.anchor.quote } : null,
      })
      order.push(key)
    }
    if (item.comment) {
      if (!state.commentsByKey.has(key)) state.commentsByKey.set(key, [])
      state.commentsByKey.get(key).push(item.comment)
    }
    if (item.state !== 'draft') continue
    if (!state.draftsByKey.has(key)) state.draftsByKey.set(key, [])
    state.draftsByKey.get(key).push(item)
  }
  for (const key of order) {
    const mark = state.markerIds.get(key)
    const node = CONTENT.querySelector(`[data-sid="${CSS.escape(mark.sid)}"]`)
    if (!node) continue
    // A pin floats at its click point over the island; no gutter badge, no
    // whole-block outline — the island itself is not what was annotated.
    if (mark.pin) {
      const pinBtn = buildMarker(key, mark.id, mark.hue)
      pinBtn.classList.add('sf-pin')
      pinBtn.style.left = `${mark.pin.x * 100}%`
      pinBtn.style.top = `${mark.pin.y * 100}%`
      node.appendChild(pinBtn)
      continue
    }
    node.classList.add('sf-annotated')
    node.dataset.markerHue = String(mark.hue)
    for (const cell of columnCells(node)) {
      cell.classList.add('sf-annotated-col')
      cell.dataset.markerHue = String(mark.hue)
    }
    // A button is not valid content for a table row — the parser would hoist it
    // out of the table. Table anchors host it in their first cell instead.
    const host = TABLE_ROW_TAGS.has(node.tagName) ? node.querySelector('td, th') : node
    if (!host) continue
    const marker = buildMarker(key, mark.id, mark.hue)
    // Nested anchors can resolve to the same host (a table and its first row),
    // which would stack the badges on identical coordinates.
    marker.style.setProperty('--marker-stack', String(host.querySelectorAll(':scope > .sf-marker').length))
    host.prepend(marker)
  }
}

// A1..A9, B1..B9, … — two characters, so it stays legible inline and reads the
// same on the page marker and its queue row.
function markerId(i) {
  return String.fromCharCode(65 + Math.floor(i / 9) % 26) + ((i % 9) + 1)
}

// A column has no node of its own; its thead header cell stands for it.
// Logical columns, not cellIndex: colspans shift ordinal positions.
function columnCells(node) {
  if (node?.tagName !== 'TH' || !node.closest('thead')) return []
  const table = node.closest('table')
  if (!table) return []
  const start = [...node.parentElement.cells].slice(0, node.cellIndex).reduce((n, c) => n + c.colSpan, 0)
  const end = start + node.colSpan
  return [...table.tBodies].flatMap((b) => [...b.rows]).flatMap((r) => {
    const out = []
    let col = 0
    for (const cell of r.cells) {
      // Fully-contained cells only: a row-spanning widget cell is not one column's.
      if (col >= start && col + cell.colSpan <= end) out.push(cell)
      col += cell.colSpan
    }
    return out
  })
}

function highlightAnchor(sid, on) {
  const node = CONTENT.querySelector(`[data-sid="${CSS.escape(sid)}"]`)
  if (!node) return
  for (const n of [node, ...columnCells(node)]) n.classList.toggle('sf-linked', on)
}

function highlightQueueRows(key, on) {
  for (const row of ui.queueList.querySelectorAll(`[data-marker-key="${CSS.escape(key)}"]`)) {
    row.classList.toggle('sf-linked', on)
  }
}

function revealAnchor(sid) {
  const node = CONTENT.querySelector(`[data-sid="${CSS.escape(sid)}"]`)
  if (node) revealNode(node, true)
}

function revealNode(node, smooth) {
  revealTabFor(node)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  node.scrollIntoView({ behavior: smooth && !reduced ? 'smooth' : 'auto', block: 'center' })
  clearTimeout(flashTimer)
  CONTENT.querySelectorAll('.sf-flash').forEach((n) => n.classList.remove('sf-flash'))
  void node.offsetWidth // restart the animation if the same row is clicked twice
  const nodes = [node, ...columnCells(node)]
  for (const n of nodes) n.classList.add('sf-flash')
  flashTimer = setTimeout(() => nodes.forEach((n) => n.classList.remove('sf-flash')), 1200)
}
let flashTimer = null

function buildMarker(key, id, hue) {
  const marker = el('button', 'sf-marker', id)
  marker.type = 'button'
  marker.dataset.markerKey = key
  marker.dataset.markerHue = String(hue)
  const comments = state.commentsByKey?.get(key) || []
  marker.title = comments.length ? comments.join('\n\n') : 'Annotations on this element'
  marker.onclick = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const mark = state.markerIds.get(key)
    const node = mark && CONTENT.querySelector(`[data-sid="${CSS.escape(mark.sid)}"]`)
    if (!node) return
    const drafts = state.draftsByKey.get(key)
    // Submitted annotations have no drafts to manage, but the badge must still
    // do something — otherwise it reads as a broken button.
    if (drafts?.length) openDraftManager(node, e, drafts, mark.pin)
    else openPopover(node, e, mark.pin)
  }
  marker.onmouseenter = () => highlightQueueRows(key, true)
  marker.onmouseleave = () => highlightQueueRows(key, false)
  return marker
}

// ---------------------------------------------------------------- annotation layer

function setAnnotating(on) {
  state.annotating = on
  document.body.classList.toggle('sf-annotating', on)
  ui.annotateToggle.classList.toggle('sf-on', on)
  CONTENT.querySelectorAll('.sd-island-frame').forEach(postIslandMode)
  if (!on) closePopover()
}

let popover = null
let queueOpenPopover = null

function closePopover() {
  logCommentBox('close')
  if (popover) popover.remove()
  popover = null
  queueOpenPopover = null
  CONTENT.querySelectorAll('.sf-hover').forEach((n) => n.classList.remove('sf-hover'))
}

// Chrome-injected controls inside content act, never annotate.
const CHROME_CONTROLS = '.sf-wb-open, .sf-diagram-look, .sf-wrap-toggle, .sf-tabs, .sf-tab-pager'

CONTENT.addEventListener('mouseover', (e) => {
  if (!state.annotating || popover) return
  const target = e.target.closest(CHROME_CONTROLS) ? null : e.target.closest('[data-sid]')
  CONTENT.querySelectorAll('.sf-hover').forEach((n) => n.classList.remove('sf-hover'))
  // Hover previews only the anchor itself; the column echo appears on the
  // saved mark (sf-annotated-col), not while merely pointing at a header.
  if (target && !target.closest('[data-option]')) target.classList.add('sf-hover')
})

// Boards link to the daemon as 127.0.0.1. Opened through a tunnel such as Tailscale Serve,
// point those links at the address this page came from, in the DOM itself so every way of
// opening one (middle-click, long-press, copy, drag) sees the tunnel address.
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '0.0.0.0', '[::1]'])
function tunnelLinks() {
  for (const link of document.querySelectorAll('a[href]')) {
    // One unparsable author href must not stop the pass for every link after it.
    if (!URL.canParse(link.href, location.href)) continue
    const url = new URL(link.href, location.href)
    if (LOOPBACK.has(url.hostname) && url.port === document.body.dataset.daemonPort) {
      link.href = location.origin + url.pathname + url.search + url.hash
    }
  }
}
if (!LOOPBACK.has(location.hostname)) {
  tunnelLinks()
  new MutationObserver(tunnelLinks).observe(document.body, { childList: true, subtree: true })
}

CONTENT.addEventListener('click', (e) => {
  const option = e.target.closest('[data-option]')
  if (option && option.closest('[data-widget]')) {
    e.preventDefault()
    recordWidget(option.closest('[data-widget]'), option)
    return
  }
  if (!state.annotating) return
  // <summary> and links keep native behaviour. Annotate is on by default now, so
  // swallowing the click would strand every link and every collapse on the page.
  if (e.target.closest('summary') || e.target.closest('a[href]')) return
  if (e.target.closest(CHROME_CONTROLS)) return
  const target = e.target.closest('[data-sid]')
  // A widget's prompt is annotatable text; only the option buttons vote.
  if (!target || target.closest('[data-option]')) return
  e.preventDefault()
  const drafts = state.draftsByKey.get(target.dataset.sid)
  if (drafts?.length && window.getSelection()?.isCollapsed !== false) {
    openDraftManager(target, e, drafts)
    return
  }
  openPopover(target, e)
})

// The marker is a child node, so its digits would land in textContent and shift
// every prefix/suffix offset the server anchors on.
function anchorText(node) {
  const clone = node.cloneNode(true)
  return stripMarkers(clone)
}

function stripMarkers(fragment) {
  fragment.querySelectorAll('.sf-marker, .sf-tabs, .sf-tab-pager').forEach((m) => m.remove())
  return fragment.textContent || ''
}

function selectionAnchor(node) {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !node.contains(sel.anchorNode)) return {}
  // Badges live inside pre/table/diagram anchors, so a selection that starts at
  // the top of the block swallows their text unless it is stripped here too.
  const quote = stripMarkers(sel.getRangeAt(0).cloneContents())
  if (!quote.trim()) return {}
  const text = anchorText(node)
  const at = text.indexOf(quote)
  return {
    quote,
    prefix: at > 0 ? text.slice(Math.max(0, at - 20), at) : '',
    suffix: at >= 0 ? text.slice(at + quote.length, at + quote.length + 20) : '',
  }
}

// Clicking an element that already carries drafts lists them, each removable, above
// a focused comment box, so a further note or dictation goes straight in.
function openDraftManager(node, event, drafts, pin) {
  openPopover(node, event, pin)
  const rows = [el('div', 'sf-popover-label', drafts.length === 1 ? 'Queued note' : `${drafts.length} queued notes`)]
  for (const item of drafts) {
    const row = el('div', 'sf-draft-row')
    row.appendChild(el('div', 'sf-draft-comment', item.comment || (item.images?.length ? '(image)' : '(no comment)')))
    const remove = el('button', 'sf-draft-remove', 'Remove')
    remove.type = 'button'
    remove.onclick = () => {
      closePopover()
      removeFeedback(item.id)
    }
    row.appendChild(remove)
    rows.push(row)
  }
  popover.prepend(...rows)
  placePopover(popover, event)
}

function placePopover(node, event) {
  // .sf-popover is position:fixed, so clientX/clientY need no scroll offset. The
  // lower clamp keeps it on screen when it is taller than the viewport.
  const pad = 8
  node.style.left = `${Math.max(pad, Math.min(event.clientX, window.innerWidth - node.offsetWidth - pad))}px`
  node.style.top = `${Math.max(pad, Math.min(event.clientY + pad, window.innerHeight - node.offsetHeight - pad))}px`
}

const POPOVER_FOCUSABLE = 'textarea, input, select, a[href], [contenteditable]:not([contenteditable="false"])'
const POPOVER_SELECTABLE = '.sf-popover-excerpt, .sf-draft-comment'

// A click queues the button's text as the note itself, so an agent needs nothing installed to act on it.
const POPOVER_ASKS = [
  ['Explain this', 'Explain this: rewrite what is selected in plain words, in its place on the board. Define each name before you use it, say what a person sees or does, and give one example.'],
  ['Show the evidence', 'Show the evidence: directly under what is selected, put what it rests on: what was run or read, on what, and the lines of the raw result that show it. Where it was reasoned and not measured, or the board already shows all there is, say that there.'],
  ['Draw this', 'Draw this: show what is selected as a picture at that spot on the board: a flow diagram for steps between parts, a picture drawn to scale for a size or a position, a mock for a screen or a message.'],
]

// `noteButtons` in config.json replaces the list; a built-in label given no text keeps its text above.
let popoverAsks = POPOVER_ASKS
api.get('/api/config').then(({ noteButtons }) => {
  if (!Array.isArray(noteButtons)) return
  const builtIn = new Map(POPOVER_ASKS)
  popoverAsks = noteButtons
    .map((b) => [b?.label, b?.text ?? builtIn.get(b?.label)])
    .filter((ask) => ask.every((s) => typeof s === 'string' && s.trim()))
}).catch(() => {})

// `pin` ({x,y,quote}) skips text-selection anchoring: the anchor is a point
// inside an island frame, not a range in this document.
function openPopover(node, event, pin) {
  closePopover()
  const sid = node.dataset.sid
  const extra = pin ? { x: pin.x, y: pin.y, quote: pin.quote || undefined } : selectionAnchor(node)
  popover = el('div', 'sf-popover')
  const excerptText = extra.quote || anchorText(node).trim().slice(0, 200)
  popover.appendChild(el('div', 'sf-popover-label', pin ? 'Pin' : extra.quote ? 'Selection' : 'Element'))
  const excerpt = el('div', 'sf-popover-excerpt', excerptText)
  popover.appendChild(excerpt)
  const textarea = el('textarea', 'sf-popover-text')
  textarea.placeholder = 'Comment… (paste an image to attach it)'
  textarea.rows = 3
  const images = []
  const strip = el('div', 'sf-popover-images')
  const drawImages = () => {
    strip.replaceChildren()
    images.forEach((url, i) => {
      const thumb = el('div', 'sf-popover-image')
      const img = el('img')
      img.src = url
      const remove = el('button', 'sf-popover-image-remove', '×')
      remove.type = 'button'
      remove.title = 'Remove image'
      remove.onclick = () => {
        images.splice(i, 1)
        drawImages()
      }
      thumb.append(img, remove)
      strip.appendChild(thumb)
    })
  }
  const addImages = (files) => {
    for (const file of files || []) {
      if (!file.type.startsWith('image/')) continue
      const reader = new FileReader()
      reader.onload = () => {
        images.push(reader.result)
        drawImages()
      }
      reader.readAsDataURL(file)
    }
  }
  textarea.addEventListener('paste', (e) => textarea.readOnly || addImages(e.clipboardData?.files))
  const picker = el('input', 'sf-popover-file')
  picker.type = 'file'
  picker.accept = 'image/*'
  picker.multiple = true
  picker.onchange = () => {
    addImages(picker.files)
    picker.value = ''
  }
  const attachBtn = el('button', 'sf-popover-attach')
  attachBtn.type = 'button'
  attachBtn.title = 'Attach image'
  attachBtn.setAttribute('aria-label', 'Attach image')
  attachBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></svg>'
  attachBtn.onclick = () => picker.click()
  const actions = el('div', 'sf-popover-actions')
  // The pop-up hides on press and the POST runs behind it, through the mutation chain
  // so a Send pressed meanwhile carries this note. A failure brings the note back.
  const queue = (ask) => {
    const typed = textarea.value.trim()
    const comment = typeof ask === 'string' ? [ask, typed].filter(Boolean).join('\n\n') : typed
    if (!comment && !images.length) return
    logCommentBox('queue')
    const note = popover
    note.style.display = 'none'
    popover = null
    closePopover()
    return enqueueMutation(() =>
      api.send('POST', `/api/b/${KEY}/feedback`, {
        clientId,
        round: state.data.currentRound.seq,
        anchor: { sid, ...extra },
        comment,
        ...(images.length ? { images } : {}),
      })
    ).then(
      () => {
        note.remove()
        toast('Queued')
        sync()
      },
      (err) => {
        // Never close a newer pop-up the reader is typing in; the toast keeps the words.
        if (popover) {
          note.remove()
          return toast(`Queue failed: ${err.message} — "${comment}"`)
        }
        toast(`Queue failed: ${err.message}`)
        note.style.display = ''
        popover = note
        queueOpenPopover = queue
        textarea.focus()
      }
    )
  }
  submitOnEnter(textarea, queue)
  queueOpenPopover = queue
  const queueBtn = el('button', 'sf-popover-queue', 'Queue')
  queueBtn.type = 'button'
  queueBtn.onclick = queue
  const cancelBtn = el('button', 'sf-popover-cancel', 'Cancel')
  cancelBtn.type = 'button'
  cancelBtn.onclick = closePopover
  actions.append(attachBtn, picker, queueBtn, cancelBtn)
  const asks = el('div', 'sf-popover-asks')
  for (const [label, text] of popoverAsks) {
    const ask = el('button', 'sf-popover-ask', label)
    ask.type = 'button'
    ask.title = text
    ask.onclick = () => queue(text)
    asks.appendChild(ask)
  }
  popover.append(asks, textarea, strip, actions)
  // Dictation pastes into whatever holds focus; a click on the pop-up's body or
  // buttons must not blur the comment box. Buttons still get their click.
  popover.addEventListener('mousedown', (e) => {
    if (!e.target.closest(`${POPOVER_FOCUSABLE}, ${POPOVER_SELECTABLE}`)) e.preventDefault()
  })
  // The excerpt and queued notes stay selectable and scrollable, so they refocus on a plain click instead.
  // A click that clears a selection still sees it here; the browser collapses it just after.
  popover.addEventListener('click', (e) => {
    if (e.target.closest(POPOVER_SELECTABLE)) setTimeout(() => window.getSelection()?.isCollapsed !== false && textarea.focus())
  })
  CHROME.appendChild(popover)
  placePopover(popover, event)
  textarea.focus()
  logCommentBox('open')

  function excerptToLabel() {
    return el('div', 'sf-popover-label', extra.quote ? 'Selection' : 'Element')
  }
}

// An open comment box takes the focus back after a mouse click (right-click too) on a tab, the
// pager or blank page, so dictation still lands in it. Keyboard activation, text fields and selections keep theirs.
for (const type of ['click', 'auxclick']) {
  document.addEventListener(type, (e) => {
    const box = popover?.querySelector('.sf-popover-text')
    if (!box || !e.detail || typingInFormField(document.activeElement) || window.getSelection()?.isCollapsed === false) return
    box.focus({ preventScroll: true })
  })
}

// The box inserts a paste from the page's first read of the clipboard: an app that restores the
// clipboard once its text is read (Wispr Flow) leaves the browser's own later read empty.
document.addEventListener(
  'paste',
  (e) => {
    const box = popover?.querySelector('.sf-popover-text')
    if (e.target !== box || box.readOnly) return
    const text = e.clipboardData?.getData('text/plain')
    if (!text) return
    e.preventDefault()
    document.execCommand('insertText', false, text)
  },
  true
)

// While a text box here has the focus, the daemon holds auto-open: a new tab would take
// the dictation. The claim is renewed while held, so a crashed tab cannot hold it forever.
const composeTabId = crypto.randomUUID()
let composingSent = false
let composingRenew = null
let composingPost = Promise.resolve()
// Chained, so a quick off-then-on cannot reach the daemon in the wrong order.
function postComposing(on) {
  const body = JSON.stringify({ clientId: composeTabId, composing: on })
  composingPost = composingPost.then(() =>
    fetch('/api/composing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
  )
}
function reportComposing(field) {
  const now = Boolean(field) && document.hasFocus() && typingInFormField(field)
  if (now === composingSent) return
  composingSent = now
  clearInterval(composingRenew)
  postComposing(now)
  if (now) composingRenew = setInterval(() => postComposing(true), 20000)
}
document.addEventListener('focusin', (e) => reportComposing(e.target))
document.addEventListener('focusout', (e) => reportComposing(e.relatedTarget))
window.addEventListener('focus', () => reportComposing(document.activeElement))
for (const type of ['blur', 'pagehide']) window.addEventListener(type, () => reportComposing(null))

// A dictation that never lands leaves no trace in the page, so while a comment box is open what
// reaches it (focus, paste, input; lengths only, never the text) goes to the daemon's comment-box.log.
let commentBoxEvents = []
let commentBoxFlush = null
const describeNode = (node) =>
  node instanceof Element ? `${node.tagName.toLowerCase()}${node.classList[0] ? `.${node.classList[0]}` : ''}` : node ? String(node) : null
function logCommentBox(type, extra) {
  const box = popover?.querySelector('.sf-popover-text')
  if (!box) return
  commentBoxEvents.push({
    at: new Date().toISOString(),
    type,
    ...extra,
    length: box.value.length,
    caret: box.selectionStart,
    boxFocused: document.activeElement === box,
    pageFocused: document.hasFocus(),
    active: describeNode(document.activeElement),
  })
  commentBoxFlush ??= setTimeout(flushCommentBoxLog, 1000)
}
function flushCommentBoxLog() {
  clearTimeout(commentBoxFlush)
  commentBoxFlush = null
  if (!commentBoxEvents.length) return
  const body = JSON.stringify({ board: KEY, events: commentBoxEvents })
  commentBoxEvents = []
  fetch('/api/comment-box-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
}
for (const type of ['focusin', 'focusout']) {
  document.addEventListener(type, (e) => logCommentBox(type, { target: describeNode(e.target), related: describeNode(e.relatedTarget) }), true)
}
for (const type of ['focus', 'blur']) window.addEventListener(type, (e) => e.target === window && logCommentBox(`window-${type}`))
document.addEventListener('visibilitychange', () => logCommentBox('visibility', { state: document.visibilityState }))
for (const type of ['beforeinput', 'input']) {
  document.addEventListener(type, (e) => logCommentBox(type, { target: describeNode(e.target), inputType: e.inputType, dataLength: e.data?.length ?? null }), true)
}
for (const type of ['compositionstart', 'compositionend']) {
  document.addEventListener(type, (e) => logCommentBox(type, { target: describeNode(e.target), dataLength: e.data?.length ?? null }), true)
}
document.addEventListener(
  'paste',
  (e) => {
    const data = e.clipboardData
    logCommentBox('paste', { target: describeNode(e.target), types: [...(data?.types || [])], textLength: data?.getData('text/plain').length ?? null })
    // After every listener and the browser's own insert, so the length shows whether the text landed.
    setTimeout(() => logCommentBox('paste-after', { prevented: e.defaultPrevented }))
  },
  true
)
document.addEventListener('keydown', (e) => (e.metaKey || e.ctrlKey) && logCommentBox('keydown', { key: e.key, target: describeNode(e.target) }), true)
window.addEventListener('pagehide', flushCommentBoxLog)

document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape') return
    // Escape dismisses what is on top. Annotate mode is never on that list:
    // only its own button turns it off.
    if (popover) {
      e.preventDefault()
      e.stopPropagation()
      closePopover()
      return
    }
    // The whiteboard sits over everything, so it is what Escape dismisses first.
    // Through closeWhiteboard, never a shortcut: closing still has to flush.
    if (wbIndex !== null) {
      e.preventDefault()
      closeWhiteboard()
      return
    }
    if (ui.chat.classList.contains('sf-open')) toggleChat(false)
    else if (ui.queue.classList.contains('sf-open')) toggleQueue(false)
  },
  true
)

// Steps the viewed revision without looping: past either end is a no-op.
function stepRound(delta) {
  const rounds = state.data?.rounds ?? []
  if (rounds.length < 2) return
  const latest = rounds[rounds.length - 1].seq
  const active = state.viewingRound ?? latest
  const next = rounds[rounds.findIndex((r) => r.seq === active) + delta]
  if (!next) return
  state.viewingRound = next.seq === latest ? null : next.seq
  sync(next.seq === latest ? null : next.seq)
}

document.addEventListener('keydown', (e) => {
  // Works while typing too, and must beat the browser's own Save shortcut.
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === SEND_HOTKEY) {
    e.preventDefault()
    if (!ended && !e.repeat) sendFromShortcut()
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (typingInFormField(e.target)) return
  const key = e.key.toLowerCase()
  if (![QUEUE_HOTKEY, CHAT_HOTKEY, THEME_HOTKEY, ANNOTATE_HOTKEY, ROUND_BACK_HOTKEY, ROUND_FORWARD_HOTKEY, WIDTH_NARROW_HOTKEY, WIDTH_WIDEN_HOTKEY, TAB_BACK_HOTKEY, TAB_FORWARD_HOTKEY, NEXT_PICK_HOTKEY, PREV_PICK_HOTKEY].includes(key)) return
  // A board without tabs leaves Z and X to the browser.
  if ((key === TAB_BACK_HOTKEY || key === TAB_FORWARD_HOTKEY) && !tabSets.length) return
  e.preventDefault()
  if (key === QUEUE_HOTKEY) toggleQueue()
  else if (key === CHAT_HOTKEY) toggleChat()
  else if (key === THEME_HOTKEY) cycleTheme()
  else if (key === ANNOTATE_HOTKEY) setAnnotating(!state.annotating)
  else if (key === ROUND_BACK_HOTKEY) stepRound(-1)
  else if (key === ROUND_FORWARD_HOTKEY) stepRound(1)
  else if (key === TAB_BACK_HOTKEY) stepTab(-1)
  else if (key === TAB_FORWARD_HOTKEY) stepTab(1)
  else if (key === NEXT_PICK_HOTKEY) stepPick(1)
  else if (key === PREV_PICK_HOTKEY) stepPick(-1)
  else if (key === WIDTH_NARROW_HOTKEY) nudgeWidth(-1)
  else nudgeWidth(1)
})

// ---------------------------------------------------------------- widgets

// One promise chain for widget clicks and Send: parallel POSTs could land out
// of order (reclick keeping the older value) or strand a click behind Send.
let mutations = Promise.resolve()
function enqueueMutation(fn) {
  const next = mutations.then(fn, fn)
  mutations = next.then(() => {}, () => {})
  return next
}

async function recordWidget(widget, option) {
  const widgetId = widget.dataset.widgetId
  const value = option.dataset.option
  const sid = widget.closest('[data-sid]')?.dataset.sid || widget.dataset.sid || null
  widget.classList.add('sf-recorded')
  for (const opt of widget.querySelectorAll('[data-option]')) {
    opt.setAttribute('aria-pressed', String(opt === option))
  }
  let item
  try {
    item = await enqueueMutation(() =>
      api.send('POST', `/api/b/${KEY}/widget`, {
        clientId,
        round: state.data.currentRound.seq,
        widgetId,
        value,
        sid,
      })
    )
  } catch (err) {
    toast(`Failed to record: ${err.message}`)
    sync()
    return
  }
  toast(`Queued ${widgetId}: ${item.value} — Send delivers`)
  sync()
}

// ---------------------------------------------------------------- live events

let ended = false
let stopEvents = () => {}
// Last daemon-side broadcast counter this tab saw (rides every event and
// /state response); a hello with a different one means events were missed.
let eventSeq = null

let endArmTimer = null

function draftCount() {
  return (state.data?.feedback || []).filter((i) => i.state === 'draft').length
}

/* Two-stage rather than a native confirm: ending is irreversible from the
   browser, and the armed label states what the click will actually do. */
async function endSession() {
  const drafts = draftCount()
  if (!state.endArmed) {
    state.endArmed = true
    ui.endSession.classList.add('sf-armed')
    ui.endSession.textContent = drafts ? `Send ${drafts} and end?` : 'End session?'
    clearTimeout(endArmTimer)
    endArmTimer = setTimeout(disarmEnd, 5000)
    return
  }
  disarmEnd()
  try {
    // Unconditional, and behind the mutation chain: a draft created moments ago
    // may not be in state.data yet, and after the end it can never be sent.
    const sent = await enqueueMutation(() => api.send('POST', `/api/b/${KEY}/send`, { clientId }))
    await api.send('POST', `/api/b/${KEY}/end`, {})
    setEnded()
    const n = sent?.submitted?.length ?? 0
    toast(n ? `Sent ${n} item${n === 1 ? '' : 's'} and ended` : 'Board ended')
  } catch (err) {
    toast(`End failed: ${err.message}`)
  }
}

function disarmEnd() {
  clearTimeout(endArmTimer)
  state.endArmed = false
  ui.endSession.classList.remove('sf-armed')
  ui.endSession.textContent = 'End'
}

function setEnded() {
  if (ended) return
  ended = true
  setStatus('ended')
  stopEvents()
  setAnnotating(false)
  closePopover()
  disarmEnd()
  ui.endSession.disabled = true
  ui.annotateToggle.disabled = true
  ui.sendNow.disabled = true
  ui.queueSend.disabled = true
  ui.chatInput.disabled = true
  ui.chatForm.querySelector('.sf-chat-submit').disabled = true
  show(ui.chatWorking, false)
  show(ui.endedBanner, true)
  document.body.classList.add('sf-ended')
  disableContentControls()
  if (state.data) refreshNextPick()
  if (wbIndex !== null && wbReady) postToWhiteboard({ type: WB.boardEnded })
}

/* A disabled button fires no click, so this stops the widget path at the
   source rather than relying on the delegated listener to opt out. */
function disableContentControls() {
  for (const b of CONTENT.querySelectorAll('[data-widget] [data-option]')) b.disabled = true
}

function setStatus(state) {
  // The stream connects after the first render, so without this a fresh tab on
  // an ended board would report itself live a moment later.
  if (ended && state !== 'ended') return
  ui.statusDot.classList.toggle('sf-connected', state === 'live')
  ui.statusDot.classList.toggle('sf-reconnecting', state === 'reconnecting')
  ui.statusLabel.textContent = state
}

function handleEvent(event, data) {
  if (ended) return
  if (event !== 'hello' && data.seq != null) eventSeq = data.seq
  switch (event) {
    case 'hello': {
      const have = state.data?.currentRound?.seq
      const haveWip = state.data?.wip?.updatedAt || null
      const missed = data.seq != null && eventSeq != null && data.seq !== eventSeq
      eventSeq = data.seq ?? eventSeq
      if (data.agentWaiting != null) setAgentWaiting(data.agentWaiting)
      if (missed || have !== data.round || haveWip !== data.wipAt) sync()
      break
    }
    case 'round':
      state.viewingRound = null
      sync()
      toast('New round published')
      break
    case 'wip':
    case 'chat':
    case 'feedback':
      sync()
      break
    case 'agent':
      setAgentWaiting(data.waiting)
      break
    case 'end':
      setEnded()
      break
  }
}

// One worker-held stream for all tabs: per-tab streams exhaust the browser's
// 6-per-origin cap and starve the 7th tab. sf-tab-sse=1 forces the fallback.
const useWorker = typeof SharedWorker === 'function' && localStorage.getItem('sf-tab-sse') !== '1'

function startEvents() {
  if (useWorker) {
    const worker = new SharedWorker('/assets/events-worker.js')
    worker.port.onmessage = (e) => {
      const m = e.data
      if (m.type === 'status') setStatus(m.state)
      else if (m.type === 'event') handleEvent(m.event, m.data)
    }
    const attach = () => worker.port.postMessage({ type: 'attach', key: KEY })
    attach()
    window.addEventListener('pagehide', () => worker.port.postMessage({ type: 'detach' }))
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && !ended) {
        attach()
        sync()
      }
    })
    stopEvents = () => worker.port.postMessage({ type: 'detach' })
    return
  }

  // Fallback (no SharedWorker, e.g. Safari): per-tab stream, released while
  // the tab is hidden so backgrounded tabs stop holding connection slots.
  let sse = null
  let backoff = 1000
  let retryTimer = null
  const connect = () => {
    clearTimeout(retryTimer)
    if (ended || document.hidden) return
    if (sse && sse.readyState !== EventSource.CLOSED) return
    sse = new EventSource(`/b/${KEY}/events`)
    sse.onopen = () => {
      backoff = 1000
      setStatus('live')
    }
    sse.onerror = () => {
      sse.close()
      setStatus('reconnecting')
      retryTimer = setTimeout(connect, backoff)
      backoff = Math.min(backoff * 2, 15000)
    }
    for (const name of ['hello', 'round', 'wip', 'chat', 'feedback', 'agent', 'end']) {
      sse.addEventListener(name, (e) => handleEvent(name, e.data ? JSON.parse(e.data) : {}))
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      sse?.close()
      setStatus('paused')
    } else {
      connect() // the hello seq comparison syncs anything missed while hidden
    }
  })
  stopEvents = () => sse?.close()
  connect()
}

// ---------------------------------------------------------------- whiteboard

// Overlay only: our content renders into #sf-content rather than an artifact
// iframe, so lavish's inline placement has nowhere to live.
const saveChains = new Map()
// Owned by the side that serialises the writes: a base stamped before queuing
// would already be stale by the time its turn came round.
const wbVersions = new Map()
const teardowns = new Map()
const flushes = new Map()
let wbIndex = null
let wbChannelId = ''
let wbReady = false
let nextFlushId = 0

const wbTheme = () => (document.documentElement.dataset.theme?.endsWith('dark') ? 'dark' : 'light')

function buildWhiteboard() {
  ui.wbOverlay = el('div', 'sf-wb-overlay')
  ui.wbError = el('div', 'sf-wb-error')
  show(ui.wbError, false)
  ui.wbFrame = document.createElement('iframe')
  ui.wbFrame.className = 'sf-wb-frame'
  ui.wbFrame.title = 'Whiteboard'
  ui.wbFrame.setAttribute('sandbox', 'allow-scripts allow-popups')
  ui.wbOverlay.append(ui.wbError, ui.wbFrame)
  show(ui.wbOverlay, false)
  document.body.appendChild(ui.wbOverlay)
}

// innerHTML replacement on every render wipes these, so they are re-attached.
function attachWhiteboardButtons() {
  // A themed mermaid SVG has no editable scene, so no button there. Sketch and
  // dual diagrams open their scene; an error block invites drawing a replacement.
  for (const node of CONTENT.querySelectorAll('.sd-diagram-sketch[data-diagram-index], .sd-diagram-dual[data-diagram-index], .sd-diagram-error[data-diagram-index]')) {
    const index = Number(node.dataset.diagramIndex)
    if (!Number.isInteger(index)) continue
    const button = el('button', 'sf-wb-open', 'Whiteboard')
    button.type = 'button'
    button.title = 'Edit this diagram and send it to the agent'
    button.onclick = (e) => {
      e.preventDefault()
      openWhiteboard(index)
    }
    node.appendChild(button)
  }
  for (const node of CONTENT.querySelectorAll('.sd-diagram-dual')) {
    const button = el('button', 'sf-diagram-look')
    button.type = 'button'
    button.title = 'Switch how diagrams are drawn (applies to all of them)'
    button.onclick = toggleDiagramLook
    node.appendChild(button)
  }
  applyDiagramLook()
}

const diagramLook = () => (localStorage.getItem(LOOK_STORAGE) === 'sketch' ? 'sketch' : 'mermaid')

function applyDiagramLook() {
  const look = diagramLook()
  if (look === 'sketch') document.documentElement.dataset.diagramLook = 'sketch'
  else delete document.documentElement.dataset.diagramLook
  // The label names the look a click switches TO.
  for (const btn of CONTENT.querySelectorAll('.sf-diagram-look')) {
    btn.textContent = look === 'sketch' ? 'Plain look' : 'Sketch look'
  }
}

function toggleDiagramLook() {
  if (diagramLook() === 'sketch') localStorage.removeItem(LOOK_STORAGE)
  else localStorage.setItem(LOOK_STORAGE, 'sketch')
  applyDiagramLook()
}

/* Only a block that overflows gets the chip, so wrap is cleared before the
   widths are read and re-applied after — one pass, no paint between. */
function attachWrapButtons() {
  delete document.documentElement.dataset.wrapCode
  const wide = []
  for (const node of CONTENT.querySelectorAll('pre:not(.sd-diff)')) {
    // Inside a closed <details> both widths read 0; offer the chip rather than
    // conclude it fits.
    if (node.scrollWidth > node.clientWidth + 1 || node.offsetParent === null) wide.push(node)
  }
  for (const node of wide) {
    // The class reserves the corner the chip sits in, so it never covers code.
    node.classList.add('sf-wrappable')
    const button = el('button', 'sf-wrap-toggle')
    button.type = 'button'
    button.title = 'Wrap long lines (applies to every code block)'
    button.onclick = toggleWrapCode
    node.appendChild(button)
  }
  // A narrower column rewraps every line, so the marks are re-measured on resize.
  wrapObserver?.disconnect()
  wrapObserver = new ResizeObserver((entries) => entries.forEach((e) => markWrapPoints(e.target)))
  for (const node of wide) wrapObserver.observe(node)
  applyWrapCode()
}

let wrapObserver

const wrapCode = () => localStorage.getItem(WRAP_STORAGE) === 'on'

function applyWrapCode() {
  const on = wrapCode()
  if (on) document.documentElement.dataset.wrapCode = 'on'
  else delete document.documentElement.dataset.wrapCode
  // The label names the state a click switches TO.
  for (const btn of CONTENT.querySelectorAll('.sf-wrap-toggle')) {
    btn.textContent = on ? 'No wrap' : 'Wrap'
  }
  for (const pre of CONTENT.querySelectorAll('pre.sf-wrappable')) markWrapPoints(pre)
}

/* A soft wrap breaks no element, so there is nothing to style: each logical line
   is measured and a glyph parked at the right margin of every line box but its last. */
function markWrapPoints(pre) {
  for (const old of pre.querySelectorAll('.sf-wrap-mark')) old.remove()
  if (!wrapCode()) return

  // The chip and any annotation badge are children of the pre; their labels are
  // not code and measuring them invents a wrap on the last line.
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT, (n) =>
    n.parentElement.closest(`${CHROME_CONTROLS}, .sf-marker`)
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT)
  const nodes = []
  let text = ''
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push({ node: n, at: text.length })
    text += n.data
  }
  if (!nodes.length) return

  const top = pre.getBoundingClientRect().top
  const range = document.createRange()
  const tops = []
  let start = 0
  let k = 0
  for (const line of text.split('\n')) {
    const end = start + line.length
    if (line.length) {
      while (k + 1 < nodes.length && nodes[k + 1].at <= start) k++
      let j = k
      while (j + 1 < nodes.length && nodes[j + 1].at <= end) j++
      range.setStart(nodes[k].node, start - nodes[k].at)
      range.setEnd(nodes[j].node, end - nodes[j].at)
      const rects = range.getClientRects()
      for (let i = 0; i < rects.length - 1; i++) tops.push(rects[i].top - top)
    }
    start = end + 1
  }

  for (const y of tops) {
    const mark = el('span', 'sf-wrap-mark', '↵')
    mark.setAttribute('aria-hidden', 'true')
    mark.style.top = `${y}px`
    pre.appendChild(mark)
  }
}

function toggleWrapCode() {
  if (wrapCode()) localStorage.removeItem(WRAP_STORAGE)
  else localStorage.setItem(WRAP_STORAGE, 'on')
  applyWrapCode()
}

function postToWhiteboard(message) {
  if (ui.wbFrame?.contentWindow && wbChannelId) {
    ui.wbFrame.contentWindow.postMessage({ ...message, channelId: wbChannelId, diagramIndex: wbIndex }, '*')
  }
}

function showWhiteboardError(text) {
  ui.wbError.textContent = text
  show(ui.wbError, true)
}

function openWhiteboard(index) {
  if (wbIndex !== null) return
  wbIndex = index
  wbReady = false
  wbChannelId = ''
  show(ui.wbError, false)
  show(ui.wbOverlay, true)
  // A fresh document per open: no stale editor state can leak between opens.
  ui.wbFrame.src = `/whiteboard-frame?key=${encodeURIComponent(KEY)}&diagramIndex=${index}`
}

function finishWhiteboardClose() {
  show(ui.wbOverlay, false)
  show(ui.wbError, false)
  ui.wbFrame.src = 'about:blank'
  wbIndex = null
  wbReady = false
  wbChannelId = ''
}

function closeWhiteboard() {
  const index = wbIndex
  if (index === null) return
  if (!wbReady) return finishWhiteboardClose()
  beginTeardown(index, (flushed) => {
    if (flushed && wbIndex === index) finishWhiteboardClose()
    else if (!flushed) showWhiteboardError('Could not save your drawing — close again to retry.')
  })
}

// Serialised per diagram: concurrent PUTs would let an older scene land last.
function chainWhiteboardWrite(index, run) {
  const previous = saveChains.get(index) || Promise.resolve()
  // The base is read when the turn comes, not when the write was queued.
  const result = previous.catch(() => {}).then(() => run(wbVersions.get(index) ?? 0))
  const tail = result.catch(() => {})
  saveChains.set(index, tail)
  tail.finally(() => {
    if (saveChains.get(index) === tail) saveChains.delete(index)
  })
  return result
}

function handleWhiteboardSave(index, message) {
  chainWhiteboardWrite(index, (baseVersion) =>
    api
      .send('PUT', `/api/b/${KEY}/whiteboard/${index}`, {
        scene: message.scene,
        sourceHash: message.sourceHash,
        baseVersion,
      })
      .then((res) => {
        if (Number.isInteger(res.whiteboard?.version)) wbVersions.set(index, res.whiteboard.version)
        return res
      })
  ).then(
    () =>
      postToWhiteboard({
        type: WB.saveResult,
        flushId: message.flushId,
        ok: true,
      }),
    (err) =>
      postToWhiteboard({
        type: WB.saveResult,
        flushId: message.flushId,
        ok: false,
        error: err.message,
        conflict: err.body?.code === 'whiteboard_conflict',
      })
  )
}

// The frame saves on demand and answers; nothing closes until it has.
function beginTeardown(index, onComplete) {
  const pending = teardowns.get(index)
  if (pending) {
    if (onComplete) pending.promise.then(onComplete)
    return pending.promise
  }
  const flushId = `teardown-${++nextFlushId}`
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  teardowns.set(index, { flushId, promise, resolve, onComplete })
  postToWhiteboard({ type: WB.prepareTeardown, flushId })
  return promise
}

function settleTeardown(index, message, ok) {
  const teardown = teardowns.get(index)
  if (!teardown || teardown.flushId !== String(message.flushId || '')) return
  teardowns.delete(index)
  teardown.onComplete?.(ok)
  teardown.resolve(ok)
}

function beginFlush(index) {
  const pending = flushes.get(index)
  if (pending) return pending.promise
  const flushId = `flush-${++nextFlushId}`
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  flushes.set(index, { flushId, promise, resolve })
  postToWhiteboard({ type: WB.flush, flushId })
  return promise
}

function finishFlush(index, message) {
  const flush = flushes.get(index)
  if (!flush || flush.flushId !== String(message.flushId || '')) return
  flushes.delete(index)
  flush.resolve(Boolean(message.ok))
}

async function authenticateWhiteboard(index, token) {
  try {
    await api.send('POST', `/api/b/${KEY}/whiteboard-channel`, { token })
  } catch {
    return false
  }
  if (wbIndex !== index) return false
  wbChannelId = token
  const qs = state.viewingRound != null ? `?round=${state.viewingRound}` : ''
  let info
  try {
    info = await api.get(`/api/b/${KEY}/whiteboard/${index}${qs}`)
  } catch (err) {
    showWhiteboardError(`Could not open the whiteboard: ${err.message}`)
    return false
  }
  if (wbIndex !== index) return false
  wbVersions.set(index, info.whiteboard?.version ?? 0)
  postToWhiteboard({
    type: WB.init,
    source: info.source,
    sourceHash: info.sourceHash,
    saved: info.whiteboard?.scene ?? null,
    stale: info.stale,
    reason: info.reason,
    theme: wbTheme(),
    ended,
  })
  return true
}

async function queueWhiteboardFeedback(index, message) {
  try {
    // Joins the save chain: a send racing this tab's own autosave would
    // otherwise carry the version that autosave has just superseded.
    await chainWhiteboardWrite(index, (baseVersion) =>
      api
        .send('POST', `/api/b/${KEY}/whiteboard/${index}/feedback`, {
          clientId,
          scene: message.scene,
          note: message.note,
          summaryLines: message.summaryLines,
          sourceHash: message.sourceHash,
          baseVersion,
        })
        .then((res) => {
          if (Number.isInteger(res.whiteboardVersion)) wbVersions.set(index, res.whiteboardVersion)
          return res
        })
    )
    postToWhiteboard({ type: WB.queueResult, ok: true })
    finishWhiteboardClose()
    sync()
  } catch (err) {
    postToWhiteboard({
      type: WB.queueResult,
      ok: false,
      error: err.message,
      conflict: err.body?.code === 'whiteboard_conflict',
    })
  }
}

window.addEventListener('message', async (event) => {
  if (!ui.wbFrame || event.source !== ui.wbFrame.contentWindow || wbIndex === null) return
  const message = event.data || {}
  if (Number(message.diagramIndex) !== wbIndex) return
  const index = wbIndex
  if (message.type === WB.ready) {
    const token = String(message.channelToken || '')
    if (!token || wbChannelId) return
    const ok = await authenticateWhiteboard(index, token)
    if (ok && wbIndex === index) wbReady = true
    return
  }
  if (!wbReady || message.channelId !== wbChannelId) return
  if (message.type === WB.save) handleWhiteboardSave(index, message)
  if (message.type === WB.queueFeedback) queueWhiteboardFeedback(index, message)
  if (message.type === WB.close) closeWhiteboard()
  if (message.type === WB.teardownReady) settleTeardown(index, message, true)
  if (message.type === WB.teardownFailed) settleTeardown(index, message, false)
  if (message.type === WB.flushComplete) finishFlush(index, message)
})

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (wbReady) postToWhiteboard({ type: WB.themeChanged, theme: wbTheme() })
})

window.addEventListener('pagehide', () => {
  if (wbIndex !== null && wbReady) beginFlush(wbIndex)
})

// ----------------------------------------------------------------- tuner --

// v2: overrides now apply on every load, so campaign-era 'sf-tuner' state
// (already baked into lantern) must not resurface as a global override.
const TUNER_STORAGE = 'sf-tuner-v2'
const TUNER_VARS = [
  ['Page ground', '--color-base-200'],
  ['Panels', '--color-base-100'],
  ['Raised / code', '--color-base-300'],
  ['Emphasis ink', '--color-base-content'],
  ['Body ink', '--color-body-content'],
  ['Muted ink', '--color-muted-content'],
  ['Primary accent', '--color-primary'],
  ['Secondary accent', '--color-accent-2'],
  ['Borders', '--border'],
]
const TUNER_FONTS = [
  ['System sans', "ui-sans-serif, -apple-system, 'Segoe UI', system-ui, sans-serif"],
  ['Iowan Old Style', "'Iowan Old Style', 'Palatino Linotype', Georgia, serif"],
  ['Charter', "'Charter', Georgia, serif"],
  ['Hoefler Text', "'Hoefler Text', 'Athelas', Georgia, serif"],
  ['Baskerville', "'Baskerville', 'Palatino Linotype', Georgia, serif"],
  ['Optima', "'Optima', 'Seravek', sans-serif"],
  ['Avenir Next', "'Avenir Next', 'Seravek', sans-serif"],
  ['Helvetica Neue', "'Helvetica Neue', Helvetica, sans-serif"],
  ['American Typewriter', "'American Typewriter', 'Courier New', serif"],
  ['Didot', "'Didot', 'Bodoni 72', 'Hoefler Text', serif"],
]

function tunerState() {
  try { return JSON.parse(localStorage.getItem(TUNER_STORAGE)) || {} } catch { return {} }
}

function tunerSave(s) { localStorage.setItem(TUNER_STORAGE, JSON.stringify(s)) }

function tunerApply(s) {
  for (const [k, v] of Object.entries(s.vars || {})) document.documentElement.style.setProperty(k, v)
  if (s.bodyFont) document.body.style.fontFamily = s.bodyFont
  if (s.headFont) document.documentElement.style.setProperty('--font-serif', s.headFont)
  if (s.size) document.body.style.fontSize = `${s.size}px`
  if (s.lh) document.body.style.lineHeight = s.lh
}

// Any CSS color → #rrggbb, via canvas normalization (oklch parses fine).
function tunerHex(varName) {
  const probe = el('span')
  probe.style.color = `var(${varName})`
  document.body.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  const ctx = el('canvas').getContext('2d')
  ctx.fillStyle = resolved
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')
}

let tunerPanel = null

function toggleTuner() {
  if (!tunerPanel) tunerPanel = buildTuner()
  const open = tunerPanel.classList.toggle('sf-open')
  ui.tunerToggle.classList.toggle('sf-on', open)
}

function buildTuner() {
  const s = tunerState()
  const panel = el('aside', 'sf-tuner')
  panel.append(el('div', 'sf-tuner-title', 'Theme tuner'))

  for (const [label, varName] of TUNER_VARS) {
    const row = el('label', 'sf-tuner-row', label)
    const input = el('input', 'sf-tuner-color')
    input.type = 'color'
    input.value = s.vars?.[varName]?.startsWith('#') ? s.vars[varName] : tunerHex(varName)
    input.oninput = () => {
      s.vars = s.vars || {}
      s.vars[varName] = input.value
      document.documentElement.style.setProperty(varName, input.value)
      tunerSave(s)
    }
    row.appendChild(input)
    panel.appendChild(row)
  }

  const fontRow = (label, key, apply) => {
    const row = el('label', 'sf-tuner-row', label)
    const select = el('select', 'sf-tuner-select')
    select.append(new Option('(theme default)', ''))
    for (const [name, stack] of TUNER_FONTS) select.append(new Option(name, stack))
    select.value = s[key] || ''
    select.onchange = () => {
      s[key] = select.value || undefined
      apply(select.value)
      tunerSave(s)
    }
    row.appendChild(select)
    panel.appendChild(row)
  }
  fontRow('Body font', 'bodyFont', (v) => { document.body.style.fontFamily = v })
  fontRow('Heading font', 'headFont', (v) => {
    if (v) document.documentElement.style.setProperty('--font-serif', v)
    else document.documentElement.style.removeProperty('--font-serif')
  })

  const rangeRow = (label, key, min, max, step, fallback, apply) => {
    const row = el('label', 'sf-tuner-row', label)
    const input = el('input', 'sf-tuner-range')
    input.type = 'range'
    input.min = min; input.max = max; input.step = step
    input.value = s[key] || fallback
    input.oninput = () => {
      s[key] = input.value
      apply(input.value)
      tunerSave(s)
    }
    row.appendChild(input)
    panel.appendChild(row)
  }
  rangeRow('Body size', 'size', 14, 19, 0.5, parseFloat(getComputedStyle(document.body).fontSize), (v) => { document.body.style.fontSize = `${v}px` })
  rangeRow('Leading', 'lh', 1.4, 2.0, 0.02, 1.7, (v) => { document.body.style.lineHeight = v })

  const actions = el('div', 'sf-tuner-actions')
  // Edits already persist as they happen; this is the close that says so.
  const save = el('button', 'sf-tuner-send', 'Save as default')
  save.type = 'button'
  save.onclick = () => {
    toggleTuner()
    toast('Saved — applies to every board in this browser')
  }
  const reset = el('button', 'sf-tuner-reset', 'Reset')
  reset.type = 'button'
  reset.onclick = () => { localStorage.removeItem(TUNER_STORAGE); location.reload() }
  actions.append(save, reset)
  panel.appendChild(actions)
  document.body.appendChild(panel)
  return panel
}

// ---------------------------------------------------------------- boot

buildChrome()
// The tab bar sticks just under the chrome, whose height changes with compact mode and the rounds strip.
new ResizeObserver(() => document.documentElement.style.setProperty('--sf-chrome-h', `${CHROME.offsetHeight}px`)).observe(CHROME)
buildWhiteboard()
setAnnotating(true)
sync()
startEvents()
tunerApply(tunerState())
if (new URLSearchParams(location.search).has('tuner')) toggleTuner()
