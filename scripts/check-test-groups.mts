import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { groups, plan } from './verification.mts'

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
function inventory(...options: string[]) {
  const { commands, large } = plan([...options, '--list'])
  const args = commands.find(command => command[1] === 'playwright')
  assert.ok(args, 'Missing Playwright command')
  const output = execFileSync(process.execPath, [cli, ...args.slice(2)], {
    encoding: 'utf8',
    env: { ...process.env, P2P_LARGE: large ? '1' : '0', FORCE_COLOR: '0' },
  })
  const project = options[0] === 'webkit' ? options.join('-') : 'chromium'
  const rows = output
    .split(/\r?\n/)
    .filter(line => line.includes(`[${project}] › `))
  assert.ok(
    rows.length &&
      rows.length === Number(output.match(/Total: (\d+) tests? /)?.[1]),
    output,
  )
  console.log(options.join(' '), rows.length)
  return rows.sort()
}

// Compare actual Playwright selections, including repeated titles and source locations.
const all = inventory('full')
const selected = Object.keys(groups).flatMap(name => inventory('ci', name))
assert.deepEqual(
  selected.sort(),
  all,
  'CI must run every default test exactly once',
)
const release = inventory('release')
assert.deepEqual(
  release,
  selected.filter(row => row.includes('@release')),
  'Full CI must include every release scenario exactly once',
)
for (const scenario of ['@quick 桌面布局', '@quick P1-04'])
  assert.ok(
    release.some(row => row.includes(scenario)),
    '发布检查缺少 ' + scenario,
  )

const expanded = inventory('full', '--large')
assert.deepEqual(
  expanded.filter(row => !row.includes('@large')),
  all,
)
assert.ok(expanded.length >= all.length + 4, 'Missing GiB tests')
const slowEdges = new Set(inventory('edge', '--slow', '--large'))
for (const row of expanded)
  if (row.includes('P2P') || row.includes('@large'))
    assert.ok(slowEdges.has(row), 'Missing transfer edge case: ' + row)

// Compare the shared cases across configs. The mixed pairs live outside
// default Chromium discovery and must run in both directions.
for (const scope of ['core', 'diagnostics']) {
  const rows =
    scope === 'core' ? inventory('webkit') : inventory('webkit', scope)
  const tag = '@webkit-' + scope
  assert.ok(rows.every(row => row.includes(tag)))
  assert.deepEqual(
    rows
      .filter(row => row.includes(' › specs/'))
      .map(row => row.split(' › specs/')[1]),
    all
      .filter(row => row.includes(tag))
      .map(row => row.split(' › ').slice(1).join(' › ')),
    'WebKit must reuse each tagged Chromium case exactly once',
  )
  const mixed = rows.filter(row => row.includes(' › compat/'))
  for (const direction of ['Chromium → WebKit', 'WebKit → Chromium'])
    assert.ok(
      mixed.some(row => row.includes(direction)),
      tag + ' 缺少 ' + direction,
    )
}
