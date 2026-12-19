import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

function lsp(...args) {
  const result = spawnSync(process.execPath, ['scripts/lsp.mjs', ...args], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.ifError(result.error)
  if (result.status !== 0) throw new Error(result.stderr.trim())
  return result.stdout.trim()
}

test('从 TSX 导入名和 shared 定义都能找到前后端引用与调用方', () => {
  const client = 'packages/client/src/features/room/MemberActions.tsx'
  const shared = 'packages/shared/src/types.ts'
  const name = 'canTransferHostTo'
  const refs = lsp('refs', client, name)
  assert.equal(refs, lsp('refs', shared, name))
  assert.match(refs, /types\.ts:\d+:\d+ export function canTransferHostTo/)
  assert.match(refs, /MemberActions\.tsx:.*canTransferHostTo\(/)
  assert.match(refs, /authHandler\.ts:.*canTransferHostTo\(/)
  const callers = lsp('callers', client, name)
  assert.match(callers, /MemberActions\.tsx:.* MemberActions @\d+/)
  assert.match(callers, /authHandler\.ts:.* registerAuthHandlers @\d+/)
})

test('用返回的位置继续查定义和下一层调用，解析客户端路径别名', () => {
  const def = lsp('def', 'packages/client/src/main.tsx', 'initializeTheme')
  assert.match(
    def,
    /^packages\/client\/src\/components\/ui\/theme\.ts:\d+:\d+ export function initializeTheme/,
  )
  const position = def.split(' ')[0]
  assert.match(lsp('callees', position), /theme\.ts:.* applyTheme @\d+/)
  assert.match(lsp('hover', position), /initializeTheme\(\): void/)
})

test('仅调用依赖时说明筛选范围，允许显式查看依赖', () => {
  const args = [
    'callees',
    'packages/client/src/utils/version.ts',
    'printVersionInfo',
  ]
  assert.match(lsp(...args), /--deps/)
  assert.match(lsp(...args, '--deps'), /lib\.dom\.d\.ts:.* info @/)
})

test('区分类方法和同名局部变量，明确提示截断', () => {
  const file = 'packages/client/src/features/player/playback/PlaybackClock.ts'
  assert.match(lsp('symbols', file), /PlaybackClock\.start\b/)
  assert.throws(
    () => lsp('refs', file, 'start'),
    /同名符号.*PlaybackClock\.start/s,
  )
  const refs = lsp('refs', file, 'PlaybackClock.start')
  assert.match(refs, /PlaybackController\.ts:.*clock\.start\(/)
  assert.doesNotMatch(refs, /const start =/)
  const lines = refs.split('\n')
  const limited = lsp('refs', file, 'PlaybackClock.start', '--limit', '1')
  assert.equal(limited.split('\n')[0], lines[0])
  assert.ok(limited.includes(`共 ${lines.length} 条`))
})
