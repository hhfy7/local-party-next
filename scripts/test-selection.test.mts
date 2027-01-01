import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import { changes, modules, selectTests } from './test-selection.mts'

function repository(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'party-changes-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const write = (name: string, text = '1') =>
    writeFileSync(join(cwd, name), text)
  const commit = () => {
    git('add', '.')
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-qm',
      'fixture',
    )
  }
  git('init', '-q', '-b', 'master')
  write('.gitignore', 'ignored\nnode_modules\n')
  return { cwd, git, write, commit }
}

await test('在分叉点之后只取本分支提交，工作区还包括暂存、撤回、删除、改名和新文件', t => {
  const { cwd, git, write, commit } = repository(t)
  for (const file of ['staged', 'deleted', 'renamed', 'both', 'unstaged'])
    write(file)
  commit()
  const base = git('rev-parse', 'HEAD')
  git('branch', 'feature')
  write('upstream')
  commit()
  git('switch', '-q', 'feature')
  write('committed')
  commit()
  assert.deepEqual(changes(undefined, cwd).files, [])
  write('staged', '2')
  write('both', '2')
  git('add', 'staged', 'both')
  write('both')
  write('unstaged', '2')
  git('mv', 'renamed', '新 文件')
  rmSync(join(cwd, 'deleted'))
  write('ignored')
  write('untracked')
  const local = [
    'both',
    'deleted',
    'renamed',
    'staged',
    'unstaged',
    'untracked',
    '新 文件',
  ]
  assert.deepEqual(changes(undefined, cwd).files, local)
  for (const ref of ['master', 'HEAD~1', base])
    assert.deepEqual(changes(ref, cwd), {
      base,
      files: [...local, 'committed'].sort(),
    })
})

await test('改坏间接依赖时命令返回失败，不运行无关文件，也不把全部跳过当成通过', t => {
  const { cwd, write, commit } = repository(t)
  for (const pkg of ['client', 'server']) {
    mkdirSync(join(cwd, 'packages', pkg, 'src'), { recursive: true })
    write(
      'packages/' + pkg + '/vitest.config.mts',
      'export default { test: { globals: true } }',
    )
  }
  const source = 'packages/client/src/seats.ts'
  write(source, 'export const canJoin = count => count < 7')
  write('packages/client/src/index.ts', "export { canJoin } from './seats'")
  write(
    'packages/client/src/room.test.ts',
    `
    it('满员拒绝入房', async () => {
      const { canJoin } = await import('./index')
      expect(canJoin(7), '已满仍可入房').toBe(false)
    })
  `,
  )
  write('packages/server/src/other.test.ts', "throw Error('误跑其他模块')")
  commit()
  write(source, 'export const canJoin = count => count <= 7')
  const run = (...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [resolve('scripts/test.mts'), ...args],
      { cwd, encoding: 'utf8' },
    )
    const output = result.stdout + result.stderr
    assert.equal(result.status, 1, output)
    assert.doesNotMatch(output, /误跑其他模块|other.test.ts/)
    return output
  }
  assert.match(run(), /已满仍可入房/)
  assert.match(run('-t', '不存在的标题'), /未执行任何匹配的用例/)
})

const tests = globSync('packages/{client,server}/src/**/*.test.{ts,tsx}').map(
  file => file.replaceAll('\\', '/'),
)
const names = (options: Parameters<typeof selectTests>[1]) =>
  selectTests(tests, options).selected.map(item => basename(item.file))

await test('空范围、纯文档、CSS 和删除用例不误选全量或报告业务通过', () => {
  assert.deepEqual(names({}), [])
  const { selected, notes } = selectTests(tests, {
    files: [
      'docs/USAGE.md',
      'packages/client/src/features/room/room-layout.css',
      'packages/client/src/__tests__/gone.test.ts',
    ],
  })
  assert.deepEqual(selected, [])
  assert.match(notes.join('\n'), /页面和视口/)
  assert.match(notes.join('\n'), /已移除/)
})

await test('真实源码沿导入关系查找共享规则、间接调用、跨线程和 Socket 另一端，重复命中只跑一次', () => {
  const sync = 'packages/client/src/features/player/playback/syncPolicy.ts'
  const links = 'packages/shared/src/videoLinks.ts'
  const worker = 'packages/server/src/storage/worker.ts'
  const join = 'packages/server/src/socket/handlers/authHandler.ts'
  const subtitle = 'packages/client/src/features/subtitle/subtitleTransfer.ts'
  const { selected, notes } = selectTests(tests, {
    files: [sync, links, worker, join, subtitle],
  })
  assert.deepEqual(notes, [])
  function hits(file: string) {
    return selected
      .filter(t => t.reasons.some(r => r.endsWith(file)))
      .map(t => basename(t.file))
  }
  assert.ok(hits(sync).includes('FollowPolicy.test.ts'))
  assert.ok(hits(sync).includes('PlaybackController.test.ts'))
  assert.ok(hits(sync).includes('YouTubePlayback.test.ts'))
  assert.ok(!hits(sync).includes('journal.test.ts'))
  assert.ok(hits(links).includes('sharedRules.test.ts'))
  assert.ok(hits(links).includes('ChatPanel.test.tsx'))
  assert.ok(hits(worker).includes('storageWorker.test.ts'))
  assert.ok(hits(worker).includes('journal.test.ts'))
  assert.ok(hits(join).includes('roomRequests.test.ts'))
  assert.ok(hits(subtitle).includes('syncHandler.test.ts'))
  assert.equal(
    selected.filter(t => basename(t.file) === 'RoomPage.test.tsx').length,
    1,
  )
})

await test('模块与文件选测不依赖 Git；同名文件须用路径，拼错不扩大范围', () => {
  for (const [name, extra] of Object.entries(modules)) {
    const files = names({ selectors: [name] })
    for (const required of extra)
      assert.ok(
        files.some(f => f.startsWith(required + '.test.')),
        required,
      )
  }
  const room = names({ selectors: ['room', 'roomRequests.test.ts'] })
  assert.ok(room.includes('authHandler.test.ts'))
  assert.equal(room.filter(f => f === 'roomRequests.test.ts').length, 1)
  const file = tests.find(f => f.endsWith('/roomRequests.test.ts'))
  assert.ok(file)
  assert.deepEqual(names({ files: [file] }), ['roomRequests.test.ts'])
  assert.deepEqual(names({ selectors: ['./' + file] }), [
    'roomRequests.test.ts',
  ])
  assert.throws(() => names({ selectors: ['roo'] }), /没有匹配/)
  assert.throws(
    () =>
      selectTests(['a/x.test.ts', 'b/x.test.ts'], { selectors: ['x.test.ts'] }),
    /不唯一/,
  )
})

await test('快速测试包含同步和直连，页面、HTTP 和真实数据库仍由对应套件负责', () => {
  const fast = names({ fast: true })
  for (const file of [
    'continuity',
    'DirectConnection',
    'syncPolicy',
    'sharedRules',
    'p2pHandler',
  ])
    assert.ok(fast.includes(file + '.test.ts'), file)
  for (const file of [
    'RoomPage.test.tsx',
    'useSubtitle.test.tsx',
    'app.test.ts',
    'adminLogin.test.ts',
    'journal.test.ts',
    'history.test.ts',
  ])
    assert.ok(!fast.includes(file), file)
})

await test('清单直接读取真实标题和行号，参数化弱网测试显示模板，排除无关标题', () => {
  const report: {
    diff: null
    selected: { tests: { name: string; line: number }[] }[]
  } = JSON.parse(
    execFileSync(
      process.execPath,
      [
        'scripts/test.mts',
        'PlaybackController.test.ts',
        'p2pHandler.test.ts',
        '--json',
        '-t',
        '缺数据且心跳迟到|8 GiB',
      ],
      { encoding: 'utf8' },
    ),
  )
  assert.equal(report.diff, null)
  const cases = report.selected.flatMap(f => f.tests)
  assert.ok(cases.every(c => /缺数据且心跳迟到|8 GiB/.test(c.name)))
  assert.ok(cases.some(c => c.name.includes('先恢复')))
  assert.ok(cases.some(c => c.name.includes('超过 8 GiB')))
  assert.ok(cases.every(c => c.line > 0))
})
