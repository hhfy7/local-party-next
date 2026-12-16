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

// Engine.IO 和 SQLite Worker 的本地事件不属于房间协议。
function localListener(target) {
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
  const sent = new Set()
  const heard = new Set()
  const visitor = new Visitor({
    CallExpression(node) {
      const { callee } = node
      if (callee.type !== 'MemberExpression') return
      const method = callee.computed
        ? eventName(callee.property)
        : callee.property.name
      if (!['on', 'emit', 'emitWithAck'].includes(method)) return
      if (method === 'on' && localListener(callee.object)) return
      const name = eventName(node.arguments[0])
      if (name == null) {
        const line = file.source.slice(0, node.start).split('\n').length
        errors.push(
          `${file.path ?? 'source.ts'}:${line} ${method} 事件名请使用字符串字面量或无插值模板字符串`,
        )
        return
      }
      if (method === 'on') heard.add(name)
      else sent.add(name)
    },
  })
  for (file of files) visitor.visit(parse(file.source, file.path))
  return { sent, heard }
}

export function checkEvents({ shared, client, server, protocol }) {
  const declarations = parse(shared)
    .body.map(stmt =>
      stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt,
    )
    .filter(node => node?.type === 'TSInterfaceDeclaration')
  const errors = []
  const browser = calls(client, errors)
  const service = calls(server, errors)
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
    for (const name of new Set([...names, ...sent, ...heard])) {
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
