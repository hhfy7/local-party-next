// Run only as a standalone experiment. There is no production server here.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { randomInt } from 'node:crypto'
import { generateRoomId } from '../../../packages/server/src/utils/idGenerator.ts'

const server = new URL('../../../packages/server/', import.meta.url)
const { buildSync } = createRequire(new URL('package.json', server))('esbuild')
const bundle = buildSync({
  stdin: {
    contents: "export * from './roomAdmission';export * from './roomStore'",
    resolveDir: new URL('src/state/', server).pathname,
  },
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
})
const { prepareRoom, roomStore, settleCreations, canResume } = await import(
  'data:text/javascript;base64,' +
    Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const records = []
async function admission() {
  let draws = 0
  const saved = Math.random
  function start(candidates) {
    const pending = Promise.withResolvers()
    let k = 0
    Math.random = () => {
      const ch = candidates[Math.floor(k++ / 5)]
      if (!ch) throw Error('ran out of test candidates')
      return (ch.charCodeAt(0) - 65 + 0.25) / 36
    }
    let prep
    try {
      prep = prepareRoom(
        { username: 'Tester', clientId: 't', roomName: 'test' },
        's' + draws,
        {
          settings: { emptyRoomMinutes: 5 },
          create: () => pending.promise,
          save: async () => true,
        },
      )
    } finally {
      Math.random = saved
    }
    assert.equal(k, 5 * candidates.length)
    draws += k / 5
    const commit = (async () => {
      await prep.pending
      roomStore.createRoom(prep.room)
    })()
    return { ...pending, commit, room: prep.room }
  }
  const a = start('A'),
    b = start('AB')
  assert.equal(b.room.id, 'BBBBB')
  a.resolve()
  await a.commit
  const c = start('ABC')
  assert.equal(c.room.id, 'CCCCC')
  b.reject(Error('simulated disk failure'))
  await assert.rejects(b.commit, /disk failure/)
  const d = start('B')
  roomStore.removeMember(a.room, a.room.hostId)
  const e = start('AD')
  assert.equal(e.room.id, 'DDDDD')
  roomStore.deleteRoom(a.room.id)
  const f = start('A')
  assert.equal(a.room.id, f.room.id)
  assert.notEqual(a.room.instanceId, f.room.instanceId)
  f.room.resumeTokens.set('t', { token: 't' })
  assert(
    !canResume(f.room, 't', {
      instanceId: a.room.instanceId,
      resumeToken: 't',
    }),
  )
  for (const entry of [f, e, d, c]) entry.resolve()
  await Promise.all([f, e, d, c].map(x => x.commit))
  await settleCreations()
  assert.equal(Object.keys(roomStore.getAllRooms()).length, 4)
  records.push({
    test: 'pending/live/empty/failure/reuse/old session',
    draws,
    ok: true,
  })
}
await admission()

const size = 36 ** 5
const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
function code(x) {
  let out = ''
  for (let i = 0; i < 5; i++) {
    out = chars[x % 36] + out
    x = Math.floor(x / 36)
  }
  return out
}
// A free rank below r maps to itself unless it is occupied. In that case
// it maps to a distinct free value >= r. Back is the inverse on those pairs.
class Pool {
  map = new Map()
  back = new Map()
  constructor(n) {
    this.r = n
  }
  unlink(i) {
    this.back.delete(this.map.get(i))
    this.map.delete(i)
  }
  link(i, x) {
    this.map.set(i, x)
    this.back.set(x, i)
  }
  take(i) {
    if (i < 0 || i >= this.r) throw Error('invalid index')
    const last = --this.r
    const x = this.map.get(i) ?? i
    const y = this.map.get(last) ?? last
    this.unlink(i)
    this.unlink(last)
    if (i !== last) this.link(i, y)
    return x
  }
  restore(x) {
    const rank = this.back.get(x) ?? x
    if ((this.map.get(rank) ?? rank) !== x) throw Error('occupied')
    return this.take(rank)
  }
  release(x) {
    if (x < this.r) {
      const y = this.map.get(x)
      if (y === undefined) throw Error('free')
      this.unlink(x)
      x = y
    } else if (this.back.has(x)) throw Error('free')
    if (x !== this.r) {
      const i = this.back.get(this.r) ?? this.r
      this.unlink(i)
      this.link(i, x)
    }
    this.r++
  }
}
let state = 9781
function random(m) {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0
  return Math.floor((state / 2 ** 32) * m)
}
for (const m of [1, 2, 7, 37, 601]) {
  const pool = new Pool(m),
    used = new Set()
  for (let j = 0; j < 10000; j++) {
    if (pool.r && (!used.size || random(2))) {
      const x = pool.take(random(pool.r))
      assert(x >= 0 && x < m && !used.has(x))
      used.add(x)
    } else {
      const x = [...used][random(used.size)]
      pool.release(x)
      used.delete(x)
      assert.throws(() => pool.release(x))
    }
    assert.equal(pool.r, m - used.size)
    assert.equal(pool.map.size, pool.back.size)
    assert(pool.map.size <= used.size)
  }
  const restored = new Pool(m)
  for (const x of used) assert.equal(restored.restore(x), x)
  while (restored.r) {
    const x = restored.take(random(restored.r))
    assert(!used.has(x))
    used.add(x)
  }
  assert.equal(used.size, m)
  assert.throws(() => restored.take(0))
}
records.push({
  test: 'pool churn, restore, exhaustion',
  steps: 50000,
  ok: true,
})
// All methods maintain a live short-code Map. One new reservation per release.
// Affine maps a never-repeated counter until wrap. This microbench stops before wrap.
function run(method, n, round) {
  const live = new Map(),
    pending = new Map(),
    line = Array(n),
    pool = new Pool(size)
  let retries = 0,
    serial = 0
  function next() {
    let x, key
    if (method === 'pool' || method === 'securePool') {
      x = pool.take(
        method === 'pool'
          ? Math.floor(Math.random() * pool.r)
          : randomInt(pool.r),
      )
      key = code(x)
    } else if (method === 'sequence') {
      assert(serial < size)
      key = code((serial++ * 104729 + 23081) % size)
    } else {
      do {
        key = method === 'retry' ? generateRoomId() : code(randomInt(size))
        if (!live.has(key) && !pending.has(key)) break
        retries++
      } while (true)
    }
    pending.set(key, x)
    pending.delete(key)
    live.set(key, x)
    return key
  }
  for (let i = 0; i < n; i++) line[i] = next()
  function block() {
    const t = performance.now()
    for (let j = 0; j < 5000; j++) {
      const i = j % n,
        k = line[i]
      if (method === 'pool' || method === 'securePool')
        pool.release(live.get(k))
      live.delete(k)
      line[i] = next()
    }
    const ns = (performance.now() - t) * 200
    assert.equal(live.size, n)
    return Math.round(ns)
  }
  for (let j = 0; j < 4; j++) block()
  retries = 0
  const ns = Array.from({ length: 40 }, block)
  records.push({
    method,
    n,
    round,
    ns,
    retries,
    entries: pool.map.size + pool.back.size,
  })
}
const methods = ['retry', 'secureRetry', 'pool', 'securePool', 'sequence']
for (let round = 0; round < 5; round++) {
  for (const method of methods) run(method, 600, round)
  methods.push(methods.shift())
}
console.log(JSON.stringify({ node: process.version, records }, null, 2))
