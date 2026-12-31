// Reference model for proposal 0017. This is NOT the production controller.
// All times are milliseconds. Fixed steps, perfect clocks and full buffers
// except where the test specifies a stall. No hidden jumps on resume.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const step = 25
const cap = 12000
function simulate({
  stalls = [],
  duration = 60000,
  rate = 1,
  limit = cap,
  lag = 0,
  spare = true,
}) {
  let host = lag,
    follower = 0,
    holds = 0,
    releases = 0,
    held = false,
    peak = 0,
    paused = 0,
    stable = 0
  for (let t = 0; t < duration; t += step) {
    const stall = stalls.some(([a, b]) => a <= t && t < b)
    stable = stall ? 0 : stable + step
    const gap = follower - host
    if (!held && gap >= limit) {
      held = true
      holds++
    }
    if (held && stable >= 2000 && gap <= 500) {
      held = false
      releases++
    }
    const delta = step * rate
    if (!stall) host += delta
    if (held) {
      paused += step
      continue
    }
    const trim =
      stable >= 2000 && (gap >= 0 || spare)
        ? Math.sign(gap) * Math.min(Math.abs(gap), delta * 0.04)
        : 0
    follower += delta - trim
    peak = Math.max(peak, follower - host)
  }
  return { holds, releases, peak, paused, gap: follower - host }
}

test('real host message intervals, one wait until the first playing state', () => {
  const trace = readFileSync(new URL('runs.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l))
    .find(r => r.run === 't-host')
  const stalls = []
  let start
  for (const [at, , state] of trace.messages) {
    if (at < trace.start) continue
    if (state === 'waiting') start ??= at
    if (start && state === 'playing') {
      stalls.push([start - trace.start, at - trace.start])
      start = undefined
    }
  }
  assert.deepEqual(
    stalls.map(([a, b]) => b - a),
    [288, 617, 1727],
  )
  assert.equal(trace.member.samples.filter(([, e]) => e === 'pause').length, 3)
  const replay = simulate({ stalls, duration: 58000 })
  assert.equal(replay.holds, 0)
  assert.ok(replay.peak > 2000 && replay.peak < 3000)
  console.log({ replay })
})

test('lead tolerance is in media time, applies across successive stalls', () => {
  for (const rate of [1, 2]) {
    for (const ms of [300, 8000, 10000]) {
      const r = simulate({ rate, stalls: [[0, ms / rate]] })
      assert.equal(r.peak, ms)
      assert.equal(r.holds, 0)
    }
    const long = simulate({ rate, stalls: [[0, 20000]] })
    assert.deepEqual([long.peak, long.holds, long.releases], [12000, 1, 1])
    assert.equal(long.gap, 0)
  }
  const bursts = simulate({
    stalls: [0, 4000, 8000, 12000, 16000].map(t => [t, t + 3000]),
  })
  assert.deepEqual([bursts.holds, bursts.releases], [1, 1])
})
test('compare three lead limits for isolated and sustained host stalls', () => {
  const rows = [8000, 12000, 16000].map(limit => [
    limit,
    ...[10000, 14000, 20000].map(
      ms => simulate({ limit, stalls: [[0, ms]] }).holds,
    ),
  ])
  console.log('limit vs holds at 10/14/20s', rows)
  assert.deepEqual(rows, [
    [8000, 1, 1, 1],
    [12000, 0, 1, 1],
    [16000, 0, 0, 1],
  ])
})
test('10s behind at 1x, spare buffer matters and rate correction takes minutes', () => {
  assert.equal(simulate({ lag: 10000, spare: false }).gap, -10000)
  assert.ok(simulate({ lag: 10000 }).gap < -7600)
  assert.equal(simulate({ lag: 10000, duration: 252000 }).gap, 0)
})

function badge() {
  let last = -Infinity,
    since,
    clear,
    shown = false
  function reset() {
    since = clear = undefined
    shown = false
  }
  return (now, gap, mode = 'following') => {
    if (now - last >= 6000) reset()
    if (gap === undefined)
      return now - last >= 6000 ? 'unknown' : shown ? 'behind' : 'normal'
    if (mode !== 'following') {
      reset()
      return mode
    }
    last = now
    if (gap >= 8000) since ??= now
    else since = undefined
    if (gap <= 2000) clear ??= now
    else clear = undefined
    if (since !== undefined && now - since >= 10000) shown = true
    if (clear !== undefined && now - clear >= 4000) shown = false
    return shown ? 'behind' : 'normal'
  }
}
test('brief lag, sustained lag, hysteresis, stale reports and private pause', () => {
  const sample = badge()
  for (let now = 0; now < 10000; now += 2000)
    assert.equal(sample(now, 8000), 'normal')
  assert.equal(sample(10000, 10000), 'behind')
  assert.equal(sample(12000, 7500), 'behind')
  assert.equal(sample(14000, 2000), 'behind')
  assert.equal(sample(16000, 1800), 'behind')
  assert.equal(sample(18000, 1900), 'normal')
  assert.equal(sample(24000), 'unknown')
  assert.equal(sample(25000, 12000), 'normal')
  assert.equal(sample(26000, 14000, 'paused'), 'paused')
  assert.equal(sample(35000, 15000), 'normal')
})

// A host starts a single bounded wait. Only the selected, present followers
// can block it. The test explicitly supplies the host's media position.
function waitFor(
  people,
  selected,
  { point = 30000, rate = 1, events = [] } = {},
) {
  const eligible = p => p.mode === 'following'
  const targets = people.filter(p => selected.includes(p.id) && eligible(p))
  if (!targets.length) return { result: 'unavailable', elapsed: 0 }
  for (let t = 0; t <= 20000; t += step) {
    const control = events.find(e => e.at === t)
    if (control) return { result: control.action, elapsed: t }
    if (targets.every(p => p.time >= point && !p.stuck))
      return { result: 'ready', elapsed: t }
    if (t === 20000) return { result: 'timeout', elapsed: t }
    for (const p of people) {
      if (eligible(p) && !p.stuck && p.time < point)
        p.time = Math.min(point, p.time + rate * step)
    }
  }
}
const peer = (id, time, mode = 'following', stuck = false) => ({
  id,
  time,
  mode,
  stuck,
})
test('seven people incl host, one designated target, no rewind or private resume', () => {
  const people = [
    peer('a', 30000),
    peer('b', 20000),
    peer('c', 32000),
    peer('d', 8000, 'paused'),
    peer('e', 0, 'blocked'),
    peer('f', 0, 'following', true),
  ]
  const before = structuredClone(people)
  assert.deepEqual(waitFor(people, ['d', 'e']), {
    result: 'unavailable',
    elapsed: 0,
  })
  assert.deepEqual(people, before)
  assert.deepEqual(waitFor(people, ['b']), { result: 'ready', elapsed: 10000 })
  assert.deepEqual(
    people.map(p => p.time),
    [30000, 30000, 32000, 8000, 0, 0],
  )
})
test('stuck target has a deadline and superseding actions win', () => {
  const people = [peer('a', 10000, 'following', true)]
  assert.deepEqual(waitFor(people, ['a']), {
    result: 'timeout',
    elapsed: 20000,
  })
  for (const action of [
    'pause',
    'seek',
    'replace',
    'transfer',
    'cancel',
    'leave',
  ]) {
    assert.deepEqual(
      waitFor(people, ['a'], { events: [{ at: 2500, action }] }),
      { result: action, elapsed: 2500 },
    )
  }
  assert.equal(people[0].time, 10000)
})
