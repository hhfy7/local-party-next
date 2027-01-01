import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { globSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const root = resolve(import.meta.dirname, '..')
const help = `node scripts/lsp.mts symbols 文件 [关键词]
node scripts/lsp.mts def|refs|hover|callers|callees 文件 符号名
node scripts/lsp.mts def|refs|hover|callers|callees 文件:行:列

symbols 默认列出大纲，带关键词可搜成员、导入和局部符号。
按名查询支持 symbols 能找到的限定名，如 User.id、PlaybackClock.start。
查使用处或未列出的内联类型字段时用 文件:行:列，行列从 1 开始，列按 UTF-16 计算。
refs 含声明。callers / callees 只显示一层静态调用，@ 后是调用方文件中的行号。
字符串事件名或经回调、store 转发的调用可能需要结合 rg 和源码追踪。
默认最多 30 条，--limit N 调整。--deps 包含 node_modules 中的被调用方。

node scripts/lsp.mts callers packages/shared/src/types.ts canTransferHostTo
node scripts/lsp.mts def packages/client/src/main.tsx initializeTheme`

const commands = [
  'symbols',
  'def',
  'refs',
  'hover',
  'callers',
  'callees',
] as const
interface Options {
  command: (typeof commands)[number]
  uri: string
  position: Position | undefined
  name: string | undefined
  limit: number
  deps: boolean
}

interface Position {
  line: number
  character: number
}
interface Range {
  start: Position
  end: Position
}
interface Location {
  uri: string
  range: Range
}
interface DocumentSymbol {
  name: string
  kind: number
  range: Range
  selectionRange: Range
  children?: DocumentSymbol[]
}
interface OutlineEntry {
  name: string
  label: string
  start: Position
  visible: boolean
  end: number
}

type CallItem = Location &
  Pick<DocumentSymbol, 'name' | 'kind' | 'selectionRange'>
interface Results {
  initialize: unknown
  shutdown: null
  'textDocument/documentSymbol': DocumentSymbol[]
  'textDocument/hover': { contents: { value: string } }
  'textDocument/definition': Location[]
  'textDocument/references': Location[]
  'textDocument/prepareCallHierarchy': CallItem[]
  'callHierarchy/incomingCalls': { from: CallItem; fromRanges: Range[] }[]
  'callHierarchy/outgoingCalls': { to: CallItem; fromRanges: Range[] }[]
}

interface Message {
  id?: string | number
  method?: string
  params?: object
  error?: { code: number; message: string }
  result?: unknown
}

type Request = <M extends keyof Results>(
  method: M,
  params?: object,
) => Promise<Results[M] | null>

// Content-Length 按字节计算，一次读取可能跨帧或截断多字节字符。
async function* messages(
  stream: AsyncIterable<Uint8Array>,
): AsyncGenerator<Message, void> {
  let buffer = Buffer.alloc(0)
  for await (const chunk of stream) {
    buffer = Buffer.concat([buffer, chunk])
    while (true) {
      const split = buffer.indexOf('\r\n\r\n')
      if (split < 0) break
      const header = buffer.toString('ascii', 0, split)
      const size = Number(header.match(/Content-Length: (\d+)/i)?.[1])
      if (!Number.isInteger(size)) throw new Error('LSP 响应头无效')
      const end = split + 4 + size
      if (buffer.length < end) break
      yield JSON.parse(buffer.toString('utf8', split + 4, end))
      buffer = buffer.subarray(end)
    }
  }
}

async function run(options: Options) {
  const child = spawn(
    process.execPath,
    ['node_modules/typescript/bin/tsc', '--lsp', '--stdio'],
    {
      cwd: root,
      timeout: 15000,
      killSignal: 'SIGKILL',
    },
  )
  let stderr = ''
  child.stderr.on('data', data => {
    stderr += data
  })
  child.stdin.on('error', error => child.stdout.destroy(error))
  await once(child, 'spawn')
  const reader = messages(child.stdout)
  function send(message: Message) {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message })
    child.stdin.write(
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    )
  }

  // 串行查询。只读快照无需监听磁盘变化，但要回应服务端的注册请求。
  let id = 0
  async function request<M extends keyof Results>(method: M, params?: object) {
    send({ id: ++id, method, ...(params && { params }) })
    while (true) {
      const { value: msg, done } = await reader.next()
      if (done)
        throw new Error(
          child.killed ? 'LSP 查询超时' : stderr.trim() || 'LSP 提前退出',
        )
      if (msg.id == null) continue
      if (msg.method) {
        if (
          ['client/registerCapability', 'client/unregisterCapability'].includes(
            msg.method,
          )
        ) {
          send({ id: msg.id, result: null })
        } else {
          send({ id: msg.id, error: { code: -32601, message: msg.method } })
        }
        continue
      }
      if (msg.id !== id) throw new Error('LSP 响应编号不匹配')
      if (msg.error) throw new Error(`${method}: ${msg.error.message}`)
      // 串行请求已核对编号，按对应方法解读 TypeScript 服务端的响应。
      return msg.result as Results[M] | null
    }
  }

  try {
    await request('initialize', {
      processId: process.pid,
      rootUri: pathToFileURL(root).href,
      capabilities: {
        workspace: { didChangeWatchedFiles: { dynamicRegistration: true } },
        textDocument: {
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
        },
      },
    })
    send({ method: 'initialized', params: {} })
    function open(uri: string) {
      const text = readFileSync(fileURLToPath(uri), 'utf8')
      const languageId = uri.endsWith('.tsx') ? 'typescriptreact' : 'typescript'
      send({
        method: 'textDocument/didOpen',
        params: { textDocument: { uri, text, languageId, version: 1 } },
      })
    }
    const result = await query(request, open, options)
    await request('shutdown')
    return result
  } finally {
    child.stdin.end()
    await reader.return()
  }
}

const pathOf = (uri: string) => relative(root, fileURLToPath(uri))
const at = (pos: Position) => `${pos.line + 1}:${pos.character + 1}`
const location = (uri: string, pos: Position) => `${pathOf(uri)}:${at(pos)}`

function outline(symbols: DocumentSymbol[], parent = ''): OutlineEntry[] {
  return symbols.flatMap(({ name, kind, range, selectionRange, children }) => {
    const label = parent + name.replace(/\s+/g, ' ')
    const { start, end } = selectionRange
    // TS 把导入名、局部变量和匿名回调也列为符号。按名搜索时保留完整列表。
    const visible =
      at(start) !== at(end) &&
      (parent
        ? [6, 9, 12].includes(kind) // 方法、构造函数、函数
        : kind !== 13 || at(range.end) !== at(end))
    return [
      { name, label, start, visible, end: range.end.line },
      ...outline(children ?? [], label + '.'),
    ]
  })
}

function formatSymbol({ label, start, end }: OutlineEntry) {
  return `${at(start)}${end > start.line ? '-' + (end + 1) : ''} ${label}`
}

function snippet({ uri, range: { start } }: Location) {
  const line = readFileSync(fileURLToPath(uri), 'utf8').split(/\r?\n/)[
    start.line
  ]
  if (line === undefined)
    throw new Error(`LSP 行号超出文件范围 ${location(uri, start)}`)
  if (line.length <= 140) return `${location(uri, start)} ${line.trim()}`
  const offset = Math.max(0, start.character - 60)
  const text = line.slice(offset, offset + 140).trim()
  return `${location(uri, start)} ${offset ? '…' : ''}${text}${line.length > offset + 140 ? '…' : ''}`
}

function compare(a: Location, b: Location) {
  const test = (path: string) =>
    /\/__tests__\/|\.(test|spec)\.[cm]?tsx?$/.test(path)
  return (
    Number(test(a.uri)) - Number(test(b.uri)) ||
    a.uri.localeCompare(b.uri) ||
    a.range.start.line - b.range.start.line ||
    a.range.start.character - b.range.start.character
  )
}

// 根项目不一定能解析各包的路径别名。打开一份源码，让 TS 加载该包的 tsconfig。
function packageSources() {
  return globSync('packages/*/tsconfig.json', { cwd: root }).map(config => {
    const cwd = resolve(root, dirname(config))
    const [source] = globSync('src/**/*.{ts,tsx,mts,cts}', {
      cwd,
      exclude: ['**/__tests__/**', '**/*.{d,test,spec}.{ts,tsx,mts,cts}'],
    })
    if (!source)
      throw new Error(`${config} 对应的 src 下找不到 TypeScript 源码`)
    return pathToFileURL(resolve(cwd, source)).href
  })
}

async function query(
  request: Request,
  open: (uri: string) => void,
  { command, uri, position, name, limit, deps }: Options,
) {
  function render<T>(rows: T[], format: (row: T) => string, note?: string) {
    const lines = rows.slice(0, limit).map(format)
    if (rows.length > limit)
      lines.push(`… 共 ${rows.length} 条，可用 --limit ${rows.length} 查看全部`)
    if (note) lines.push(note)
    return lines.join('\n') || '无结果'
  }
  open(uri)
  const textDocument = { uri }
  if (!position) {
    const symbols = outline(
      (await request('textDocument/documentSymbol', { textDocument })) ?? [],
    )
    if (command === 'symbols') {
      const matches = symbols.filter(s =>
        name ? s.label.toLowerCase().includes(name.toLowerCase()) : s.visible,
      )
      return render(matches, formatSymbol)
    }
    const matches = symbols.filter(s => s.name === name || s.label === name)
    if (!matches[0])
      throw new Error(
        `符号列表中没有 ${name}，请用 symbols 查看名称或用 文件:行:列 定位`,
      )
    if (matches.length > 1) {
      const choices = render(
        matches,
        s => `${location(uri, s.start)} ${s.label}`,
      )
      throw new Error(`同名符号，请指定位置或限定名\n${choices}`)
    }
    position = matches[0].start
  }

  const params = { textDocument, position }
  if (command === 'hover') {
    const hover = await request('textDocument/hover', params)
    return render(hover?.contents.value.split('\n') ?? [], String)
  }
  const defs = (await request('textDocument/definition', params)) ?? []
  if (command === 'def') return render(defs.sort(compare), snippet)

  const targets = new Set(defs.map(d => d.uri))
  if (command === 'refs' || command === 'callers') {
    for (const source of packageSources()) targets.add(source)
  }
  for (const target of targets) {
    if (target !== uri && !target.includes('/node_modules/')) open(target)
  }
  if (command === 'refs') {
    const refs = await request('textDocument/references', {
      ...params,
      context: { includeDeclaration: true },
    })
    return render((refs ?? []).sort(compare), snippet)
  }

  // 导入名本身不一定能准备调用层级，优先在唯一的定义位置查询。
  const target =
    defs.length === 1 && defs[0]
      ? { textDocument: { uri: defs[0].uri }, position: defs[0].range.start }
      : params
  const items = await request('textDocument/prepareCallHierarchy', target)
  if (!items?.length)
    throw new Error('该位置没有可用的调用层级，请用 refs 查看引用')
  const incoming = command === 'callers'
  const rows = []
  let hidden = 0
  for (const item of items) {
    const calls = await request(
      incoming ? 'callHierarchy/incomingCalls' : 'callHierarchy/outgoingCalls',
      { item },
    )
    for (const call of calls ?? []) {
      if (!deps && 'to' in call && call.to.uri.includes('/node_modules/')) {
        hidden++
        continue
      }
      const symbol = 'from' in call ? call.from : call.to
      const lines = new Set(call.fromRanges.map(r => r.start.line + 1))
      const label = symbol.kind === 2 ? '<module>' : symbol.name
      rows.push({
        ...symbol,
        text: `${location(symbol.uri, symbol.selectionRange.start)} ${label} @${[...lines].join(',')}`,
      })
    }
  }
  return render(
    rows.sort(compare),
    row => row.text,
    hidden ? `… 隐藏 ${hidden} 项依赖调用，使用 --deps 查看` : undefined,
  )
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      deps: { type: 'boolean' },
      limit: { type: 'string', default: '30' },
    },
  })
  if (values.help || !positionals.length) return console.log(help)
  const [action, target, name] = positionals
  const command = commands.find(c => c === action)
  const limit = Number(values.limit)
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error('--limit 需要正整数')
  const match = target?.match(/^(.+):(\d+):(\d+)$/)
  if (
    !command ||
    !target ||
    positionals.length > 3 ||
    (command === 'symbols' ? match : Boolean(match) === Boolean(name))
  )
    throw new Error(help)
  const file = resolve(match?.[1] ?? target)
  if (!/\.(?:[cm]?ts|tsx)$/.test(file))
    throw new Error('请指定 TypeScript 文件')
  let position
  if (match) {
    const line = Number(match[2]) - 1
    const character = Number(match[3]) - 1
    const text = readFileSync(file, 'utf8').split(/\r?\n/)[line]
    if (!text || character < 0 || character >= text.length)
      throw new Error('行列超出文件范围，行列从 1 开始')
    position = { line, character }
  }
  const uri = pathToFileURL(file).href
  console.log(
    await run({ command, uri, position, name, limit, deps: !!values.deps }),
  )
}

try {
  await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
