/* `easel <command> --help` prints that command's usage instead of crashing
   on parseArgs' unknown-option error. Never reaches a daemon. */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'easel.js')
const run = (...args) =>
  spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, EASEL_URL: 'http://127.0.0.1:9' },
  })

for (const cmd of ['open', 'publish', 'await', 'feedback', 'reply', 'status', 'end']) {
  test(`easel ${cmd} --help prints its usage and exits 0`, () => {
    const r = run(cmd, '--help')
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, new RegExp(`^  easel ${cmd}\\b`, 'm'))
    assert.doesNotMatch(r.stdout, /easel telemetry/)
  })
}

test('easel await --help says that no flag limits the wait, and shows no other command', () => {
  const { stdout } = run('await', '--help')
  assert.match(stdout, /--timeout-s out: it does not end the wait/)
  assert.doesNotMatch(stdout, /easel feedback/)
})

test('-h works the same as --help, after other arguments too', () => {
  const r = run('publish', 'abc123', '-h')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /easel publish <key>/)
})
