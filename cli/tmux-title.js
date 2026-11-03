// Personal: keep the tmux pane that opened a board titled "<board url> <its own title>".
// One board per pane — a newer open replaces the link; ending that board restores the title.

import { spawnSync } from 'node:child_process'

function tmux(...args) {
  const r = spawnSync('tmux', args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.replace(/\n$/, '') : null
}

// The title without its board link; the default title (the host name) counts as no title.
function baseTitle(title, url, host) {
  let base = title
  if (url && title === url) base = ''
  else if (url && title.startsWith(`${url} `)) base = title.slice(url.length + 1)
  return base === host ? '' : base
}

export function setPaneBoard(url) {
  const pane = process.env.TMUX_PANE
  if (!pane || !url) return
  const fields = tmux('display-message', '-p', '-t', pane, '#{pane_title}\t#{@easel_url}\t#{host}')
  if (fields === null) return
  const [title, current, host] = fields.split('\t')
  const base = baseTitle(title, current, host)
  tmux('set-option', '-p', '-t', pane, '@easel_url', url)
  tmux('select-pane', '-t', pane, '-T', base ? `${url} ${base}` : url)
}

export function clearPaneBoard(key) {
  const panes = tmux('list-panes', '-a', '-F', '#{pane_id}\t#{@easel_url}\t#{pane_title}\t#{host}')
  if (!panes) return
  for (const line of panes.split('\n')) {
    const [pane, url, title, host] = line.split('\t')
    if (!url || !url.endsWith(`/b/${key}`)) continue
    tmux('set-option', '-pu', '-t', pane, '@easel_url')
    tmux('select-pane', '-t', pane, '-T', baseTitle(title, url, host))
  }
}
