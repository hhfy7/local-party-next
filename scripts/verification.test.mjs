import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { groups, plan } from './verification.mjs'

test('full runs the unfiltered browser suite once and keeps the production smoke', () => {
  const full = plan([])
  assert.equal(full.large, false)
  assert.deepEqual(full.commands, [
    ['lint'],
    ['test:unit'],
    ['exec', 'playwright', 'test', '--workers=1'],
    ['build'],
    ['smoke', 'production'],
  ])
  assert.deepEqual(plan(['--large']).commands, full.commands)
  assert.equal(plan(['--large']).large, true)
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
  assert.match(deploy, /^ {4}needs: release$/m)
  assert.doesNotMatch(workflow, /continue-on-error|always\(\)/)
  assert.match(deploy, /DEPLOY_COMMIT='\$\{\{ github.sha \}\}'/)
})
