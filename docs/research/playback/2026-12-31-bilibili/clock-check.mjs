// Offline reproduction. Production command, clock, room and follower logic,
// with a perfect media element (every position write lands immediately).
import assert from 'node:assert/strict'
import { PlaybackClock } from '../../../../packages/client/src/features/player/playback/PlaybackClock.ts'
import { FollowerPlayback } from '../../../../packages/client/src/features/player/playback/FollowerPlayback.ts'
import { recordPlayback } from '../../../../packages/server/src/state/media.ts'

const accept = process.argv.includes('--accept')
const epoch = 1_800_000_000_000
let now = 0
const wall = Date.now
const monotonic = performance.now
Date.now = () => epoch + now
performance.now = () => now

async function clock() {
  const c = new PlaybackClock()
  c.start({
    connected: true,
    id: 'lab',
    timeout() {
      return this
    },
    emitWithAck: async () => Date.now(),
  })
  await Promise.resolve()
  return c
}

// The candidate sees only the timestamps available at the receiving end.
// This fixture sends just one periodic update between two healthy states.
// Do not use these guards as a production packet filter.
async function trace({
  strategy,
  rate,
  up,
  down,
  finalKind = 'heartbeat',
  calibrated = true,
  localWait = 0,
}) {
  now = 0
  const host = calibrated ? await clock() : new PlaybackClock()
  const receiver = calibrated ? await clock() : new PlaybackClock()
  try {
    const play = {
      kind: 'play',
      state: 'playing',
      timestamp: 10,
      rate,
      sequence: 1,
      revision: 1,
      lastSeek: null,
      sampledAt: Date.now(),
    }
    const room = {
      users: [{ id: 'host', videoDuration: 180 }],
      hostId: 'host',
      media: {
        revision: 1,
        playback: play,
        subtitle: null,
        source: {
          kind: 'online',
          player: 'native',
          provider: { id: 'bilibili' },
        },
      },
    }
    let time = 10
    const writes = []
    const video = {
      duration: 180,
      paused: false,
      seeking: false,
      readyState: 4,
      buffered: { length: 1, start: () => 0, end: () => 180 },
      playbackRate: rate,
      get currentTime() {
        return time
      },
      set currentTime(value) {
        writes.push({ at: now, delta: +(value - time).toFixed(3) })
        time = value
      },
      pause() {
        this.paused = true
      },
      async play() {
        this.paused = false
      },
    }
    const follower = new FollowerPlayback(
      video,
      () => {},
      () => {},
    )
    follower.sync(room.media, true, time)
    let applied = play,
      appliedAt = now
    function tick(to) {
      assert.ok(to >= now)
      if (!video.paused) time += ((to - now) * video.playbackRate) / 1000
      now = to
    }
    function send(kind, upMs, downMs) {
      const state = kind === 'pause' ? 'paused' : 'playing'
      const position = kind === 'seek' ? 60 : 10 + (now * rate) / 1000
      const prior = room.media.playback
      const command = host.command(prior, kind, state, position, rate)
      tick(now + upMs)
      const periodic =
        kind === 'heartbeat' &&
        prior.state === 'playing' &&
        state === 'playing' &&
        rate === prior.rate
      const guardUp = ['both', 'timing'].includes(strategy)
      if (
        guardUp &&
        periodic &&
        Number.isFinite(command.capturedAt) &&
        Date.now() - command.capturedAt > 1000
      )
        return
      const packet = recordPlayback(room, command)
      if (!packet) return
      tick(now + downMs)
      const local = receiver.command(
        packet,
        'heartbeat',
        'playing',
        time,
        rate,
      ).capturedAt
      const steady =
        periodic &&
        applied.state === 'playing' &&
        applied.revision === packet.revision &&
        applied.lastSeek?.sequence === packet.lastSeek?.sequence &&
        applied.rate === packet.rate
      if (
        strategy !== 'current' &&
        steady &&
        Number.isFinite(local) &&
        local - packet.sampledAt > 1000
      )
        return
      // One suspect observation following a known-good play anchor. Compare
      // host timeline advance with inter-arrival time (never with video lag).
      if (
        strategy === 'timing' &&
        steady &&
        Math.abs(
          now -
            appliedAt -
            (1000 * (packet.timestamp - applied.timestamp)) / rate,
        ) > 1000
      )
        return
      follower.sync(
        room.media,
        true,
        receiver.target(packet, now, video.duration),
        receiver.timely?.(packet, now),
      )
      applied = packet
      appliedAt = now
    }
    tick(2000 - localWait)
    // Lose local frames while the room clock advances normally. A native
    // waiting element can still have paused=false and HAVE_CURRENT_DATA.
    if (localWait) {
      now = 2000
      video.readyState = 2
      video.buffered = { length: 1, start: () => 0, end: () => time + 0.341 }
    }
    send('heartbeat', up, down)
    const duringWait = localWait
      ? { rate: video.playbackRate, writes: writes.length }
      : undefined
    video.readyState = 4
    const firstDrift = +(time - (10 + (now * rate) / 1000)).toFixed(3)
    const adjusted = video.playbackRate !== rate
    tick(4000)
    send(finalKind, 0, 0)
    assert.equal(appliedAt, 4000, 'next good packet must pass')
    assert.equal(applied.kind, finalKind)
    if (finalKind === 'pause') assert.equal(video.paused, true)
    if (finalKind === 'seek') assert.equal(time, 60)
    return { firstDrift, adjusted, writes, duringWait }
  } finally {
    host.stop()
    receiver.stop()
  }
}

try {
  const rows = []
  for (const strategy of ['current', 'member', 'both', 'timing']) {
    for (const path of ['up', 'down']) {
      for (const rate of [1, 2]) {
        for (const ms of [0, 999, 1000, 1001, 1500, 1501, 1800]) {
          const args = { strategy, rate, up: 0, down: 0, [path]: ms }
          const result = await trace(args)
          rows.push({ strategy, path, rate, ms, ...result })
          if (['both', 'timing'].includes(strategy)) {
            assert.equal(result.adjusted, false)
            assert.deepEqual(result.writes, [])
            assert.equal(Math.abs(result.firstDrift), 0)
          }
        }
      }
    }
    for (const rate of [1, 2]) {
      for (const finalKind of ['pause', 'seek']) {
        for (const [up, down] of [
          [1800, 0],
          [0, 1800],
        ]) {
          await trace({ strategy, rate, up, down, finalKind })
        }
      }
    }
    const count = path =>
      rows.filter(
        r => r.strategy === strategy && r.path === path && r.writes.length,
      ).length
    console.log(
      strategy,
      'traces with jumps (up/down, 14 each)',
      count('up'),
      count('down'),
    )
  }
  const unknown = []
  for (const strategy of ['current', 'both', 'timing']) {
    for (const [up, down] of [
      [1800, 0],
      [0, 1800],
    ]) {
      const row = await trace({
        strategy,
        rate: 1,
        up,
        down,
        calibrated: false,
      })
      console.log(
        'without calibration',
        strategy,
        up ? 'up' : 'down',
        JSON.stringify(row),
      )
      if (strategy === 'timing') assert.deepEqual(row.writes, [])
      if (strategy === 'current') unknown.push(...row.writes)
    }
  }
  for (const r of rows.filter(
    r => r.strategy === 'current' && r.path === 'down',
  ))
    console.log(JSON.stringify(r))
  const waits = []
  for (const localWait of [800, 1800]) {
    const { duringWait } = await trace({
      strategy: 'current',
      rate: 1,
      up: 0,
      down: 0,
      localWait,
    })
    waits.push(duringWait)
    console.log('local wait', localWait, JSON.stringify(duringWait))
  }
  if (process.argv.includes('--accept-buffer'))
    assert.deepEqual(
      waits,
      [
        { rate: 1, writes: 0 },
        { rate: 1, writes: 0 },
      ],
      'do not speed up or seek a starving follower',
    )
  if (accept) {
    const failures = rows.filter(
      r => r.strategy === 'current' && (r.writes.length || r.adjusted),
    )
    assert.equal(
      failures.length,
      0,
      'healthy playback changed due to a delayed heartbeat: ' +
        failures
          .map(r => r.path + ' ' + r.rate + 'x ' + r.ms + 'ms')
          .join(', '),
    )
    assert.deepEqual(unknown, [], 'uncalibrated heartbeat forced a jump')
  }
} finally {
  Date.now = wall
  performance.now = monotonic
}
