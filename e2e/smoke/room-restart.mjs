// Run from the repository root after building the server. Only use a fresh database.
import assert from 'node:assert/strict'
import { publicVideos, publicMediaFixture } from '../fixtures/public-video.ts'
import { chromium, expect } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'

const { io } = createRequire(resolve('packages/client/package.json'))(
  'socket.io-client',
)
const publicName = process.argv
  .find(arg => arg.startsWith('--source='))
  ?.slice(9)
const publicSample = publicVideos.find(([name]) => name === publicName)
if (publicName && !publicSample) throw Error('Unknown public video sample')
const browserTest = process.argv.includes('--browser') || !!publicSample
const crash = process.argv.includes('--crash')
const dir = await mkdtemp(join(tmpdir(), 'party-restart-'))
const file = join(dir, 'test.sqlite')
const peers = []
const servers = []
function launch(port = 0) {
  const child = spawn(
    process.execPath,
    [
      ...(publicSample
        ? [
            '--import',
            resolve('e2e/fixtures/bilibili.mjs'),
            '--import',
            resolve('e2e/fixtures/public-metadata.mjs'),
          ]
        : []),
      resolve('packages/server/dist/app.cjs'),
    ],
    {
      cwd: dir,
      env: {
        ...(browserTest && { CLIENT_DIST: resolve('packages/client/dist') }),
        LP_DATABASE: file,
        LP_TEST_LOOPBACK: '1',
        PORT: String(port),
      },
      timeout: browserTest ? 60000 : 15000,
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

async function verifyBrowser() {
  const first = launch()
  const port = await first.listening
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
      : {}),
  })
  try {
    const [host, guest] = await Promise.all([
      browser.newPage(),
      browser.newPage(),
    ])
    await host.goto('http://127.0.0.1:' + port + '/local-party/')
    await host.getByPlaceholder('例如: Jack').fill('测试房主')
    await host.getByRole('button', { name: '创建并进入' }).click()
    await host.waitForURL('**/room/*')
    const url = host.url()
    await guest.goto(url)
    await guest.getByPlaceholder('例如: Jack').fill('测试成员')
    await guest.getByRole('button', { name: '进入房间' }).click()
    await expect(host.getByRole('article')).toHaveCount(2)
    if (publicSample) {
      await Promise.all([publicMediaFixture(host), publicMediaFixture(guest)])
      await host.getByRole('button', { name: '粘贴选片' }).click()
      await host.getByLabel('视频链接').fill(publicSample[1])
      await host.getByRole('button', { name: '放入房间' }).click()
      await expect(host.getByText('2/2 可播放')).toBeVisible()
    } else
      for (const page of [host, guest]) {
        await page
          .locator('#hidden-file-input')
          .setInputFiles('e2e/test-assets/small-video.mp4')
        const confirm = page.getByRole('button', { name: /^确认(打开|更换)$/ })
        if (await confirm.isVisible()) await confirm.click()
        await expect(page.locator('video')).toBeVisible()
        await expect(page.getByText(/^正在验证视频 · /)).toBeHidden()
      }
    const hv = host.locator('video'),
      gv = guest.locator('video')
    await hv.evaluate(async v => {
      await v.play()
      v.currentTime = 8
      v.playbackRate = 1.25
    })
    // A seek can expose 8s before the decoder actually resumes. Require both
    // clocks to advance before measuring an interruption during playback.
    for (const video of [hv, gv]) {
      await expect
        .poll(() =>
          video.evaluate(
            v =>
              !v.seeking &&
              !v.paused &&
              v.currentTime > 8.5 &&
              v.playbackRate === 1.25,
          ),
        )
        .toBe(true)
    }
    const before = await hv.evaluate(v => v.currentTime)
    await first.stop()
    const second = launch(port)
    await second.listening
    if (publicSample) {
      // Force fresh pages; a surviving decoder can otherwise keep playing
      // its existing resource without ever asking the restored room for it.
      await Promise.all([host.reload(), guest.reload()])
      if (
        !['Archive 兔子', 'Archive Sintel', 'Commons'].includes(publicSample[0])
      ) {
        await expect(
          host.getByText('无法确认原视频版本，请重新选片'),
        ).toBeVisible({
          timeout: 15000,
        })
        await host.getByRole('button', { name: '换片' }).click()
        await host.getByRole('button', { name: '粘贴选片' }).click()
        await host.getByLabel('视频链接').fill(publicSample[1])
        await host.getByRole('button', { name: '确认换片' }).click()
        await expect(host.getByText('2/2 可播放')).toBeVisible()
        await expect(hv).toHaveJSProperty('currentTime', 0)
        console.log(
          'Browser: unversioned source requires explicit reselection in the original room',
        )
        return
      }
    }
    for (const page of [host, guest]) {
      const video = page.locator('video')
      await expect(video).toHaveJSProperty('paused', true, { timeout: 15000 })
      await expect(page.getByRole('article')).toHaveCount(2, { timeout: 15000 })
      await expect(video).toHaveJSProperty('playbackRate', 1.25)
      await expect
        .poll(async () =>
          Math.abs((await video.evaluate(v => v.currentTime)) - before),
        )
        .toBeLessThan(1)
      assert.equal(page.url(), url)
    }
    await hv.evaluate(v => v.play())
    await expect(gv).toHaveJSProperty('paused', false)
    console.log(
      'Browser: both pages recovered paused, same session, rate and position, guest followed resumed playback',
    )
  } finally {
    await browser.close()
  }
}

// Two hours' worth of five-second checkpoints, without sleeping between writes.
async function measureSnapshots() {
  const { Journal } = createRequire(import.meta.url)(
    resolve('packages/server/dist/app.cjs'),
  )
  const before = (await stat(file)).size
  const journal = new Journal(file)
  await journal.start()
  try {
    const [{ snapshot: room }] = journal.restored
    for (let i = 1; i <= 1440; i++) {
      room.media.playback.timestamp = i * 5
      room.media.playback.sampledAt += 5000
      assert.equal(await journal.checkpoint([room]), true)
    }
  } finally {
    await journal.close()
  }
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db
      .prepare('SELECT length(payload) AS bytes FROM room_snapshots')
      .all()
    assert.equal(rows.length, 1)
    console.log('1440 writes, one snapshot', {
      before,
      after: (await stat(file)).size,
      payload: rows[0].bytes,
    })
  } finally {
    db.close()
  }
}

async function verifySockets() {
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
  const originalGuest = await enter(guest, 'guest', { roomId })
  assert.equal(originalGuest.success, true)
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
  assert.deepEqual(
    await host.emitWithAck('publish_file', {
      file: fileInfo,
      revision: 0,
      requestId: room.requestId,
    }),
    { success: true, changed: true, revision: 1 },
  )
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

  if (crash) {
    // A periodic save must advance beyond the initial play command even
    // though SIGKILL bypasses all shutdown hooks.
    reconnected.emit('playback_command', {
      revision: 1,
      kind: 'play',
      timestamp: 1092,
      state: 'playing',
      rate: 1.25,
    })
    await reconnected.emitWithAck('measure_latency')
    await new Promise(resolve => setTimeout(resolve, 5500))
  } else {
    assert.equal((await maintenance('drain')).activeRooms, 1)
    assert.equal((await maintenance('checkpoint')).activeRooms, 1)
  }
  const disconnected = Promise.all([
    once(reconnected, 'disconnect'),
    once(guest, 'disconnect'),
  ])
  await first.stop(crash)
  await disconnected
  const second = launch(port)
  await second.listening
  assert.equal((await health()).activeRooms, 1)
  const member = connect(base)
  const guestResult = await enter(member, 'guest', {
    roomId,
    instanceId,
    session: { instanceId, resumeToken: originalGuest.resumeToken },
    previousRequestId: originalGuest.requestId,
  })
  assert.equal(guestResult.success, true)
  assert.equal(guestResult.hostId, '')
  const returning = connect(base)
  const saved = {
    roomId,
    instanceId,
    session: { instanceId, resumeToken: restored.resumeToken },
    previousRequestId: restored.requestId,
  }
  assert.equal(
    (
      await enter(returning, 'host', {
        ...saved,
        session: { instanceId, resumeToken },
      })
    ).code,
    'identity_conflict',
  )
  const result = await enter(returning, 'host', saved)
  assert.equal(result.success, true)
  assert.equal(result.hostId, returning.id)
  assert.equal(result.instanceId, instanceId)
  assert.deepEqual(result.media.source.file, fileInfo)
  const position = result.media.playback.timestamp
  if (crash) assert.ok(position > 1092 && position < 1102, String(position))
  else assert.equal(position, 1092)
  assert.equal(result.media.playback.rate, 1.25)
  assert.equal(result.media.playback.state, 'paused')
  assert.equal(result.history.length, 0)
  await second.stop()
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db.prepare('SELECT peak,reason FROM sessions').all()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].peak, 2)
    assert.equal(rows[0].reason, null)
    const snapshots = db.prepare('SELECT payload FROM room_snapshots').all()
    assert.equal(snapshots.length, 1)
    const payload = Buffer.from(snapshots[0].payload)
    for (const value of [
      result.resumeToken,
      fileInfo.fileName,
      message.content,
    ])
      assert.equal(payload.includes(value), false)
    console.log(
      crash ? 'SIGKILL' : 'SIGTERM',
      'guest first, host restored, one encrypted snapshot, paused at',
      position,
    )
  } finally {
    db.close()
  }
  if (process.argv.includes('--size')) await measureSnapshots()
  const backup = join(dir, 'backup.sqlite')
  execFileSync(process.execPath, ['scripts/backup-admin.mjs', file, backup])
  const copy = new DatabaseSync(backup, { readOnly: true })
  try {
    assert.equal(
      copy
        .prepare("SELECT name FROM sqlite_master WHERE name='room_snapshots'")
        .get(),
      undefined,
    )
    assert.equal(copy.prepare('SELECT peak FROM sessions').get().peak, 2)
  } finally {
    copy.close()
  }
}

try {
  if (browserTest) await verifyBrowser()
  else await verifySockets()
} finally {
  for (const peer of peers) peer.disconnect()
  for (const { child, exit } of servers) {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
  }
  await rm(dir, { recursive: true, force: true })
}
