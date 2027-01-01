// Test-only proxy. One host, two followers equally behind. The second
// follower receives a *simulated* rendezvous by deferring a normal pause.
// Never queue real user controls this way in a room.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { startProductionServer } from '../../../../e2e/fixtures/production-server.mts'
import { peerPage, serveVideo, link } from '../../../../e2e/fixtures/online.ts'

if (!process.execArgv.includes('./e2e/fixtures/bilibili.mts'))
  throw Error(
    'Preload the offline Bilibili fixture with --import ./e2e/fixtures/bilibili.mts',
  )
const browser = await chromium.launch({
  channel: 'chromium',
  executablePath: process.env.PLAYWRIGHT_CHROMIUM,
})
const server = await startProductionServer()
const pages = {}
const output = { browser: browser.version() }
let active = false
const delayed = []
const held = []
const time = page =>
  page.evaluate(() => document.querySelector('video').currentTime)
const reach = (page, position) =>
  page.waitForFunction(
    target => document.querySelector('video').currentTime >= target,
    position,
    { timeout: 16000 },
  )
async function proxy(page, role) {
  await page.routeWebSocket(/\/socket\.io\//, client => {
    const upstream = client.connectToServer()
    upstream.onMessage(raw => {
      if (
        active &&
        typeof raw === 'string' &&
        raw.startsWith('42["playback_updated"')
      ) {
        const { kind, state, timestamp } = JSON.parse(raw.slice(2))[1]
        if (kind === 'play') return delayed.push(() => client.send(raw))
        if (kind === 'heartbeat' && state === 'playing') return
        if (kind === 'pause' && role === 'checkpoint')
          return held.push({ send: () => client.send(raw), timestamp })
      }
      client.send(raw)
    })
  })
}
function observe() {
  const video = document.querySelector('video')
  const seeks = []
  let first,
    last,
    widest = 0,
    frames = 0
  function frame(now, meta) {
    const t = meta.mediaTime
    first ??= t
    widest = Math.max(widest, t - (last ?? t))
    last = t
    frames++
    video.requestVideoFrameCallback(frame)
  }
  video.requestVideoFrameCallback(frame)
  video.addEventListener('seeking', () => seeks.push(video.currentTime))
  window.readProbe = () => ({
    frames,
    first,
    last,
    widest,
    seeks,
    time: video.currentTime,
    paused: video.paused,
  })
}
try {
  for (const role of ['host', 'ordinary', 'checkpoint']) {
    const page = (pages[role] = await peerPage(browser))
    page.setDefaultTimeout(12000)
    await serveVideo(page)
    if (role !== 'host') await proxy(page, role)
    await page.goto(role === 'host' ? server.base : pages.host.url())
    await page.getByLabel('你的昵称').fill(role)
    await page
      .getByRole('button', {
        name: role === 'host' ? '创建并进入' : '进入房间',
      })
      .click()
    await page.waitForURL(/room\//)
  }
  const { host, ordinary, checkpoint } = pages
  await host.getByRole('button', { name: '粘贴选片' }).click()
  await host.getByLabel('视频链接').fill(link)
  await host.getByRole('button', { name: '放入房间' }).click()
  await host.getByText('3/3 可播放').waitFor()
  for (const p of Object.values(pages)) await p.evaluate(observe)
  active = true
  const toggle = () => host.locator('.player-picture').click()
  await toggle()
  await reach(host, 8)
  assert.equal(delayed.length, 2)
  for (const send of delayed) send()
  await reach(host, 11)
  output.before = await Promise.all([host, ordinary, checkpoint].map(time))
  for (const t of output.before.slice(1))
    assert.ok(t > 1 && t < 4, JSON.stringify(output.before))
  await toggle()
  const stopped = page =>
    page.waitForFunction(() => {
      const v = document.querySelector('video')
      return v.paused && !v.seeking
    })
  await stopped(ordinary)
  await stopped(host)
  await reach(checkpoint, 5)
  assert.equal(held.length, 1)
  const { timestamp, send } = held[0]
  output.target = timestamp
  await reach(checkpoint, timestamp - 0.03)
  send()
  await stopped(checkpoint)
  for (const [role, p] of Object.entries(pages))
    output[role] = await p.evaluate(() => window.readProbe())
  console.log(JSON.stringify(output))
  assert.ok(output.ordinary.seeks.some(t => t - output.before[1] > 7))
  assert.equal(output.checkpoint.seeks.length, 0)
  assert.ok(
    output.checkpoint.widest < 0.5 &&
      output.checkpoint.last >= timestamp - 0.25,
  )
  for (const role of ['ordinary', 'checkpoint'])
    assert.ok(Math.abs(output[role].time - timestamp) < 0.15)
} finally {
  await browser.close()
  await server.close()
}
