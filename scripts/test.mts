import { relative } from 'node:path'
import { parseArgs } from 'node:util'
import { changes, modules, selectTests } from './test-selection.mts'

const help = `pnpm test [模块或测试文件 ...] [-t 标题正则] [--list | --json]
  默认按 HEAD 以来的已暂存、未暂存和未跟踪改动选择单测
  --since <ref>  加上与指定版本的共同祖先到 HEAD 的改动
  --logic        快速逻辑组，独立于 Git
  模块或文件     可多选，替代 Git 选测。与 --logic、--since 互斥
  模块           ${Object.keys(modules).join(' / ')}
  --list         只列出选测理由和静态标题，参数化用例按模板显示
  --json         仅输出上述计划的 JSON（pnpm -s test --json）
  例：pnpm test roomRequests.test.ts -t '重复提交'
  浏览器场景用 pnpm test:e2e 文件 --grep 标题。全部单测和完整回归交给 CI。`

async function main() {
  const { values, positionals: selectors } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      since: { type: 'string' },
      logic: { type: 'boolean' },
      list: { type: 'boolean' },
      json: { type: 'boolean' },
      testNamePattern: { type: 'string', short: 't' },
    },
  })
  if (values.help) return console.log(help)
  const modes = [values.since !== undefined, values.logic, selectors.length > 0]
  if (modes.filter(Boolean).length > 1 || values.since === '')
    throw Error('请选择一种范围：--since <ref>、--logic 或模块/测试文件')
  const diff = values.logic || selectors.length ? null : changes(values.since)
  if (diff?.files.length === 0) {
    const notes = ['没有改动。可用 --since HEAD~1、指定模块或测试文件。']
    return console.log(
      values.json ? JSON.stringify({ diff, selected: [], notes }) : notes[0],
    )
  }
  const list = values.list || values.json
  const { createVitest } = await import('vitest/node')
  const ctx = await createVitest({
    projects: ['packages/client', 'packages/server'],
    watch: false,
    run: true,
    ...(values.testNamePattern && {
      testNamePattern: new RegExp(values.testNamePattern),
    }),
  })
  try {
    const specs = await ctx.globTestSpecifications()
    const pathOf = (spec: { moduleId: string }) =>
      relative(process.cwd(), spec.moduleId).replaceAll('\\', '/')
    const files = new Map(specs.map(spec => [pathOf(spec), spec]))
    const { selected: matches, notes } = selectTests([...files.keys()].sort(), {
      selectors,
      fast: values.logic ?? false,
      files: diff?.files ?? [],
    })
    const selected = matches.map(entry => ({
      ...entry,
      tests: [] as { name: string; line: number | undefined }[],
    }))
    const plan = selected.map(entry => {
      const spec = files.get(entry.file)
      if (!spec) throw Error('找不到选中的测试文件 ' + entry.file)
      return spec
    })
    if (list && plan.length) {
      for (const mod of await ctx.parseSpecifications(plan)) {
        if (mod.errors().length) throw mod.errors()[0]
        const entry = selected.find(item => item.file === pathOf(mod))
        if (!entry) throw Error('清单包含未选中的测试文件 ' + pathOf(mod))
        entry.tests = [...mod.children.allTests()]
          .filter(t => t.options.mode === 'run')
          .map(t => ({ name: t.fullName, line: t.location?.line }))
      }
    }
    if (!plan.length) notes.push('未选中单测，未执行 Vitest。')
    if (list && plan.length && !selected.some(item => item.tests.length))
      notes.push('没有匹配的静态标题。参数化用例请查标题模板中的固定文字。')
    if (values.json)
      return console.log(JSON.stringify({ diff, selected, notes }, null, 2))
    if (diff)
      console.log(
        '基准',
        diff.base.slice(0, 10),
        '· 改动',
        diff.files.length,
        '个文件',
      )
    if (plan.length) {
      const filter = values.testNamePattern
        ? ' · 标题 ' + values.testNamePattern
        : ''
      console.log('选中', plan.length, '个单测文件' + filter)
    }
    for (const note of notes) console.log('提示', note)
    for (const item of selected) {
      if (list && !item.tests.length && values.testNamePattern) continue
      console.log(item.file, '·', item.reasons.join('；'))
      for (const test of item.tests)
        console.log('  ', test.line ?? '-', test.name)
    }
    if (!plan.length) return
    if (list) return console.log('静态清单，参数化标题按模板显示，未执行测试。')
    await ctx.standalone()
    const { testModules, unhandledErrors } =
      await ctx.runTestSpecifications(plan)
    if (unhandledErrors.length || testModules.some(m => m.state() === 'failed'))
      process.exitCode = 1
    else if (!testModules.some(m => [...m.children.allTests('passed')].length))
      throw Error('未执行任何匹配的用例，请核对标题或范围')
  } finally {
    await ctx.close()
  }
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
