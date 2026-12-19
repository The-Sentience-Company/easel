// Personal: remember the boards a tmux pane opened or published to, for prefix+b's board menu
// (~/.config/tmux/easel-menu.py). @easel_boards holds their keys, the one touched last first;
// @easel_url is the last one's link. Ending a board takes it out of every pane. The pane's title is left alone.

import { spawnSync } from 'node:child_process'

const MAX_BOARDS = 30

function tmux(...args) {
  const r = spawnSync('tmux', args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.replace(/\n$/, '') : null
}

const keyOf = (url) => url.match(/\/b\/([^/?#]+)/)?.[1]

export function setPaneBoard(url) {
  const pane = process.env.TMUX_PANE
  const key = url && keyOf(url)
  if (!pane || !key) return
  const boards = (tmux('show-option', '-pqv', '-t', pane, '@easel_boards') || '').split(' ').filter((k) => k && k !== key)
  tmux('set-option', '-p', '-t', pane, '@easel_boards', [key, ...boards].slice(0, MAX_BOARDS).join(' '))
  tmux('set-option', '-p', '-t', pane, '@easel_url', url)
}

export function clearPaneBoard(key) {
  const panes = tmux('list-panes', '-a', '-F', '#{pane_id}\t#{@easel_url}\t#{@easel_boards}')
  if (!panes) return
  for (const line of panes.split('\n')) {
    const [pane, url = '', list = ''] = line.split('\t')
    const boards = list.split(' ').filter(Boolean)
    if (!boards.includes(key) && keyOf(url) !== key) continue
    const left = boards.filter((k) => k !== key)
    if (left.length) tmux('set-option', '-p', '-t', pane, '@easel_boards', left.join(' '))
    else tmux('set-option', '-pu', '-t', pane, '@easel_boards')
    if (keyOf(url) === key) {
      if (left.length) tmux('set-option', '-p', '-t', pane, '@easel_url', url.replace(`/b/${key}`, `/b/${left[0]}`))
      else tmux('set-option', '-pu', '-t', pane, '@easel_url')
    }
  }
}
