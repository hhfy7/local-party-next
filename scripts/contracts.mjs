import ts from 'typescript'

function parse(source, path = 'source.ts') {
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest)
}

function calls(files) {
  const sent = new Set()
  const heard = new Set()
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const method = node.expression.name.text
      const target = node.expression.expression
      const arg = node.arguments[0]
      if (arg && ts.isStringLiteralLike(arg)) {
        if (method === 'emit' || method === 'emitWithAck') sent.add(arg.text)
        if (method === 'on') {
          // Engine.IO and the SQLite worker report local events outside the room protocol.
          const local =
            (ts.isPropertyAccessExpression(target) &&
              ['worker', 'engine'].includes(target.name.text)) ||
            (ts.isNonNullExpression(target) &&
              ts.isIdentifier(target.expression) &&
              target.expression.text === 'parentPort')
          if (!local) heard.add(arg.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  for (const { path, source } of files) visit(parse(source, path))
  return { sent, heard }
}

export function checkEvents({ shared, client, server, protocol }) {
  const declarations = parse(shared).statements.filter(
    ts.isInterfaceDeclaration,
  )
  const browser = calls(client)
  const service = calls(server)
  const documented = new Set(
    Array.from(
      protocol.matchAll(/`([a-z_]+)(?:\(.*?\))?`/g),
      match => match[1],
    ),
  )
  const errors = []
  for (const [type, sent, heard] of [
    ['ServerToClientEvents', service.sent, browser.heard],
    ['ClientToServerEvents', browser.sent, service.heard],
  ]) {
    const declaration = declarations.find(node => node.name.text === type)
    const names = new Set(declaration?.members.map(member => member.name.text))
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
