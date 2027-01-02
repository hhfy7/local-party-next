import assert from 'node:assert/strict'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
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
import { edges, groups, plan } from './verification.mts'
import { gaps } from './coverage-gaps.mts'
import root from '../package.json' with { type: 'json' }

function lastArgument(commands: string[][]) {
  const arg = commands.at(-1)?.at(-1)
  assert.ok(arg, '缺少验证命令或参数')
  return arg
}

await test('verify 直接运行 pnpm 原生程序，首项失败时返回原退出码', t => {
  const dir = mkdtempSync(join(tmpdir(), 'party-verify-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  // 用 Node 代替 pnpm 原生程序，首个参数 lint 会作为脚本运行。
  writeFileSync(join(dir, 'lint'), 'process.exitCode = 23')
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, 'verify.mts')],
    {
      cwd: dir,
      env: { ...process.env, npm_execpath: process.execPath },
      encoding: 'utf8',
    },
  )
  assert.equal(result.status, 23, result.stderr)
  assert.doesNotMatch(result.stdout, /▶ pnpm test/)
})

await test('默认验证按改动选测，预览只传 --list，浏览器有独立入口', () => {
  const { scripts } = root
  assert.equal(scripts.test, 'node scripts/test.mts')
  assert.equal(scripts['test:e2e'], 'playwright test')
  assert.deepEqual(plan([]).commands, [['lint'], ['test']])
  assert.deepEqual(plan(['--list']).commands, [['lint'], ['test', '--list']])
  assert.throws(() => plan(['--large']), /参数无效/)
})

await test('full runs the unfiltered browser suite once and keeps the production smoke', () => {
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
  assert.ok(plan(['quick']).commands.at(-1)?.includes('@quick'))
})

await test('edge merges unit files and runs overlapping selections in one browser suite', () => {
  const { commands } = plan(['edge'])
  assert.equal(commands.length, 3)
  for (const command of commands.slice(0, 2)) {
    const files = command.slice(5)
    assert.equal(new Set(files).size, files.length)
  }
  const browser = commands.at(-1)
  assert.ok(browser)
  assert.equal(browser[1], 'playwright')
  const slow = 'transfer-resume.spec.ts'
  assert.doesNotMatch(slow, new RegExp(lastArgument(commands)))
  assert.match(
    slow,
    new RegExp(lastArgument(plan(['edge', 'resume', '--slow']).commands)),
  )
  assert.equal(
    lastArgument(plan(['edge', 'resume', '--large', '--list']).commands),
    '--list',
  )
})

await test('边界分组的单测筛选项都能命中实际文件，直连与暂存不依赖慢速浏览器测试', () => {
  for (const pkg of ['client', 'server'] as const) {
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
  const client = (name: string) => plan(['edge', name]).commands[0]
  assert.ok(client('network')?.includes('DirectConnection.test.ts'))
  for (const group of ['storage', 'resume']) {
    assert.ok(client(group)?.includes('indexedStorage.test.ts'))
    assert.ok(client(group)?.includes('resumeDisk.worker.test.ts'))
  }
})

await test('room edges include transfer cases in mobile and recovery suites only with --slow', () => {
  const room = (...flags: string[]) =>
    new RegExp(lastArgument(plan(['edge', 'room', ...flags]).commands))
  for (const file of ['mobile-safe-area', 'room-recovery']) {
    const title = `chromium ${file}.spec.ts P2P 分享`
    assert.match(title, room('--slow'))
    assert.doesNotMatch(title, room())
    assert.doesNotMatch(`chromium ${file}.spec.ts 普通操作`, room('--slow'))
  }
})

await test('matrix names match exactly and invalid selections fail closed', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/verify.yml', import.meta.url),
    'utf8',
  )
  const matrix = workflow.match(/group: \[([^\]]+)\]/)?.[1]?.split(', ')
  assert.deepEqual(matrix, Object.keys(groups))
  for (const args of [
    ['foo'],
    ['webkit', 'unknown'],
    ['webkit', '--large'],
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

await test('Node.js 能直接加载单机诊断使用的 STUN 配置', async () => {
  const { RTC_CONFIG } =
    await import('../packages/client/src/features/transfer/rtcConfig.ts')
  const urls = RTC_CONFIG.iceServers?.flatMap(server => server.urls)
  assert.ok(urls?.some(url => url.startsWith('stun:')))
})

await test('perf and smoke list their own tasks and reject unknown names', () => {
  for (const [group, names] of Object.entries({
    perf: ['sync', 'opening', 'room', 'screening', 'combined'],
    smoke: ['production', 'container'],
  })) {
    const run = (name: string) =>
      spawnSync(process.execPath, ['scripts/probe.mts', group, name], {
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

await test('普通发布先跑全部单测，CI 通过后才安装浏览器，最后构建并验证生产产物', () => {
  const checks = [['lint'], ['test:unit']]
  const browserAndBuild = [
    ['exec', 'playwright', 'test', '--workers=1', '--grep', '@release'],
    ['build'],
    ['smoke', 'production'],
  ]
  assert.deepEqual(plan(['release']).commands, [...checks, ...browserAndBuild])
  assert.deepEqual(plan(['release', '--install-browser']).commands, [
    ...checks,
    ['test:install', '--no-shell'],
    ...browserAndBuild,
  ])
  assert.throws(() => plan(['quick', '--install-browser']), /参数无效/)
})

await test('完整验证覆盖发布所需的静态检查、全部单测、浏览器、构建及同版生产冒烟', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/verify.yml', import.meta.url),
    'utf8',
  )
  const [verify, e2e] = workflow.split('\n  e2e:\n')
  assert.ok(verify && e2e)
  assert.match(verify, /pnpm lint\s+node scripts\/check-test-groups\.mts/)
  assert.match(verify, /run: pnpm test:coverage/)
  assert.match(root.scripts['test:coverage'], /^pnpm test:unit --coverage\b/)
  assert.match(
    verify,
    /pnpm build\s+SMOKE_COMMIT="\$GITHUB_SHA" pnpm smoke production/,
  )
  assert.ok(
    verify.lastIndexOf('git status --porcelain') >
      verify.indexOf('pnpm smoke production'),
  )
  assert.match(e2e, /^ +if: inputs\.scope != 'unit'/)
  assert.match(e2e, /pnpm verify ci \$\{\{ matrix.group \}\}/)
  assert.doesNotMatch(workflow, /pnpm verify release/)
  // Required checks cannot ignore failures. Only the optional WebKit step may.
  const advisory = `        continue-on-error: \${{ !startsWith(inputs.scope, 'webkit') }}`
  assert.ok(
    verify.includes(
      "id: webkit\n        if: inputs.scope != 'unit'\n" + advisory,
    ),
  )
  assert.doesNotMatch(workflow.replace(advisory, ''), /continue-on-error/)
})

await test('WebKit 手动复测独立选组，普通发布和七组 Chromium 不下载 WebKit', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/verify.yml', import.meta.url),
    'utf8',
  )
  assert.match(workflow, /options: \[full, unit, webkit, webkit-diagnostics\]/)
  const [build, e2e] = workflow.split('\n  e2e:\n')
  assert.ok(build && e2e)
  assert.match(
    e2e,
    /^ +if: inputs.scope != 'unit' && !startsWith\(inputs.scope, 'webkit'\)/,
  )
  assert.doesNotMatch(e2e, /pnpm .*webkit/)
  assert.equal(
    root.scripts['test:install'],
    'playwright install --with-deps chromium',
  )
  assert.match(build, /steps.webkit.outcome == 'failure'/)
  assert.match(build, /name: playwright-results-webkit/)
  const shell = build
    .split('id: webkit')[1]
    ?.split('run: |\n')[1]
    ?.split('\n      - name:')[0]
  assert.ok(shell)
  for (const scope of ['', 'full', 'webkit', 'webkit-diagnostics']) {
    const result: SpawnSyncReturns<string> = spawnSync(
      'bash',
      ['-ec', 'pnpm() { echo "$@"; }\n' + shell],
      {
        encoding: 'utf8',
        env: { SCOPE: scope },
      },
    )
    assert.equal(result.status, 0, result.stderr)
    const diagnostics = scope === 'webkit-diagnostics'
    const args = diagnostics ? ['webkit', 'diagnostics'] : ['webkit']
    assert.deepEqual(result.stdout.trim().split('\n'), [
      scope.startsWith('webkit')
        ? 'test:install --no-shell webkit'
        : 'exec playwright install --with-deps webkit',
      'verify ' + args.join(' '),
    ])
    assert.deepEqual(plan(args).commands, [
      [
        'exec',
        'playwright',
        'test',
        '--workers=1',
        '--config=playwright.webkit.config.ts',
        diagnostics ? '--project=webkit-diagnostics' : '--project=webkit',
      ],
    ])
  }
})

await test('部署只接受选定路径成功且另一条跳过，同一提交只验证一次', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/deploy.yml', import.meta.url),
    'utf8',
  )
  const [checks, deploy] = workflow.split('\n  deploy:\n')
  assert.ok(checks && deploy)
  assert.match(
    checks,
    /\n {2}release:\n {4}if: github.ref == 'refs\/heads\/master' && !inputs\.full_ci\n/,
  )
  assert.match(checks, /run: pnpm verify release --install-browser\n/)
  assert.doesNotMatch(checks, /run: pnpm test:install/)
  assert.match(checks, /SMOKE_COMMIT: \$\{\{ github.sha \}\}/)
  assert.doesNotMatch(workflow, /^ {2}push:/m)
  assert.match(
    checks,
    /tests:\n {4}if: inputs\.full_ci\n {4}uses: .*\/verify\.yml/,
  )
  assert.match(deploy, /^ {4}needs: \[release, tests\]$/m)
  const condition = deploy.split('runs-on:')[0]?.split('if: >-')[1]
  assert.ok(condition)
  assert.equal(
    condition.trim().replace(/\s+/g, ' '),
    "${{ !cancelled() && github.ref == 'refs/heads/master' && " +
      "((inputs.full_ci && needs.tests.result == 'success' && needs.release.result == 'skipped') || " +
      "(!inputs.full_ci && needs.release.result == 'success' && needs.tests.result == 'skipped')) }}",
  )
  assert.doesNotMatch(workflow, /continue-on-error|always\(\)/)
  assert.match(deploy, /DEPLOY_COMMIT='\$\{\{ github.sha \}\}'/)
})

await test('只有主分支推送计数，每三次或显式要求全量时传给同一次部署', () => {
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
    ?.split('\n\n')[0]
    ?.replaceAll(' >> "$GITHUB_OUTPUT"', '')
  assert.ok(decide)
  for (const [number, full, expected] of [
    [67, false, false],
    [68, true, true],
    [69, false, true],
    [70, false, false],
  ] as const) {
    const result: SpawnSyncReturns<string> = spawnSync(
      'bash',
      ['-ec', decide],
      {
        encoding: 'utf8',
        env: {
          GITHUB_RUN_NUMBER: String(number),
          FULL_CI: String(full),
        },
      },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'verify=' + expected)
  }
})

await test('哔哩哔哩连续观看的假时钟进快速单测，实际晚播仅在慢速边界和完整浏览器组', () => {
  const title =
    'online-video.continuity.spec.ts 哔哩哔哩网络：成员晚播十秒仍连续出帧'
  const fast = plan(['edge', 'bilibili']).commands
  assert.ok(fast[0]?.includes('continuity.test.ts'))
  assert.ok(fast[1]?.includes('media.test.ts'))
  assert.doesNotMatch(title, new RegExp(lastArgument(fast)))
  assert.match(
    title,
    new RegExp(lastArgument(plan(['edge', 'bilibili', '--slow']).commands)),
  )
})

await test('分支缺口保留同一行的多个结果，隐式 else 回到条件位置，无分支的未调用函数单列', () => {
  const loc = (line: number, column = 0) => ({ start: { line, column } })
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
      branchMap: {
        0: { type: 'if', loc: loc(1), locations: [loc(1), loc(1)] },
      },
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

await test('按文件检查下限时不让高覆盖文件掩盖漏测，旧报告不能通过检查', t => {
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
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['scripts/coverage-gaps.mts', report, ...args],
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

  function expectExit(result: ReturnType<typeof run>, code: number) {
    assert.equal(result.status, code, result.stderr)
  }
})
