import assert from 'node:assert/strict'
import test from 'node:test'
import {
  checkEvents,
  hasAnchor,
  checkProposals,
  unreachableDocs,
} from './contracts.mts'

const shared = `
  interface ServerToClientEvents { kicked: (reason:string)=>void }
  interface ClientToServerEvents { leave_room: ()=>void }
`
const client = "socket.on('kicked', close); socket.emit('leave_room')"
const server = "socket.on('leave_room', close); socket.emit('kicked', reason)"
function wire({
  client,
  server,
  ...rest
}: {
  client: string
  server: string
  shared: string
  protocol: string
}): Parameters<typeof checkEvents>[0] {
  return { ...rest, client: [{ source: client }], server: [{ source: server }] }
}
const protocol = '`leave_room` and `kicked`'

await test('Engine.IO 握手失败是本地事件，同名的业务监听仍需检查', () => {
  const inputs = { shared, client, server, protocol }
  const listen = (target: string) =>
    checkEvents(
      wire({
        ...inputs,
        server: server + `; ${target}.on('connection_error', log)`,
      }),
    )
  assert.deepEqual(listen('io.engine'), [])
  assert.ok(listen('socket').some(error => error.includes('connection_error')))
})

await test('双向协议检查忽略注释，故意漏声明、发送、监听或文档均失败', () => {
  const inputs = { shared, client, server, protocol }
  assert.deepEqual(checkEvents(wire(inputs)), [])
  for (const [key, source] of Object.entries(inputs)) {
    const partial = {
      ...inputs,
      [key]: '// ' + source.replaceAll('\n', ''),
    }
    if (key === 'protocol') partial.protocol = '`leave_room` and `kicked_old`'
    const errors = checkEvents(wire(partial))
    assert.ok(
      errors.some(e => e.includes('kicked')),
      key,
    )
  }
})

await test('协议检查识别带引号的事件名，拒绝没有具体事件名的索引签名', () => {
  const input = wire({
    shared: shared.replace('leave_room:', "'leave_room':"),
    client,
    server,
    protocol,
  })
  assert.deepEqual(checkEvents(input), [])
  input.shared = input.shared.replace("'leave_room':", '[name: string]:')
  assert.ok(checkEvents(input).some(error => error.includes('事件声明请使用')))
})

await test('调研文档路径存在但锚点拼错也失败，不把代码块当成标题', () => {
  const markdown = '# 首页\n## YouTube 点播\n```\n## 已删除\n```'
  assert.ok(hasAnchor(markdown, 'youtube-点播'))
  assert.ok(!hasAnchor(markdown, '已删除'))
  assert.ok(!hasAnchor(markdown, 'youtube-点波'))
})

await test('Worker 内部事件不属于 Socket 协议，同名 Socket 事件仍须声明', () => {
  const listeners =
    server +
    "; this.worker.on('message', handler); parentPort!.on('exit', handler)"
  const input = { shared, client, server: listeners, protocol }
  assert.deepEqual(checkEvents(wire(input)), [])
  assert.ok(
    checkEvents(
      wire({ ...input, server: listeners + "; socket.on('message', handler)" }),
    ).some(problem => problem.includes('message')),
  )
})

await test('导出的接口、TSX 可选调用和静态模板事件名参与双向检查', () => {
  const input = {
    shared: shared.replaceAll('interface ', 'export interface '),
    client: [
      {
        path: 'view.tsx',
        source:
          "socket.on('kicked', close); <button onClick={() => socket?.emitWithAck(`leave_room`)} />",
      },
    ],
    server: [{ source: server }],
    protocol,
  }
  assert.deepEqual(checkEvents(input), [])
  assert.ok(input.client[0])
  input.client[0].source = 'socket.emit(`leave_${action}`)'
  assert.ok(
    checkEvents(input).some(error => error.includes('leave_room 缺少发送')),
  )
})

await test('解析失败时指出源文件，避免用不完整的语法树检查协议', () => {
  const input = wire({ shared, client, server, protocol })
  input.client = [{ path: 'broken.ts', source: 'const x = ;' }]
  assert.throws(() => checkEvents(input), /broken\.ts/)
})

await test('已有完整声明和静态调用时，额外的动态事件也不能绕过检查', () => {
  for (const call of [
    'socket.on(event, handler)',
    'socket.emit(`leave_${action}`)',
    'socket?.emitWithAck(name)',
    'socket["emit"](name)',
  ]) {
    const input = wire({ shared, client, server, protocol })
    input.client.push({ path: 'room.ts', source: '\n' + call })
    assert.ok(
      checkEvents(input).some(
        error => error.includes('room.ts:2') && error.includes('字符串字面量'),
      ),
      call,
    )
  }
})

await test('指定事件可在同一文件内多次发送，第二个文件或失效的规则需要复核', () => {
  const input = {
    ...wire({ shared, client, server, protocol }),
    client: [
      { path: 'room.ts', source: client + "; socket.emit('leave_room')" },
    ],
    singleFileClientEvents: ['leave_room'],
  }
  assert.deepEqual(checkEvents(input), [])
  input.client.push({
    path: 'card.tsx',
    source: "socket?.emitWithAck('leave_room')",
  })
  assert.deepEqual(checkEvents(input), [
    'leave_room 应从一个客户端文件发送，实际来自 card.tsx、room.ts',
  ])
  assert.deepEqual(checkEvents({ ...input, singleFileClientEvents: [] }), [])
  assert.deepEqual(checkEvents({ ...input, singleFileClientEvents: ['old'] }), [
    'old 的单入口规则没有对应的客户端发送点',
  ])
})

await test('提案编号唯一，看板开发和验收分开，链接指向对应提案', () => {
  const file = '0005-transfer-resume.md'
  const row =
    '| 0005 | [断点续传](0005-transfer-resume.md) | 开发中 | 原网络待复测 |'
  const check = (text: string, files = [file]) => checkProposals(files, text)
  assert.deepEqual(check(row), [])
  for (const invalid of [
    '',
    row + '\n' + row,
    row.replace('0005 |', '0006 |'),
    row.replace('开发中', ''),
    row.replace('原网络待复测', ''),
    row.replace('transfer-resume', 'other'),
  ]) {
    assert.ok(check(invalid).length, invalid)
  }
  assert.ok(check(row, [file, '0005-other.md']).some(e => e.includes('重复')))
})

await test('从任务入口能经索引找到正文，孤立页面互链仍算缺少入口', () => {
  const links = new Map([
    ['docs/README.md', ['research/README.md']],
    ['research/README.md', ['research/player.md']],
    ['research/player.md', ['docs/README.md', 'fixture.json']],
    ['docs/a.md', ['docs/b.md']],
    ['docs/b.md', ['docs/a.md']],
  ])
  assert.deepEqual(unreachableDocs(links), ['docs/a.md', 'docs/b.md'])
})
