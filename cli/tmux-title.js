// Personal: remember the board a tmux pane opened in the pane's @easel_url option, which prefix+b opens.
// One board per pane — a newer open replaces the link; ending that board removes it. The pane's title is left alone.

import { spawnSync } from 'node:child_process'

function tmux(...args) {
  const r = spawnSync('tmux', args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.replace(/\n$/, '') : null
}

export function setPaneBoard(url) {
  const pane = process.env.TMUX_PANE
  if (!pane || !url) return
  tmux('set-option', '-p', '-t', pane, '@easel_url', url)
}

export function clearPaneBoard(key) {
  const panes = tmux('list-panes', '-a', '-F', '#{pane_id}\t#{@easel_url}')
  if (!panes) return
  for (const line of panes.split('\n')) {
    const [pane, url] = line.split('\t')
    if (url && url.endsWith(`/b/${key}`)) tmux('set-option', '-pu', '-t', pane, '@easel_url')
  }
}
