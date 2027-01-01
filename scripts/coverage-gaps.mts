import { readFileSync, statSync } from 'node:fs'
import { relative } from 'node:path'
import { parseArgs } from 'node:util'

const help = `pnpm test:gaps [选项] [coverage-final.json ...]
默认读取已有的前后端报告，不运行测试。也可指定 CI 的 client.json 和 server.json。
  --file 路径片段   只看匹配文件，展开每个未命中分支的行、列和类型
  --all             展开全部分支缺口
  --min-branches N  任一匹配报告的分支覆盖率低于 N% 时退出失败
  --help            显示用法
示例  pnpm test:gaps --file resumeStore.ts`

interface Position {
  line: number
  column?: number
}

interface CoverageFile {
  b: Record<string, number[]>
  branchMap: Record<
    string,
    {
      type: string
      loc: { start: Position }
      locations: { start: Partial<Position> }[]
    }
  >
  f: Record<string, number>
  fnMap: Record<string, { loc: { start: Position } }>
}

type Report = Record<string, CoverageFile>

function label(type: string, index: number) {
  switch (type) {
    case 'if':
      return index === 0 ? 'if 成立' : 'if 不成立'
    case 'cond-expr':
      return index === 0 ? '三元表达式真值分支' : '三元表达式假值分支'
    case 'binary-expr':
      return '逻辑表达式第 ' + (index + 1) + ' 项'
    case 'default-arg':
      return '参数默认值'
    case 'switch':
      return 'switch 第 ' + (index + 1) + ' 项'
    default:
      return type + ' 第 ' + (index + 1) + ' 项'
  }
}

// Istanbul counts outcomes, not lines. An implicit else can have no location.
export function gaps(report: Report, filter = '') {
  const files = []
  let branches = 0,
    missed = 0,
    matched = 0
  for (const [source, file] of Object.entries(report)) {
    const path = relative(process.cwd(), source)
    if (!path.includes(filter)) continue
    matched++
    const missing: { line: number; column: number; label: string }[] = []
    let total = 0
    for (const [key, hits] of Object.entries(file.b)) {
      const branch = file.branchMap[key]
      if (!branch) throw Error(`${path} 缺少分支记录 ${key}`)
      total += hits.length
      hits.forEach((hit, index) => {
        if (hit > 0) return
        const start = branch.locations[index]?.start
        const line = start?.line || branch.loc.start.line
        const column = start?.line ? start.column : branch.loc.start.column
        missing.push({
          line,
          column: (column ?? 0) + 1,
          label: label(branch.type, index),
        })
      })
    }
    const functions = Object.entries(file.f)
      .filter(([, hits]) => hits <= 0)
      .map(([id]) => {
        const fn = file.fnMap[id]
        if (!fn) throw Error(`${path} 缺少函数记录 ${id}`)
        return fn.loc.start.line
      })
    branches += total
    missed += missing.length
    if (missing.length || functions.length) {
      missing.sort((a, b) => a.line - b.line || a.column - b.column)
      files.push({ path, total, missing, functions })
    }
  }
  files.sort(
    (a, b) =>
      b.missing.length - a.missing.length ||
      b.functions.length - a.functions.length ||
      a.path.localeCompare(b.path),
  )
  return { matched, branches, missed, files }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      file: { type: 'string' },
      all: { type: 'boolean' },
      'min-branches': { type: 'string' },
    },
  })
  if (values.help) return console.log(help)
  const min = Number(values['min-branches'] ?? 0)
  if (
    !Number.isFinite(min) ||
    min < 0 ||
    min > 100 ||
    values['min-branches']?.trim() === ''
  )
    throw Error('分支覆盖率须为 0 至 100 的数字')
  const paths = positionals.length
    ? positionals
    : ['client', 'server'].map(
        name =>
          `packages/${name}/node_modules/.cache/coverage/coverage-final.json`,
      )
  let found = false
  for (const path of paths) {
    const reportTime = statSync(path, { throwIfNoEntry: false })?.mtimeMs
    if (reportTime === undefined)
      throw Error(
        `找不到 ${path}，请从 CI 的 Verify 下载覆盖率报告并指定 JSON 路径`,
      )
    const report: Report = JSON.parse(readFileSync(path, 'utf8'))
    if (!Object.keys(report).length) throw Error('报告没有源码记录 ' + path)
    const { matched, branches, missed, files } = gaps(report, values.file)
    if (!matched) continue
    found = true
    const stale = Object.keys(report).some(
      file =>
        (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) >
        reportTime,
    )
    // Match Istanbul's two-decimal truncation, including at a threshold.
    const percent = branches
      ? Math.floor((10000 * (branches - missed)) / branches) / 100
      : 0
    const summary = branches
      ? `命中 ${branches - missed}/${branches}（${percent.toFixed(2)}%），未命中 ${missed}`
      : '无可统计分支'
    console.log(`\n${path}  ${matched} 个文件  ${summary}`)
    if (stale) console.warn('报告中有源码已更新或缺失，请复测后再引用结果')
    if (values['min-branches'] !== undefined && (stale || percent < min)) {
      if (percent < min) console.error(`低于要求的 ${min}%`)
      process.exitCode = 1
    }
    for (const { path: file, total, missing, functions } of files) {
      const lines = [...new Set(missing.map(m => m.line))]
      const detail = values.file || values.all
      console.log(
        `  未命中 ${missing.length}/${total}  ${file}` +
          (!detail && lines.length ? '  分支行 ' + lines.join(',') : '') +
          (functions.length ? '  未调用函数行 ' + functions.join(',') : ''),
      )
      if (detail)
        for (const { line, column, label } of missing)
          console.log(`    ${file}:${line}:${column}  ${label}`)
    }
  }
  if (!found) throw Error('没有匹配的源码文件，请检查报告范围或 --file 路径')
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
