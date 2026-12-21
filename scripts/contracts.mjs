import { parseSync, Visitor } from 'oxc-parser'

function parse(source, path = 'source.ts') {
  const { program, errors } = parseSync(path, source)
  if (errors.length) throw new SyntaxError(path + ': ' + errors[0].message)
  return program
}

function eventName(arg) {
  if (arg?.type === 'Literal' && typeof arg.value === 'string') return arg.value
  if (arg?.type === 'TemplateLiteral' && !arg.expressions.length)
    return arg.quasis[0].value.cooked
}

// Engine.IO、SQLite Worker 和 HLS 播放器的本地事件不属于房间协议。
function localListener(target, event) {
  if (
    target.type === 'Identifier' &&
    target.name === 'hls' &&
    event?.type === 'MemberExpression' &&
    !event.computed &&
    event.object.type === 'MemberExpression' &&
    !event.object.computed &&
    event.object.object.name === 'Hls' &&
    event.object.property.name === 'Events'
  )
    return true
  if (target.type === 'MemberExpression' && !target.computed)
    return ['worker', 'engine'].includes(target.property.name)
  return (
    target.type === 'TSNonNullExpression' &&
    target.expression.type === 'Identifier' &&
    target.expression.name === 'parentPort'
  )
}

function calls(files, errors) {
  let file
  const sent = new Map()
  const heard = new Set()
  const visitor = new Visitor({
    CallExpression(node) {
      const { callee } = node
      if (callee.type !== 'MemberExpression') return
      const method = callee.computed
        ? eventName(callee.property)
        : callee.property.name
      if (!['on', 'emit', 'emitWithAck'].includes(method)) return
      if (method === 'on' && localListener(callee.object, node.arguments[0]))
        return
      const name = eventName(node.arguments[0])
      if (name == null) {
        const line = file.source.slice(0, node.start).split('\n').length
        errors.push(
          `${file.path ?? 'source.ts'}:${line} ${method} 事件名请使用字符串字面量或无插值模板字符串`,
        )
        return
      }
      if (method === 'on') heard.add(name)
      else {
        if (!sent.has(name)) sent.set(name, new Set())
        sent.get(name).add(file.path ?? 'source.ts')
      }
    },
  })
  for (file of files) visitor.visit(parse(file.source, file.path))
  return { sent, heard }
}

export function checkEvents({
  shared,
  client,
  server,
  protocol,
  singleFileClientEvents = [],
}) {
  const declarations = parse(shared)
    .body.map(stmt =>
      stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt,
    )
    .filter(node => node?.type === 'TSInterfaceDeclaration')
  const errors = []
  const browser = calls(client, errors)
  const service = calls(server, errors)
  for (const name of singleFileClientEvents) {
    const files = browser.sent.get(name)
    if (!files) errors.push(`${name} 的单入口规则没有对应的客户端发送点`)
    else if (files.size > 1)
      errors.push(
        `${name} 应从一个客户端文件发送，实际来自 ${[...files].sort().join('、')}`,
      )
  }
  const documented = new Set(
    Array.from(
      protocol.matchAll(/`([a-z_]+)(?:\(.*?\))?`/g),
      match => match[1],
    ),
  )
  for (const [type, sent, heard] of [
    ['ServerToClientEvents', service.sent, browser.heard],
    ['ClientToServerEvents', browser.sent, service.heard],
  ]) {
    const declaration = declarations.find(node => node.id.name === type)
    const names = new Set(
      declaration?.body.body.map(({ key }) => key.name ?? key.value),
    )
    if (!names.size) errors.push('缺少事件声明 ' + type)
    for (const name of new Set([...names, ...sent.keys(), ...heard])) {
      if (
        ['connect', 'connection', 'disconnect', 'connect_error'].includes(name)
      )
        continue
      for (const [part, list] of [
        ['声明', names],
        ['发送', sent],
        ['监听', heard],
        ['协议文档', documented],
      ]) {
        if (!list.has(name)) errors.push(`${type} · ${name} 缺少${part}`)
      }
    }
  }
  return errors
}

export function hasAnchor(markdown, anchor) {
  const headings = markdown
    .replace(/^```[^\n]*\n[\s\S]*?^```/gm, '')
    .matchAll(/^#{1,6}\s+(.+)$/gm)
  for (const [, text] of headings) {
    const slug = text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_ -]/gu, '')
      .replaceAll(' ', '-')
    if (slug === anchor) return true
  }
  return false
}

export function checkProposals(files, board) {
  const errors = []
  const pending = new Map()
  for (const file of files) {
    const number = /^(\d{4})-[a-z0-9-]+\.md$/.exec(file)?.[1]
    if (!number)
      errors.push(
        `提案 ${file} 请用四位编号和英文短名，如 0005-transfer-resume.md`,
      )
    else if (pending.has(number))
      errors.push(`提案编号重复：${pending.get(number)}、${file}`)
    else pending.set(number, file)
  }

  for (const line of board.split('\n')) {
    if (!/^\|\s*\d/.test(line)) continue
    const [, number, title, progress, evidence] = line
      .split('|')
      .map(cell => cell.trim())
    const file = pending.get(number)
    if (!file || !title?.includes(`](${file})`)) {
      errors.push(`提案看板 ${number} 重复或链接与文件编号不符`)
      continue
    }
    pending.delete(number)
    if (!progress || !evidence)
      errors.push(`提案看板 ${number} 请分列填写开发进度和验收情况`)
  }
  for (const file of pending.values())
    errors.push(`请在 docs/proposals/README.md 登记 ${file}`)
  return errors
}

export function unreachableDocs(links) {
  const reached = new Set(['docs/README.md'])
  for (const page of reached) {
    for (const target of links.get(page) ?? []) reached.add(target)
  }
  return [...links.keys()].filter(page => !reached.has(page))
}
