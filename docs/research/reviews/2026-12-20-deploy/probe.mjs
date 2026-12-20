// Run from the repository root after building the server. Only use a fresh database.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'

const { io } = createRequire(resolve('packages/client/package.json'))(
  'socket.io-client',
)
const crash = process.argv.includes('--crash')
const dir = await mkdtemp(join(tmpdir(), 'party-restart-'))
const file = join(dir, 'test.sqlite')
const peers = []
const servers = []
function launch(port = 0) {
  const child = spawn(
    process.execPath,
    [resolve('packages/server/dist/app.cjs')],
    {
      cwd: dir,
      env: { LP_DATABASE: file, LP_TEST_LOOPBACK: '1', PORT: String(port) },
      timeout: 15000,
    },
  )
  const exit = once(child, 'close')
  servers.push({ child, exit })
  child.stderr.setEncoding('utf8')
  let errors = ''
  child.stderr.on('data', chunk => (errors += chunk))
  const listening = (async () => {
    for await (const line of createInterface({ input: child.stdout })) {
      const log = JSON.parse(line)
      if (log.event === 'server.listening') return log.port
    }
    await exit
    throw Error(errors)
  })()
  return {
    listening,
    async stop(abrupt = false) {
      child.kill(abrupt ? 'SIGKILL' : 'SIGTERM')
      assert.deepEqual(await exit, abrupt ? [null, 'SIGKILL'] : [0, null])
    },
  }
}

function connect(base) {
  const peer = io(base, {
    transports: ['websocket'],
    reconnection: false,
    ackTimeout: 3000,
  })
  peer.on('confirm_room', (_, answer) => answer(true))
  peers.push(peer)
  return peer
}

async function enter(peer, username, extra = {}) {
  const requestId = crypto.randomUUID()
  const input = {
    requestId,
    username,
    clientId: 'device-' + username,
    ...extra,
  }
  const reply = extra.roomId
    ? await peer.emitWithAck('join_room', input)
    : await peer.emitWithAck('create_room', {
        ...input,
        roomName: '临时测试房',
      })
  if (reply.success) {
    peer.emit('room_received', requestId, true)
    await peer.emitWithAck('measure_latency')
  }
  return reply
}

try {
  const first = launch()
  const port = await first.listening
  const base = 'http://127.0.0.1:' + port
  const health = async () => (await fetch(base + '/health')).json()
  const maintenance = async action =>
    (await fetch(base + '/maintenance/' + action, { method: 'POST' })).json()
  const host = connect(base)
  const guest = connect(base)
  const room = await enter(host, 'host')
  assert.equal(room.success, true)
  assert.equal((await maintenance('drain')).activeRooms, 1)
  assert.equal((await enter(guest, 'guest')).code, 'maintenance')
  const { roomId, instanceId, resumeToken } = room
  assert.equal((await enter(guest, 'guest', { roomId })).success, true)
  assert.equal((await maintenance('resume')).activeRooms, 1)
  assert.equal((await health()).canCreateRoom, true)
  console.log('drain: activeRooms=1, creation blocked, guest joined, resume OK')

  await assert.rejects(launch().listening, /"code":"locked"/)
  await host.emitWithAck('measure_latency')
  console.log(
    'second process on another port: locked, original host still connected',
  )

  // The server receives only test metadata and a seek, never video bytes.
  const fileInfo = {
    fileName: 'test.mp4',
    fileSize: 1024,
    fileHash: 'a'.repeat(64),
  }
  host.emit('publish_file', {
    file: fileInfo,
    revision: 0,
    requestId: room.requestId,
  })
  host.emit('playback_command', {
    revision: 1,
    kind: 'seek',
    timestamp: 1092,
    state: 'paused',
    rate: 1.25,
  })
  const message = { id: 'restart-check', content: '测试消息' }
  assert.equal((await host.emitWithAck('send_message', message)).success, true)
  const left = once(guest, 'user_left', { signal: AbortSignal.timeout(3000) })
  host.disconnect()
  await left
  const reconnected = connect(base)
  const restored = await enter(reconnected, 'host', {
    roomId,
    session: { instanceId, resumeToken },
    previousRequestId: room.requestId,
  })
  assert.equal(restored.success, true)
  assert.equal(restored.instanceId, instanceId)
  assert.equal(restored.hostId, reconnected.id)
  assert.deepEqual(restored.media.source.file, fileInfo)
  assert.equal(restored.media.playback.timestamp, 1092)
  assert.equal(restored.media.playback.rate, 1.25)
  assert.ok(restored.history.some(item => item.content === message.content))
  console.log(
    'same process: host, file identity, 18:12, 1.25x and chat restored',
  )

  const disconnected = Promise.all([
    once(reconnected, 'disconnect'),
    once(guest, 'disconnect'),
  ])
  await first.stop(crash)
  await disconnected
  const second = launch(port)
  await second.listening
  assert.equal((await health()).activeRooms, 0)
  const returning = connect(base)
  const saved = {
    roomId,
    session: { instanceId, resumeToken: restored.resumeToken },
    previousRequestId: restored.requestId,
  }
  assert.equal((await enter(returning, 'host', saved)).code, 'room_missing')
  assert.equal(
    (await enter(returning, 'host', { ...saved, instanceId })).code,
    'session_ended',
  )
  console.log(
    'restart: both disconnected, activeRooms=0, room_missing / session_ended',
  )
  await second.stop()
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db
      .prepare('SELECT peak, reason, ended, discovered, gap FROM sessions')
      .all()
    assert.equal(rows.length, 1)
    const row = rows[0]
    assert.equal(row.peak, 2)
    assert.equal(row.reason, 'interrupted')
    assert.equal(row.ended === null, crash)
    assert.equal(row.discovered !== null, crash)
    assert.equal(row.gap, Number(crash))
    console.log(crash ? 'SIGKILL' : 'SIGTERM', row)
  } finally {
    db.close()
  }
} finally {
  for (const peer of peers) peer.disconnect()
  for (const { child, exit } of servers) {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
  }
  await rm(dir, { recursive: true, force: true })
}
