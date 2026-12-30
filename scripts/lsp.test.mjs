import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const root = new URL('../', import.meta.url)
const shared = 'packages/shared/src/types.ts'

function query(cwd, ...args) {
  const result = spawnSync(process.execPath, ['scripts/lsp.mjs', ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.ifError(result.error)
  if (result.status !== 0) throw new Error(result.stderr.trim())
  return result.stdout.trim()
}

const lsp = (...args) => query(root, ...args)

test('从任意包反查经消费方路径别名导入的引用和调用方', t => {
  const dir = mkdtempSync(join(tmpdir(), 'party-lsp-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'scripts'))
  copyFileSync(new URL('scripts/lsp.mjs', root), join(dir, 'scripts/lsp.mjs'))
  symlinkSync(
    new URL('node_modules', root),
    join(dir, 'node_modules'),
    'junction',
  )
  mkdirSync(join(dir, 'packages/core/src'), { recursive: true })
  mkdirSync(join(dir, 'packages/viewer/src/ui'), { recursive: true })
  const file = 'packages/core/src/rules.ts'
  writeFileSync(join(dir, file), 'export function allowed() { return true }')
  writeFileSync(join(dir, 'packages/core/tsconfig.json'), '{"include":["src"]}')
  writeFileSync(
    join(dir, 'packages/viewer/tsconfig.json'),
    '{"include":["src"],"compilerOptions":{"paths":{"@core/*":["../core/src/*"]}}}',
  )
  writeFileSync(
    join(dir, 'packages/viewer/src/ui/Panel.tsx'),
    "import { allowed as check } from '@core/rules'\nexport function render() { return check() }",
  )

  assert.match(query(dir, 'refs', file, 'allowed'), /Panel\.tsx:2:.*check\(\)/)
  assert.match(
    query(dir, 'callers', file, 'allowed'),
    /Panel\.tsx:.* render @2/,
  )
})

function fieldPosition(file, access) {
  const lines = readFileSync(new URL(file, root), 'utf8').split('\n')
  const line = lines.findIndex(text => text.includes(access))
  assert.ok(line >= 0, `${file} 中找不到 ${access}`)
  const column = lines[line].indexOf(access) + access.lastIndexOf('.') + 2
  return `${file}:${line + 1}:${column}`
}

test('从 shared 声明和经路径别名推断的回调参数查到相同的 RoomReply.hostId 引用', () => {
  const usage = fieldPosition(
    'packages/client/src/stores/useAppStore.ts',
    'data.hostId',
  )
  const definition = lsp('def', usage)
  assert.match(definition, /shared\/src\/types\.ts:\d+:\d+ hostId: string$/)
  const refs = lsp('refs', definition.split(' ')[0])
  assert.equal(refs, lsp('refs', usage))
  assert.match(refs, /useAppStore\.ts:.*data\.hostId ===/)
  assert.match(refs, /useAppStore\.ts:.*hostId: data\.hostId,/)
  assert.doesNotMatch(refs, /hostId: string \| null/)
  assert.match(refs, /roomAdmission\.ts:.* hostId,/)
})

test('从 shared 接口和服务端继承字段查询也覆盖客户端 store 的使用方', () => {
  const usage = fieldPosition(
    'packages/server/src/socket/handlers/authHandler.ts',
    'target.awaitingReceipt',
  )
  const refs = lsp('refs', shared, 'User.awaitingReceipt', '--limit', '100')
  assert.match(refs, /RoomHeader\.tsx:.*user\.awaitingReceipt/)
  assert.equal(refs, lsp('refs', usage, '--limit', '100'))
})

test('从 TSX 导入名和 shared 定义都能找到前后端引用与调用方', () => {
  const client = 'packages/client/src/features/room/MemberActions.tsx'
  const name = 'canTransferHostTo'
  const refs = lsp('refs', client, name)
  assert.equal(refs, lsp('refs', shared, name))
  assert.match(refs, /types\.ts:\d+:\d+ export function canTransferHostTo/)
  assert.match(refs, /MemberActions\.tsx:.*canTransferHostTo\(/)
  assert.match(refs, /authHandler\.ts:.*canTransferHostTo\(/)
  const callers = lsp('callers', client, name)
  assert.equal(callers, lsp('callers', shared, name))
  assert.match(callers, /MemberActions\.tsx:.* MemberActions @\d+/)
  assert.match(callers, /MemberActions\.tsx:.* Confirmation @\d+/)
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
