import assert from 'node:assert/strict'
import test from 'node:test'
import { checkEvents, hasAnchor } from './contracts.mjs'

const shared = `
  interface ServerToClientEvents { kicked: (reason:string)=>void }
  interface ClientToServerEvents { leave_room: ()=>void }
`
const client = "socket.on('kicked', close); socket.emit('leave_room')"
const server = "socket.on('leave_room', close); socket.emit('kicked', reason)"
function wire({ client, server, ...rest }) {
  return { ...rest, client: [{ source: client }], server: [{ source: server }] }
}
const protocol = '`leave_room` and `kicked`'

test('Engine.IO 握手失败是本地事件，同名的业务监听仍需检查', () => {
  const inputs = { shared, client, server, protocol }
  const listen = target =>
    checkEvents(
      wire({
        ...inputs,
        server: server + `; ${target}.on('connection_error', log)`,
      }),
    )
  assert.deepEqual(listen('io.engine'), [])
  assert.ok(listen('socket').some(error => error.includes('connection_error')))
})

test('双向协议检查忽略注释，故意漏声明、发送、监听或文档均失败', () => {
  const inputs = { shared, client, server, protocol }
  assert.deepEqual(checkEvents(wire(inputs)), [])
  for (const key of Object.keys(inputs)) {
    const partial = {
      ...inputs,
      [key]: '// ' + inputs[key].replaceAll('\n', ''),
    }
    if (key === 'protocol') partial.protocol = '`leave_room` and `kicked_old`'
    const errors = checkEvents(wire(partial))
    assert.ok(
      errors.some(e => e.includes('kicked')),
      key,
    )
  }
})

test('调研文档路径存在但锚点拼错也失败，不把代码块当成标题', () => {
  const markdown = '# 首页\n## YouTube 点播\n```\n## 已删除\n```'
  assert.ok(hasAnchor(markdown, 'youtube-点播'))
  assert.ok(!hasAnchor(markdown, '已删除'))
  assert.ok(!hasAnchor(markdown, 'youtube-点波'))
})

test('Worker 内部事件不属于 Socket 协议，同名 Socket 事件仍须声明', () => {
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
