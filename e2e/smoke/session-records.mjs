// Exercise the bundled server through its public interfaces. Capture only the
// logger output so the assertion cannot accidentally use a private lookup.
import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mock } from 'node:test'
import { root } from '../fixtures/production-server.mjs'

const { io } = createRequire(join(root, 'packages/client/package.json'))(
  'socket.io-client',
)
const { createPartyServer } = createRequire(import.meta.url)(
  join(root, 'packages/server/dist/app.cjs'),
)
const password = randomBytes(18).toString('hex')
const salt = randomBytes(16)
const hash =
  salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex')
const logs = []
const original = process.env
process.env = { ...original, LOG_LEVEL: 'debug', LP_ADMIN_TRUSTED_PROXY: '' }
const peers = []
let server
try {
  for (const level of ['debug', 'info', 'warn', 'error'])
    mock.method(console, level, line => logs.push(JSON.parse(line)))
  server = await createPartyServer(undefined, ':memory:', hash)
  server.httpServer.listen(0, '127.0.0.1')
  await once(server.httpServer, 'listening')
  const base = 'http://127.0.0.1:' + server.httpServer.address().port
  let cookie = ''
  async function admin(path, data) {
    const res = await fetch(base + '/api/admin/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        cookie,
        Origin: base,
        'X-Local-Party': 'admin',
        'Content-Type': 'application/json',
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(5000),
    })
    assert.equal(res.status, 200)
    if (path === 'login') cookie = res.headers.get('set-cookie').split(';')[0]
    return res.json()
  }
  await admin('login', { password })
  async function enter(name, roomId, confirm = true) {
    const socket = io(base, {
      transports: ['websocket'],
      reconnection: false,
      ackTimeout: 5000,
    })
    peers.push(socket)
    socket.on('confirm_room', (_id, answer) => answer(true))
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
  const [waiting] = (await admin('live')).rooms
  assert.equal(waiting.online, 2)
  assert.equal(waiting.peak, 2)
  assert.equal(waiting.members.length, 3)
  assert.equal(waiting.members[2].confirmed, false)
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
  const offered = await host.emitWithAck(
    'send_transfer_offer',
    {
      name: file.fileName,
      size: file.fileSize,
      type: 'video/mp4',
      sha256: file.fileHash,
    },
    1,
    [{ id, receiverId: guest.id }],
  )
  assert.equal(offered.success, true)
  const [room] = (await admin('live')).rooms
  assert.equal(room.online, 2)
  assert.equal(room.peak, 2)
  const [task] = room.tasks
  assert.match(room.roomLogRef, /^[a-f0-9]{12}$/)
  assert.match(task.transferLogRef, /^[a-f0-9]{12}$/)
  const ends = [],
    sent = []
  host.on('transfer_ended', (_, outcome) => sent.push(outcome))
  guest.on('transfer_ended', (_, outcome) => ends.push(outcome))
  const failure = {
    status: 'failed',
    step: 'preparing',
    failure: 'quota',
    reason: 'private-reason',
    details: 'private-details',
  }
  guest.emit('end_transfer', id, failure)
  guest.emit('end_transfer', id, { status: 'cancelled' })
  await guest.emitWithAck('measure_latency')
  await host.emitWithAck('measure_latency')
  assert.equal(ends.length, 1)
  assert.deepEqual(sent, ends)
  const [after] = (await admin('live')).rooms
  const command = {
    sessionId: room.sessionId,
    impact: after.impact,
    reason: 'support',
    operation: randomBytes(16).toString('hex'),
  }
  const closed = await admin('close', command)
  assert.equal(closed.result, 'closed')
  assert.deepEqual(await admin('close', command), closed)
  const page = await admin('history?sessionId=' + room.sessionId)
  assert.equal(page.selected.roomLogRef, room.roomLogRef)
  assert.equal(page.tasks.length, 1)
  const [stored] = page.tasks
  assert.equal(stored.taskId, task.taskId)
  assert.equal(stored.transferLogRef, task.transferLogRef)
  const entries = name =>
    logs.filter(e => e.event === name && e.room === room.roomLogRef)
  assert.equal(entries('room.created').length, 1)
  assert.equal(entries('room.joined').length, 1)
  assert.equal(entries('room.left').length, 1)
  const [left] = entries('room.left')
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
  assert.equal(entries('transfer.ended').length, 0)
  const [logged] = entries('transfer.failed')
  assert.equal(logged.transfer, task.transferLogRef)
  assert.equal(logged.roomName, '测试专场')
  assert.equal(logged.roomCode, reply.roomId)
  assert.equal(logged.senderName, '房主')
  assert.equal(logged.receiverName, '观众')
  assert.equal(stored.receiverName, logged.receiverName)
  assert.equal(page.selected.roomCode, logged.roomCode)
  assert.equal(logged.side, 'receiver')
  assert.equal(stored.side, logged.side)
  for (const field of ['status', 'step', 'failure']) {
    assert.equal(ends[0][field], failure[field])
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
  for (const secret of [
    'private-',
    file.fileHash,
    password,
    reply.resumeToken,
    host.id,
    guest.id,
    pending.socket.id,
  ])
    assert.ok(!JSON.stringify([logs, page]).includes(secret))
  for (const secret of [room.sessionId, task.taskId, command.operation])
    assert.ok(!JSON.stringify(logs).includes(secret))
} finally {
  for (const socket of peers) socket.disconnect()
  await server?.close()
  mock.restoreAll()
  process.env = original
}
console.log('Socket, admin, SQLite and named log correlation verified')
