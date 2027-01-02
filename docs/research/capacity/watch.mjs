// One-off protocol clients. Invoked by lab.py inside its client network only.
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { networkInterfaces } from 'node:os'
import { readdirSync } from 'node:fs'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import assert from 'node:assert/strict'
assert.deepEqual(Object.keys(networkInterfaces()).sort(), ['lo', 'tun0'])
assert(networkInterfaces().tun0.some(a => a.address === '10.78.0.2'))
const client = new URL('../../../packages/client/', import.meta.url)
const { io } = createRequire(new URL('package.json', client))(
  'socket.io-client',
)
const { buildSync } = createRequire(new URL('../server/package.json', client))(
  'esbuild',
)
const bundle = buildSync({
  stdin: {
    contents: "export * from './PlaybackClock';export * from './syncPolicy'",
    resolveDir: new URL('src/features/player/playback/', client).pathname,
  },
  bundle: true,
  format: 'esm',
  write: false,
})
const { PlaybackClock, correction, HEARTBEAT_MS } = await import(
  'data:text/javascript;base64,' +
    Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const [count, seconds, profile, seed, , spread = 8] = process.argv.slice(2)
const url = 'http://10.78.0.1:4300'
const now = () => performance.now()
const log = data => console.log(JSON.stringify({ at: Date.now(), ...data }))
const rooms = new Set(),
  sessions = new Set()
const delay = monitorEventLoopDelay({ resolution: 5 })
delay.enable()
let rows = [],
  tx = 0,
  rx = 0,
  serial = 0,
  finished = false
const sample = (key, i, value = 0, detail = '') =>
  rows.push([Date.now(), key, i, Math.round(value * 100) / 100, detail])
const fail = (key, i, e) => sample('error', i, 0, key + ' ' + e.message)
const flush = () => {
  log({
    rows,
    tx,
    rx,
    clientCPU: process.cpuUsage(),
    clientRSS: process.memoryUsage().rss,
    client99: delay.percentile(99),
  })
  delay.reset()
  rows = []
}
setInterval(flush, 1000)
const ack = async (socket, key, data) => {
  const res = await socket.timeout(8000).emitWithAck(key, data)
  if (!res.success) throw Error(key + ' ' + res.code)
  return res
}
const position = (state, t) => state.time + ((t - state.at) * state.rate) / 1000
async function pair(i) {
  const host = { time: 0, at: 0, rate: 0 },
    viewer = { ...host }
  const a = {},
    b = {},
    pending = [],
    messages = new Map()
  let seq = 0,
    rev,
    session,
    roomId
  function feedback(user, playing) {
    if (
      !user.ready ||
      (user.playing === playing && (!playing || now() - user.sent < 30000))
    )
      return
    user.sent = now()
    user.playing = playing
    user.socket.emit('diagnostic', {
      kind: 'player',
      revision: rev,
      sessionId: session,
      seq: ++user.diag,
      playing,
      issue: null,
    })
  }
  function apply(p, snapshot = false) {
    const t = now()
    const target = b.clock.target(p, t, 14400)
    const time = position(viewer, t)
    const fix = correction(
      time,
      target,
      1,
      viewer.rate === 1 ? 'steady' : 'adjusting',
    )
    const jump = snapshot || p.kind !== 'heartbeat' || fix.type === 'seek'
    Object.assign(viewer, {
      at: t,
      time: jump ? target : time,
      rate: p.state !== 'playing' ? 0 : jump ? 1 : fix.rate,
    })
    feedback(b, p.state === 'playing')
  }
  function ready(user) {
    user.socket.emit('report_file_match', {
      revision: rev,
      matched: true,
      status: 'ready',
      duration: 14400,
    })
    if (user === b)
      user.socket.emit('update_follow_state', {
        revision: rev,
        status: 'following',
      })
    user.ready = true
    user.clock = new PlaybackClock()
    user.clock.start(user.socket)
  }
  async function enter(user, resume = false) {
    const t = now(),
      owner = user === a
    user.ready = false
    user.playing = undefined
    user.diag ??= 0
    user.clientId ??= randomUUID()
    const ip = i * 2 + Number(owner)
    const s = (user.socket = io(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      timeout: 8000,
      extraHeaders: {
        'X-Forwarded-For':
          '10.90.' + Math.floor(ip / 250) + '.' + ((ip % 250) + 1),
      },
    }))
    s.onAny(() => rx++)
    s.onAnyOutgoing(() => tx++)
    s.on('kicked', (_, cause) => sample('error', i, 0, 'kicked ' + cause))
    s.on('disconnect', reason => {
      if (user.ready && !finished) sample('error', i, 0, 'disconnect ' + reason)
      user.ready = false
      user.clock?.stop()
    })
    const requestId = randomUUID()
    s.on('confirm_room', (id, reply) => reply(id === requestId))
    s.on('playback_updated', p => {
      if (owner) {
        seq = p.sequence
        return
      }
      if (!user.ready) return
      const idx = pending.findIndex(
        cmd =>
          cmd.kind === p.kind &&
          (cmd.seq === p.sequence - 1 || cmd.kind !== 'heartbeat'),
      )
      if (idx !== -1) {
        const cmd = pending.splice(idx, 1)[0]
        sample('delivered', i, now() - cmd.t, cmd.id)
      }
      apply(p)
    })
    s.on('receive_message', msg => {
      if (msg.type !== 'text') return
      const m = messages.get(msg.content)
      if (m && m.from !== user) {
        sample('chatRx', i, now() - m.t, m.id)
        messages.delete(msg.content)
      }
    })
    await new Promise((resolve, reject) =>
      s.once('connect', resolve).once('connect_error', reject),
    )
    const request = {
      username: (owner ? '房主' : '同伴') + i,
      requestId,
      clientId: user.clientId,
    }
    const action = owner ? 'create_room' : 'join_room'
    const reply = await ack(s, action, {
      ...request,
      ...(owner
        ? { roomName: '周末放映室' + i }
        : { roomId, instanceId: session }),
      ...(resume
        ? {
            session: { instanceId: session, resumeToken: user.token },
            previousRequestId: user.requestId,
          }
        : {}),
    })
    if (owner) {
      session = reply.instanceId
      roomId = reply.roomId
      assert(!rooms.has(roomId) && !sessions.has(session))
      rooms.add(roomId)
      sessions.add(session)
    }
    assert(reply.instanceId === session && reply.alias === (owner ? 'A' : 'B'))
    user.requestId = requestId
    user.token = reply.resumeToken
    const confirmed = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('receipt')), 8000)
      const confirm = u => {
        if (u.id === s.id && !u.awaitingReceipt) {
          clearTimeout(timer)
          s.off('user_updated', confirm)
          resolve()
        }
      }
      s.on('user_updated', confirm)
    })
    s.emit('room_received', requestId, true)
    await confirmed
    sample(resume ? 'resume' : action, i, now() - t)
    if (resume) {
      pending.length = 0 // A new connection cannot receive old control broadcasts.
      ready(user)
      apply(reply.media.playback, true)
    }
  }
  await enter(a)
  await enter(b)
  const media = await ack(a.socket, 'publish_file', {
    requestId: a.requestId,
    revision: 0,
    file: {
      fileName: '观影.mp4',
      fileSize: 900000000,
      fileHash: 'a'.repeat(64),
    },
  })
  rev = media.revision
  ready(a)
  ready(b)
  function command(kind) {
    const t = now(),
      id = ++serial
    const time = position(host, t) + (kind === 'seek' ? 35 : 0)
    const playing = kind !== 'pause'
    Object.assign(host, { time, rate: Number(playing), at: t })
    const cmd = a.clock.command(
      { sequence: seq, revision: rev },
      kind,
      playing ? 'playing' : 'paused',
      time,
      1,
    )
    pending.push({ kind, t, id, seq })
    sample(kind, i, Number(b.ready), id)
    a.socket.emit('playback_command', cmd)
    feedback(a, playing)
  }
  const chat = async from => {
    if (!a.ready || !b.ready) return
    const t = now(),
      id = ++serial
    const content = '这一段拍得真好，等会再看一次吧 ' + id
    messages.set(content, { t, id, from })
    sample('chat', i, 0, id)
    await ack(from.socket, 'send_message', { id: randomUUID(), content })
    sample('chatAck', i, now() - t, id)
  }
  async function reconnect() {
    sample('break', i)
    b.ready = false
    b.socket.io.engine.close()
    await wait(500)
    await enter(b, true)
  }
  return random => {
    let slot = Math.floor(random() * 45),
      sender = random() > 0.5
    const repeat = (first, every, fn) =>
      setTimeout(() => {
        fn()
        setInterval(fn, every)
      }, first)
    setTimeout(
      () => {
        command('play')
        setInterval(() => {
          slot = (slot + 1) % 45
          command(
            slot === 1
              ? 'pause'
              : slot === 2
                ? 'play'
                : slot === 23
                  ? 'seek'
                  : 'heartbeat',
          )
        }, HEARTBEAT_MS)
      },
      random() * spread * 1000,
    )
    repeat(random() * 20000, 20000, () =>
      chat((sender = !sender) ? a : b).catch(e => fail('chat', i, e)),
    )
    repeat(10000 + random() * 600000, 600000, () =>
      reconnect().catch(e => fail('resume', i, e)),
    )
    repeat(random() * 500, 500, () => {
      const t = now()
      sample(
        'skew',
        i,
        Math.abs(position(host, t) - position(viewer, t)) * 1000,
        Number(b.ready),
      )
    })
    return () => Number(a.ready) + Number(b.ready)
  }
}
let state = Number(seed)
function random() {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0
  return state / 2 ** 32
}
const pairs = await Promise.all(
  Array.from({ length: Number(count) }, async (_, i) => {
    await wait(i * 50)
    return pair(i)
  }),
)
const status = pairs.map(start => start(random))
await wait(4000 + spread * 1000)
log({ phase: 'start', rooms: rooms.size })
if (profile === 'cold') {
  const assets = readdirSync(new URL('dist/assets/', client)).filter(name =>
    /^(index|RoomPage)-.*\.(js|css)$/.test(name),
  )
  const visit = async () => {
    const t = now()
    await Promise.all(
      assets.map(async name => {
        const res = await fetch(url + '/local-party/assets/' + name, {
          headers: { 'Accept-Encoding': 'gzip' },
        })
        assert(res.ok)
        await res.arrayBuffer()
      }),
    )
    sample('cold', -1, now() - t)
  }
  for (let j = 0; j < Number(seconds); j += 10)
    setTimeout(() => visit().catch(e => fail('cold', -1, e)), j * 1000)
}
await wait(Number(seconds) * 1000)
log({ phase: 'end', online: status.reduce((n, f) => n + f(), 0) })
await wait(3500)
finished = true
flush()
process.stdout.write('', () => process.exit(0))
