// Exercise the bundled server through its public interfaces. Capture only the
// logger output so the assertion cannot accidentally use a private lookup.
import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mock } from 'node:test'
import {
  connectRoom,
  type RoomSocket,
} from '../../packages/client/scripts/smoke-socket.mts'
import type { log } from '../../packages/server/src/logger.ts'
import type {
  CloseRecord,
  CloseRequest,
  Dashboard,
  HistoryPage,
  TransferResult,
} from '../../packages/shared/src/types.ts'
import { productionBundle } from '../fixtures/production-server.mts'

type Log = Parameters<typeof log>
type LogEntry = NonNullable<Log[1]> & { event: Log[0]; diagnosis?: Log[2] }

const { createPartyServer } = productionBundle()
const password = randomBytes(18).toString('hex')
const salt = randomBytes(16)
const hash =
  salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex')
const logs: LogEntry[] = []
const original = process.env
process.env = { ...original, LOG_LEVEL: 'debug', LP_TRUSTED_PROXY: '' }
const peers: RoomSocket[] = []
let server
try {
  for (const level of ['debug', 'info', 'warn', 'error'] as const)
    mock.method(console, level, (line: string) => {
      logs.push(JSON.parse(line))
    })
  server = await createPartyServer(undefined, ':memory:', hash)
  server.httpServer.listen(0, '127.0.0.1')
  await once(server.httpServer, 'listening')
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  let cookie = ''
  function admin(
    path: 'login',
    data: { password: string },
  ): Promise<{ ok: boolean }>
  function admin(path: 'close', data: CloseRequest): Promise<CloseRecord>
  function admin(path: `history?${string}`): Promise<HistoryPage>
  function admin(path: 'live' | `live?${string}`): Promise<Dashboard>
  async function admin(path: string, data?: object): Promise<unknown> {
    const res = await fetch(base + '/api/admin/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        cookie,
        Origin: base,
        'X-Local-Party': 'admin',
        'Content-Type': 'application/json',
      },
      ...(data && { body: JSON.stringify(data) }),
      signal: AbortSignal.timeout(5000),
    })
    assert.equal(res.status, 200)
    if (path === 'login') {
      const session = res.headers.get('set-cookie')?.split(';')[0]
      assert.ok(session)
      cookie = session
    }
    return res.json()
  }
  await admin('login', { password })
  async function liveRoom(number?: string) {
    const { rooms } = await admin(number ? `live?number=${number}` : 'live')
    assert.ok(rooms[0])
    return rooms[0]
  }
  async function enter(name: string, roomId?: string, confirm = true) {
    const socket = connectRoom(base, 5000)
    peers.push(socket)
    const requestId = 'private-request-' + name
    const input = {
      username: name,
      clientId: 'private-client-' + name,
      requestId,
    }
    const reply = roomId
      ? await socket.emitWithAck('join_room', { ...input, roomId })
      : await socket.emitWithAck('create_room', {
          ...input,
          roomName: '测试专场',
        })
    assert.equal(reply.success, true)
    if (confirm) {
      socket.emit('room_received', requestId, true)
      socket.emit('room_received', requestId, true)
    }
    // The response also proves the preceding receipt was processed.
    await socket.emitWithAck('measure_latency')
    return { socket, reply }
  }
  const { socket: host, reply } = await enter('房主')
  const { socket: guest } = await enter('观众', reply.roomId)
  const pending = await enter('临时观众', reply.roomId, false)
  const waiting = await liveRoom()
  assert.equal(waiting.online, 2)
  assert.equal(waiting.peak, 2)
  assert.equal(waiting.members.length, 3)
  assert.equal(waiting.members[2]?.confirmed, false)
  pending.socket.emit('leave_room', pending.reply.requestId)
  await pending.socket.emitWithAck('measure_latency')
  const file = {
    fileName: 'private-name.mp4',
    fileSize: 1024,
    fileHash: 'f'.repeat(64),
  }
  assert.deepEqual(
    await host.emitWithAck('publish_file', {
      file,
      revision: 0,
      requestId: reply.requestId,
    }),
    { success: true, revision: 1, changed: true },
  )
  const id = 'private-transfer'
  const receiverId = guest.id
  assert.ok(receiverId)
  const offer = (id: string) =>
    host.emitWithAck(
      'send_transfer_offer',
      {
        name: file.fileName,
        size: file.fileSize,
        type: 'video/mp4',
        sha256: file.fileHash,
      },
      1,
      [{ id, receiverId }],
    )
  assert.equal((await offer(id)).success, true)
  const room = await liveRoom()
  assert.equal(room.online, 2)
  assert.equal(room.peak, 2)
  const [task] = room.tasks
  assert.ok(task)
  assert.equal(room.sessionId, reply.instanceId)
  assert.match(task.taskId, /^[a-f0-9]{20}$/)
  assert.ok(!room.roomLogRef && !task.transferLogRef)
  const ends: TransferResult[] = [],
    sent: TransferResult[] = []
  host.on('transfer_ended', (_, outcome) => sent.push(outcome))
  guest.on('transfer_ended', (_, outcome) => ends.push(outcome))
  const failure = {
    status: 'failed',
    step: 'preparing',
    failure: 'quota',
    reason: '测试配额不足',
    details: '测试详情',
  } satisfies TransferResult
  guest.emit('end_transfer', id, failure)
  guest.emit('end_transfer', id, { status: 'cancelled' })
  await guest.emitWithAck('measure_latency')
  await host.emitWithAck('measure_latency')
  assert.equal(ends.length, 1)
  assert.deepEqual(sent, ends)
  const [end] = ends
  assert.equal(end?.status, 'failed')
  assert.match(end.details ?? '', new RegExp('任务编号 ' + task.taskId))
  // Push the failure out of the normal live list. A targeted query must
  // recover it without changing the order or contents of subsequent polls.
  for (let n = 0; n < 5; n++) {
    const next = id + n
    assert.equal((await offer(next)).success, true)
    host.emit('end_transfer', next, { status: 'cancelled' })
    await host.emitWithAck('measure_latency')
  }
  const after = await liveRoom()
  assert.ok(after.recentTasks)
  assert.equal(after.recentTasks.length, 5)
  assert.ok(after.recentTasks.every(t => t.status === 'cancelled'))
  const matched = await liveRoom(task.taskId)
  assert.ok(matched.recentTasks)
  assert.deepEqual(matched.recentTasks.slice(0, 5), after.recentTasks)
  assert.equal(matched.recentTasks[5]?.taskId, task.taskId)
  assert.equal(matched.recentTasks[5]?.diagnosis?.failureReason, failure.reason)
  assert.deepEqual((await liveRoom()).recentTasks, after.recentTasks)
  const command = {
    sessionId: room.sessionId,
    impact: after.impact,
    reason: 'support',
    operation: randomBytes(16).toString('hex'),
  } satisfies CloseRequest
  const closed = await admin('close', command)
  assert.equal(closed.result, 'closed')
  assert.deepEqual(await admin('close', command), closed)
  const page = await admin(`history?sessionId=${room.sessionId}`)
  assert.ok(page.selected)
  assert.equal(page.selected.sessionId, room.sessionId)
  assert.equal(page.tasks.length, 6)
  const stored = page.tasks.find(t => t.taskId === task.taskId)
  assert.ok(stored?.diagnosis)
  assert.equal(stored.diagnosis.failureReason, failure.reason)
  assert.equal(stored.diagnosis.failureDetails, failure.details)
  const found = await admin(
    `history?query=${task.taskId}&selected=${room.sessionId}`,
  )
  assert.equal(found.taskMatch, true)
  assert.deepEqual(found.tasks, [stored])
  const entries = (name: Log[0]) =>
    logs.filter(e => e.event === name && e.sessionId === room.sessionId)
  assert.equal(entries('room.created').length, 1)
  assert.equal(entries('room.joined').length, 1)
  assert.equal(entries('room.left').length, 1)
  const [left] = entries('room.left')
  assert.ok(left)
  assert.equal(left.confirmed, false)
  assert.equal(left.departure, 'leave')
  assert.equal(left.members, 2)
  assert.equal(page.selected.peak, 2)
  assert.equal(page.events.filter(e => e.kind === 'joined').length, 1)
  assert.equal(
    page.events.filter(
      e =>
        e.kind === 'unconfirmed' &&
        e.departure === left.departure &&
        e.member === pending.reply.alias,
    ).length,
    1,
  )
  assert.equal(entries('admin.room_closed').length, 1)
  assert.equal(entries('transfer.failed').length, 1)
  assert.equal(entries('transfer.ended').length, 5)
  assert.ok(entries('transfer.ended').every(e => e.taskId !== task.taskId))
  const [logged] = entries('transfer.failed')
  assert.ok(logged)
  assert.equal(logged.taskId, task.taskId)
  assert.deepEqual(logged.diagnosis, stored.diagnosis)
  assert.equal(logged.roomName, '测试专场')
  assert.equal(logged.roomCode, reply.roomId)
  assert.equal(logged.senderName, '房主')
  assert.equal(logged.receiverName, '观众')
  assert.equal(stored.receiverName, logged.receiverName)
  assert.equal(page.selected.roomCode, logged.roomCode)
  assert.equal(logged.side, 'receiver')
  assert.equal(stored.side, logged.side)
  for (const field of ['status', 'step', 'failure'] as const) {
    assert.equal(end[field], failure[field])
    assert.equal(logged[field], failure[field])
    assert.equal(stored[field], failure[field])
  }
  assert.equal(
    page.events.filter(e => e.kind === 'failed' && e.taskId === task.taskId)
      .length,
    1,
  )
  assert.deepEqual(
    page.events.map(e => e.kind),
    [...after.events.map(e => e.kind), 'admin'],
  )
  assert.ok(host.id && pending.socket.id)
  for (const secret of [
    'private-',
    file.fileHash,
    password,
    reply.resumeToken,
    host.id,
    receiverId,
    pending.socket.id,
  ])
    assert.ok(!JSON.stringify([logs, page]).includes(secret))
  assert.ok(!JSON.stringify(logs).includes(command.operation))
} finally {
  for (const socket of peers) socket.disconnect()
  await server?.close()
  mock.restoreAll()
  process.env = original
}
console.log('Socket, admin, SQLite and named log correlation verified')
