import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { edges, groups, plan } from './verification.mjs'
import { gaps } from './coverage-gaps.mjs'

test('默认验证按改动选测，预览只传 --list，浏览器有独立入口', () => {
  const { scripts } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  assert.equal(scripts.test, 'node scripts/test.mjs')
  assert.equal(scripts['test:e2e'], 'playwright test')
  assert.deepEqual(plan([]).commands, [['lint'], ['test']])
  assert.deepEqual(plan(['--list']).commands, [['lint'], ['test', '--list']])
  assert.throws(() => plan(['--large']), /参数无效/)
})

test('full runs the unfiltered browser suite once and keeps the production smoke', () => {
  const full = plan(['full'])
  assert.equal(full.large, false)
  assert.deepEqual(full.commands, [
    ['lint'],
    ['test:unit'],
    ['exec', 'playwright', 'test', '--workers=1'],
    ['build'],
    ['smoke', 'production'],
  ])
  assert.deepEqual(plan(['full', '--large']).commands, full.commands)
  assert.equal(plan(['full', '--large']).large, true)
  assert.ok(plan(['quick']).commands.at(-1).includes('@quick'))
})

test('edge merges unit files and runs overlapping selections in one browser suite', () => {
  const { commands } = plan(['edge'])
  assert.equal(commands.length, 3)
  for (const command of commands.slice(0, 2)) {
    const files = command.slice(5)
    assert.equal(new Set(files).size, files.length)
  }
  const browser = commands.at(-1)
  assert.equal(browser[1], 'playwright')
  const slow = 'transfer-resume.spec.ts'
  assert.doesNotMatch(slow, new RegExp(browser.at(-1)))
  assert.match(
    slow,
    new RegExp(plan(['edge', 'resume', '--slow']).commands.at(-1).at(-1)),
  )
  assert.equal(
    plan(['edge', 'resume', '--large', '--list']).commands.at(-1).at(-1),
    '--list',
  )
})

test('边界分组的单测筛选项都能命中实际文件，直连与暂存不依赖慢速浏览器测试', () => {
  for (const pkg of ['client', 'server']) {
    const files = globSync('src/**/*.test.{ts,tsx}', {
      cwd: new URL('../packages/' + pkg + '/', import.meta.url),
    })
    for (const [name, suite] of Object.entries(edges))
      for (const filter of suite[pkg] ?? [])
        assert.ok(
          files.some(file => file.includes(filter)),
          name + ' 缺少 ' + filter,
        )
  }
  const client = name => plan(['edge', name]).commands[0]
  assert.ok(client('network').includes('DirectConnection.test.ts'))
  for (const group of ['storage', 'resume']) {
    assert.ok(client(group).includes('indexedStorage.test.ts'))
    assert.ok(client(group).includes('resumeDisk.worker.test.ts'))
  }
})

test('room edges include transfer cases in mobile and recovery suites only with --slow', () => {
  const room = (...flags) =>
    new RegExp(
      plan(['edge', 'room', ...flags])
        .commands.at(-1)
        .at(-1),
    )
  for (const file of ['mobile-safe-area', 'room-recovery']) {
    const title = `chromium ${file}.spec.ts P2P 分享`
    assert.match(title, room('--slow'))
    assert.doesNotMatch(title, room())
    assert.doesNotMatch(`chromium ${file}.spec.ts 普通操作`, room('--slow'))
  }
})

test('matrix names match exactly and invalid selections fail closed', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/verify.yml', import.meta.url),
    'utf8',
  )
  const matrix = workflow.match(/group: \[([^\]]+)\]/)[1].split(', ')
  assert.deepEqual(matrix, Object.keys(groups))
  for (const args of [
    ['foo'],
    ['ci'],
    ['edge', 'constructor'],
    ['ci', '__proto__'],
    ['edge', 'room', '--large'],
    ['--slow'],
    ['quick', '--large'],
    ['edge', 'network', 'room'],
  ])
    assert.throws(() => plan(args))
})

test('perf and smoke list their own tasks and reject unknown names', () => {
  for (const [group, names] of Object.entries({
    perf: ['sync', 'opening', 'room', 'screening', 'combined'],
    smoke: ['production', 'container'],
  })) {
    const run = name =>
      spawnSync(process.execPath, ['scripts/probe.mjs', group, name], {
        encoding: 'utf8',
      })
    const list = run('--list')
    assert.equal(list.status, 0, list.stderr)
    assert.deepEqual(
      list.stdout
        .trim()
        .split(/\r?\n/)
        .map(line => line.split(' ')[2]),
      names,
    )
    const unknown = run('constructor')
    assert.equal(unknown.status, 1)
    assert.match(unknown.stderr, /未知任务/)
  }
})

test('发布仅在同一版的静态检查、播放单测、核心浏览器测试和生产冒烟后执行', () => {
  const { commands } = plan(['release'])
  assert.deepEqual(commands[0], ['lint'])
  assert.ok(commands[1].includes('src/features/player/'))
  assert.ok(commands[2].includes('syncHandler.test.ts'))
  assert.deepEqual(commands.slice(3), [
    ['exec', 'playwright', 'test', '--workers=1', '--grep', '@release'],
    ['build'],
    ['smoke', 'production'],
  ])
  const workflow = readFileSync(
    new URL('../.github/workflows/deploy.yml', import.meta.url),
    'utf8',
  )
  const [checks, deploy] = workflow.split('\n  deploy:\n')
  assert.match(checks, /\n {2}release:\n[\s\S]*run: pnpm verify release\n/)
  assert.match(checks, /SMOKE_COMMIT: \$\{\{ github.sha \}\}/)
  assert.doesNotMatch(workflow, /^ {2}push:/m)
  assert.match(
    checks,
    /tests:\n {4}if: inputs\.full_ci\n {4}uses: .*\/verify\.yml/,
  )
  assert.match(deploy, /^ {4}needs: \[release, tests\]$/m)
  const condition = deploy.split('runs-on:')[0].split('if: >-')[1]
  assert.equal(
    condition.trim().replace(/\s+/g, ' '),
    "${{ !cancelled() && github.ref == 'refs/heads/master' && " +
      "needs.release.result == 'success' && " +
      "((inputs.full_ci && needs.tests.result == 'success') || " +
      "(!inputs.full_ci && needs.tests.result == 'skipped')) }}",
  )
  assert.doesNotMatch(workflow, /continue-on-error|always\(\)/)
  assert.match(deploy, /DEPLOY_COMMIT='\$\{\{ github.sha \}\}'/)
})

test('只有主分支推送计数，每三次或显式要求全量时传给同一次部署', () => {
  const master = readFileSync(
    new URL('../.github/workflows/verify-master.yml', import.meta.url),
    'utf8',
  )
  assert.match(master, /on:\n {2}push:\n {4}branches: \[master\]\n\n/)
  assert.match(
    master,
    /contains\(github.event.head_commit.message, '\[full ci\]'\)/,
  )
  assert.match(master, /needs: cadence\n {4}uses: .*\/deploy\.yml/)
  assert.match(
    master,
    /full_ci: \$\{\{ fromJSON\(needs.cadence.outputs.verify\) \}\}/,
  )
  const decide = master
    .split('run: |\n')[1]
    .split('\n\n')[0]
    .replaceAll(' >> "$GITHUB_OUTPUT"', '')
  for (const [number, full, expected] of [
    [67, false, false],
    [68, true, true],
    [69, false, true],
    [70, false, false],
  ]) {
    const result = spawnSync('bash', ['-ec', decide], {
      encoding: 'utf8',
      env: {
        GITHUB_RUN_NUMBER: String(number),
        FULL_CI: String(full),
      },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'verify=' + expected)
  }
})

test('哔哩哔哩连续观看的假时钟进快速单测，实际晚播仅在慢速边界和完整浏览器组', () => {
  const title =
    'online-video.continuity.spec.ts 哔哩哔哩网络：成员晚播十秒仍连续出帧'
  const fast = plan(['edge', 'bilibili']).commands
  assert.ok(fast[0].includes('continuity.test.ts'))
  assert.ok(fast[1].includes('media.test.ts'))
  assert.doesNotMatch(title, new RegExp(fast.at(-1).at(-1)))
  assert.match(
    title,
    new RegExp(plan(['edge', 'bilibili', '--slow']).commands.at(-1).at(-1)),
  )
})

test('分支缺口保留同一行的多个结果，隐式 else 回到条件位置，无分支的未调用函数单列', () => {
  const loc = (line, column = 0) => ({ start: { line, column } })
  const file = { b: {}, branchMap: {}, f: {}, fnMap: {} }
  const report = {
    'untested.ts': { ...file, f: { 0: 0 }, fnMap: { 0: { loc: loc(6) } } },
    'partial.ts': {
      ...file,
      b: { 0: [0, -1], 1: [0, 2] },
      branchMap: {
        0: {
          type: 'if',
          locations: [loc(9, 7), { start: {} }],
          loc: loc(9, 7),
        },
        1: { type: 'binary-expr', locations: [loc(2), loc(2, 4)], loc: loc(2) },
      },
    },
    'covered.ts': {
      ...file,
      b: { 0: [1, 1] },
      branchMap: { 0: { type: 'if', locations: [loc(1), loc(1)] } },
    },
  }
  assert.deepEqual(gaps(report), {
    matched: 3,
    branches: 6,
    missed: 3,
    files: [
      {
        path: 'partial.ts',
        total: 4,
        missing: [
          { line: 2, column: 1, label: '逻辑表达式第 1 项' },
          { line: 9, column: 8, label: 'if 成立' },
          { line: 9, column: 8, label: 'if 不成立' },
        ],
        functions: [],
      },
      { path: 'untested.ts', total: 0, missing: [], functions: [6] },
    ],
  })
  assert.deepEqual(gaps(report, 'covered.ts'), {
    matched: 1,
    branches: 2,
    missed: 0,
    files: [],
  })
  assert.equal(gaps(report, 'absent').matched, 0)
})

test('按文件检查下限时不让高覆盖文件掩盖漏测，旧报告不能通过检查', t => {
  const dir = mkdtempSync(join(tmpdir(), 'party-gaps-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const report = join(dir, 'coverage-final.json')
  const source = join(dir, 'progress.ts')
  const other = join(dir, 'healthy.ts')
  const loc = { start: { line: 3, column: 2 } }
  const file = {
    f: {},
    branchMap: { 0: { type: 'if', loc, locations: [loc, { start: {} }] } },
  }
  writeFileSync(source, '')
  writeFileSync(other, '')
  writeFileSync(
    report,
    JSON.stringify({
      [source]: { ...file, b: { 0: [1, 0] } },
      [other]: { ...file, b: { 0: [1, 1] } },
    }),
  )
  const run = (...args) =>
    spawnSync(
      process.execPath,
      ['scripts/coverage-gaps.mjs', report, ...args],
      { encoding: 'utf8' },
    )
  expectExit(run('--min-branches', '75'), 0)
  const selected = run('--file', 'progress.ts', '--min-branches', '75')
  expectExit(selected, 1)
  assert.match(selected.stdout, /progress\.ts:3:3 +if 不成立/)
  assert.doesNotMatch(selected.stdout, /healthy\.ts/)
  assert.match(selected.stderr, /低于要求/)
  assert.match(run('--file', 'missing').stderr, /没有匹配/)
  utimesSync(report, 1, 1)
  const stale = run('--min-branches', '10')
  expectExit(stale, 1)
  assert.match(stale.stderr, /已更新或缺失/)

  function expectExit(result, code) {
    assert.equal(result.status, code, result.stderr)
  }
})
