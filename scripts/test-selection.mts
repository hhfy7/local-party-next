import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { posix as path } from 'node:path'
import { edges } from './verification.mts'
import { parseSync } from 'oxc-parser'
import shared from '../packages/shared/package.json' with { type: 'json' }

export function changes(since?: string, cwd = process.cwd()) {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 << 20 })
  const head = git('rev-parse', 'HEAD').trim()
  let base = head
  if (since) {
    const ref = git(
      'rev-parse',
      '--verify',
      '--end-of-options',
      since + '^{commit}',
    )
    base = git('merge-base', head, ref.trim()).trim()
  }
  // Keep both names on moves and both index/worktree changes, even if they cancel.
  const diff = (...args: string[]) =>
    git('diff', '--name-only', '--no-renames', '-z', ...args, '--')
  const names =
    (base === head ? '' : diff(base, head)) +
    diff('--cached', head) +
    diff() +
    git('ls-files', '--others', '--exclude-standard', '-z')
  return { base, files: [...new Set(names.split('\0').filter(Boolean))].sort() }
}

const source = /^packages\/(client|server|shared)\/src\//
const extension = /\.[cm]?[jt]sx?$/
const stem = (file: string) => file.replace(extension, '')
const testName = (file: string) =>
  path.basename(stem(file)).replace(/\.(test|spec)$/, '')

const sharedExports: Record<string, string> = shared.exports

function resolveImport(file: string, name: string) {
  if (name.startsWith('.')) return path.join(path.dirname(file), name)
  if (name.startsWith('@/'))
    return path.join(file.split('/src/')[0] ?? file, 'src', name.slice(2))
  if (name.startsWith(shared.name)) {
    const target = sharedExports['.' + name.slice(shared.name.length)]
    if (target) return path.join('packages/shared', target)
  }
  return undefined
}

// Read import metadata without transforming or executing the application.
function importers() {
  const graph = new Map<string, Set<string>>()
  for (const name of globSync(
    'packages/{client,server,shared}/src/**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}',
  )) {
    const file = name.replaceAll('\\', '/')
    const code = readFileSync(file, 'utf8')
    const { module, errors } = parseSync(file, code)
    if (errors[0]) throw Error(file + ': ' + errors[0].message)
    function link(specifier: string) {
      const target = resolveImport(file, specifier)
      if (!target) return
      const key = stem(target)
      const sources = graph.get(key) ?? new Set<string>()
      graph.set(key, sources.add(file))
    }
    for (const entry of module.staticImports)
      if (!entry.entries.length || entry.entries.some(e => !e.isType))
        link(entry.moduleRequest.value)
    for (const exp of module.staticExports)
      for (const e of exp.entries)
        if (e.moduleRequest && !e.isType) link(e.moduleRequest.value)
    for (const {
      moduleRequest: { start, end },
    } of module.dynamicImports) {
      const value = code.slice(start, end)
      if (/^(['"`])[^'"`$]+\1$/.test(value)) link(value.slice(1, -1))
    }
  }
  return graph
}

// Socket events and worker entry points don't have an import across the boundary.
const boundaries = [
  ['roomRequests', 'authHandler'],
  ['PlaybackController', 'syncHandler'],
  ['TransferSession', 'p2pHandler'],
  ['SourcePicker', 'sourceHandler'],
  ['ChatPanel', 'chatHandler', 'syncHandler'],
  ['subtitleTransfer', 'useSubtitle', 'syncHandler'],
  ['storage/worker', 'storageWorker', 'journal', 'recovery'],
  ['resumeDisk.worker', 'indexedStorage'],
  ['videoIdentity.worker', 'videoIdentity'],
]

// The client follows the feature directory. Include counterparts elsewhere.
const roomServer = edges.room?.server
if (!roomServer) throw Error('缺少房间服务端测试分组')
export const modules: Record<string, string[]> = {
  ...Object.fromEntries(
    Object.entries(edges).map(([name, edge]) => [
      name,
      [...(edge.client ?? []), ...(edge.server ?? [])].map(testName),
    ]),
  ),
  player: ['media', 'syncHandler', 'sourceHandler'],
  playback: ['media', 'syncHandler'],
  room: ['RoomPage', 'useAppStore', ...roomServer.map(testName)],
  transfer: ['p2pHandler'],
  subtitle: ['syncHandler'],
  chat: ['syncHandler'],
  admin: ['admin', 'adminLogin'],
  database: ['storageWorker', 'history', 'journal', 'recovery'],
  shared: ['sharedRules'],
  youtube: [],
  ui: [],
  utils: [],
}

function logic(file: string) {
  if (file.startsWith('packages/client/'))
    return /@vitest-environment\s+node\b/.test(
      readFileSync(file, 'utf8').split('\n', 1)[0] ?? '',
    )
  return /^(sharedRules|media|logger|authHandler|syncHandler|p2pHandler|sourceHandler)$/.test(
    testName(file),
  )
}

function advice(file: string) {
  if (file.endsWith('.css'))
    return '样式需按页面和视口复测，例如 pnpm test:e2e mobile-layout.spec.ts --list'
  if (file.startsWith('e2e/'))
    return '用 pnpm test:e2e 指定对应场景；性能和冒烟脚本按专项复测'
  if (file.endsWith('.md')) return '检查文档链接和命令示例'
  if (/^scripts\//.test(file))
    return '用 pnpm lint 检查脚本，再复测受影响的命令'
  if (
    !source.test(file) ||
    /\/src\/__tests__\/(setup|dom|streams)\./.test(file)
  )
    return '核对配置或公共环境的影响范围，按需交给 CI'
  return undefined
}

interface SelectionOptions {
  files?: string[]
  selectors?: string[]
  fast?: boolean
}

// Tests come from Vitest's own discovery. The graph only selects among them.
export function selectTests(
  tests: string[],
  { files = [], selectors = [], fast = false }: SelectionOptions = {},
) {
  const reasons = new Map<string, Set<string>>()
  const notes: string[] = []
  function add(file: string, reason: string) {
    const why = reasons.get(file) ?? new Set<string>()
    reasons.set(file, why.add(reason))
  }
  if (fast) {
    for (const file of tests) if (logic(file)) add(file, '快速逻辑')
  }

  for (const raw of selectors) {
    const name = path.normalize(raw.replaceAll('\\', '/'))
    const group = Object.hasOwn(modules, name) ? modules[name] : undefined
    const matches = tests.filter(file =>
      group
        ? file.includes('/' + name + '/') || group.includes(testName(file))
        : file === name || file.endsWith('/' + name),
    )
    if (!matches.length) throw Error('没有匹配模块或测试文件：' + name)
    if (!group && matches.length > 1)
      throw Error('文件名不唯一，请指定路径：' + matches.join('、'))
    for (const file of matches) add(file, name)
  }

  const hints = new Map<string, string[]>()
  let graph: ReturnType<typeof importers> | undefined
  for (const file of files) {
    if (tests.includes(file)) {
      add(file, '测试本身有改动')
      continue
    }
    const hint = advice(file)
    if (hint || !extension.test(file)) {
      const message = hint ?? '请核对资源的消费位置'
      const paths = hints.get(message) ?? []
      paths.push(file)
      hints.set(message, paths)
      continue
    }
    if (/\.(test|spec)\./.test(file)) {
      notes.push(file + ' · 测试已移除或未被发现，请核对替代用例')
      continue
    }
    graph ??= importers()
    const affected = new Set([file])
    for (const item of affected) {
      const key = stem(item)
      for (const importer of graph.get(key) ?? []) affected.add(importer)
      if (key.endsWith('/index'))
        for (const importer of graph.get(path.dirname(key)) ?? [])
          affected.add(importer)
    }
    const extra = boundaries
      .filter(group => group.some(part => stem(file).endsWith('/' + part)))
      .flat()
    let matched = false
    const testDir = file.startsWith('packages/server/')
      ? 'packages/server/src/__tests__/unit'
      : path.join(path.dirname(file), '__tests__')
    for (const test of tests) {
      if (
        path.dirname(test) === testDir &&
        testName(test) === path.basename(stem(file))
      )
        add(test, '同名 ' + file)
      else if (affected.has(test)) add(test, '依赖 ' + file)
      else if (extra.includes(testName(test))) add(test, '跨模块 ' + file)
      else continue
      matched = true
    }
    if (!matched) notes.push(file + ' · 未找到关联单测，请检查业务场景或补测')
  }
  for (const [message, paths] of hints) {
    const count = paths.length > 1 ? ' 等 ' + paths.length + ' 个文件' : ''
    notes.push(paths[0] + count + ' · ' + message)
  }
  return {
    selected: [...reasons].map(([file, why]) => ({ file, reasons: [...why] })),
    notes,
  }
}
