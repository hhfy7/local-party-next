import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { hash } from './admin-key.mts'

function run(action: string, input = '', config = '') {
  return spawnSync(process.execPath, ['scripts/admin-key.mts', action], {
    cwd: new URL('../', import.meta.url),
    input,
    encoding: 'utf8',
    env: { ...process.env, LP_ADMIN_HASH: config },
  })
}

await test('口令工具可被导入，管道校验兼容无换行和 CRLF 输入', () => {
  const password = 'x'.repeat(24)
  const generated = run('hash', password + '\r\n')
  assert.equal(generated.status, 0, generated.stderr)
  const config = generated.stdout.trim()
  assert.match(config, /^[0-9a-f]{32}:[0-9a-f]{128}$/)
  assert.equal(run('verify', password, config).status, 0)
  const wrong = run('verify', password + 'y', hash(password))
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /口令不匹配/)
  assert.ok(!wrong.stderr.includes(password))
})

await test('非交互终端不能生成口令，无效哈希不能通过校验', () => {
  const generated = run('generate')
  assert.equal(generated.status, 1)
  assert.equal(generated.stdout, '')
  assert.match(generated.stderr, /交互终端/)
  const malformed = run('verify', 'x'.repeat(24), 'invalid')
  assert.equal(malformed.status, 1)
  assert.match(malformed.stderr, /有效的 LP_ADMIN_HASH/)
})
