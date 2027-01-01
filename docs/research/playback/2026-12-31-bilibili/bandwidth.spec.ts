import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  cdn,
  identify,
  offline,
  peerPage,
  serveRange,
} from '../../../../e2e/fixtures/online'
import { RoomHelper } from '../../../../e2e/fixtures/room-helper'

// A single byte budget across range requests. Reopening the URL cannot
// bypass the limit. Keep the MP4 index at the front for progressive playback.
async function limitedVideo(media: Buffer) {
  let available = 192 * 1024
  const server = createServer((req, res) => {
    const match = /^bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
    let offset = Number(match?.[1] || 0)
    const end = Math.min(
      Number(match?.[2] || media.length - 1),
      media.length - 1,
    )
    res.writeHead(206, {
      'Content-Type': 'video/mp4',
      'Content-Length': end - offset + 1,
      'Content-Range': 'bytes ' + offset + '-' + end + '/' + media.length,
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
    })
    function deliver() {
      const next = Math.min(available, end + 1)
      if (next <= offset) return
      res.write(media.subarray(offset, next))
      offset = next
      if (offset > end) res.end()
    }
    const timer = setInterval(deliver, 50)
    res.on('close', () => clearInterval(timer))
    deliver()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('没有测试端口')
  let trickle: ReturnType<typeof setInterval> | undefined
  return {
    url: 'http://127.0.0.1:' + address.port + '/movie.mp4',
    start() {
      trickle = setInterval(() => {
        available += 1024
      }, 250)
    },
    release() {
      clearInterval(trickle)
      available = media.length
    },
    close() {
      clearInterval(trickle)
      server.close()
      server.closeAllConnections()
    },
  }
}

// Only delay playing progress. Room membership, latency probes and explicit
// controls stay live. A snapshot requested by the client can also carry a beat.
async function delayProgress(page: Page) {
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const delays: number[] = []
  let delaying = true
  let fresh = 0
  await page.routeWebSocket(/\/socket\.io\//, client => {
    const upstream = client.connectToServer()
    upstream.onMessage(raw => {
      if (typeof raw === 'string' && raw.startsWith('42[')) {
        const [event, data] = JSON.parse(raw.slice(2))
        const packet =
          event === 'playback_updated'
            ? data
            : event === 'media_updated'
              ? data.playback
              : null
        if (packet?.kind === 'heartbeat' && packet.state === 'playing') {
          if (delaying) {
            const received = performance.now()
            const timer = setTimeout(() => {
              timers.delete(timer)
              delays.push(Math.round(performance.now() - received))
              client.send(raw)
            }, 1800)
            timers.add(timer)
            return
          }
          fresh++
        }
      }
      client.send(raw)
    })
  })
  return {
    delays,
    async recover() {
      delaying = false
      await expect.poll(() => fresh).toBeGreaterThan(0)
    },
    close() {
      for (const timer of timers) clearTimeout(timer)
    },
  }
}

async function watch(video: Locator) {
  await video.evaluate((v: HTMLVideoElement) => {
    v.dataset.events = ''
    let resumed: number | undefined
    v.addEventListener('playing', () => {
      if (v.dataset.events?.includes('waiting')) resumed = performance.now()
    })
    v.addEventListener('ratechange', () => {
      if (v.playbackRate > 1 && resumed !== undefined && !v.dataset.correction)
        v.dataset.correction = String(Math.round(performance.now() - resumed))
    })
    for (const event of [
      'playing',
      'waiting',
      'seeking',
      'pause',
      'ratechange',
    ])
      v.addEventListener(event, () => {
        v.dataset.events += ' ' + event
      })
  })
}

const sample = (video: Locator) =>
  video.evaluate((v: HTMLVideoElement) => {
    const t = v.currentTime
    const b = v.buffered
    let ahead = 0
    for (let i = 0; i < b.length; i++)
      if (b.start(i) <= t && t < b.end(i)) ahead = b.end(i) - t
    return {
      t,
      ahead,
      rate: v.playbackRate,
      ready: v.readyState,
      events: v.dataset.events,
      correctionMs: Number(v.dataset.correction) || null,
    }
  })

for (const order of ['仅限速', '心跳先恢复', '媒体先恢复', '慢端与片尾']) {
  test(
    '成员缓存耗尽后从原处继续，房主连续播放 · ' + order,
    async ({ page, browser }) => {
      test.setTimeout(75000)
      const media = readFileSync(process.env.WEAK_NETWORK_MP4!)
      await offline(page)
      const { url } = await new RoomHelper(page).createRoom('房主用户')
      const guest = await peerPage(browser)
      const slowEnd = order === '慢端与片尾'
      const control =
        order === '仅限速' || slowEnd ? undefined : await delayProgress(guest)
      const stream = await limitedVideo(media)
      try {
        await page.route(cdn, route => serveRange(route, media))
        await guest.route(cdn, route =>
          route.fulfill({ status: 302, headers: { location: stream.url } }),
        )
        await new RoomHelper(guest).joinRoom(url, '成员甲')
        await identify(page)
        await page.getByRole('button', { name: '放入房间' }).click()
        await expect(page.getByText('2/2 可播放')).toBeVisible({
          timeout: 12000,
        })
        const host = page.locator('video')
        const member = guest.locator('video')
        const both = async () => ({
          host: await sample(host),
          member: await sample(member),
        })
        await watch(host)
        await watch(member)
        const start = await both()
        stream.start()
        await page.getByRole('button', { name: '播放', exact: true }).click()
        // Initial alignment can seek before the first decoded frame. Keep
        // startup events separate from interruptions of continuous viewing.
        await expect
          .poll(async () => {
            const { host, member } = await both()
            return Math.min(host.t, member.t)
          })
          .toBeGreaterThan(1)
        const startup = await both()
        expect(startup.member.ahead).toBeGreaterThan(2)
        for (const video of [host, member]) {
          await video.evaluate(v => {
            v.dataset.events = ''
            delete v.dataset.correction
          })
        }
        await expect
          .poll(async () => (await sample(member)).events, { timeout: 15000 })
          .toMatch(/waiting/)
        const stalled = await both()
        expect(stalled.member.ahead).toBeLessThan(0.5)
        await expect
          .poll(async () => (await sample(host)).t, {
            timeout: slowEnd ? 16000 : 5000,
          })
          .toBeGreaterThan(stalled.host.t + (slowEnd ? 11 : 2))
        if (control) expect(control.delays.length).toBeGreaterThanOrEqual(2)
        if (order === '心跳先恢复') await control!.recover()
        const before = await both()
        expect(before.member.t - stalled.member.t).toBeLessThan(0.2)
        stream.release()
        await expect
          .poll(async () => (await sample(member)).t, { timeout: 8000 })
          .toBeGreaterThan(before.member.t + 3)
        const mediaReady = await sample(member)
        if (order === '媒体先恢复') {
          expect(mediaReady.rate).toBe(1)
          expect(mediaReady.correctionMs).toBeNull()
          await control!.recover()
        }
        if (control)
          await expect
            .poll(async () => (await sample(member)).rate, { timeout: 6500 })
            .toBeGreaterThan(1)
        const resumed = await both()
        expect(resumed.member.events).toMatch(/waiting.*playing/)
        expect(resumed.member.events).not.toMatch(/seeking|pause/)
        expect(resumed.host.events).not.toMatch(/seeking|pause|waiting/)
        let ending
        if (slowEnd) {
          expect(resumed.host.t - resumed.member.t).toBeGreaterThan(8)
          // Keep the last presented media timestamp before the end seek.
          await member.evaluate((v: HTMLVideoElement) => {
            function frame(_now: number, metadata: VideoFrameCallbackMetadata) {
              if (v.seeking || v.dataset.events?.includes('seeking')) return
              v.dataset.lastFrame = String(metadata.mediaTime)
              v.requestVideoFrameCallback(frame)
            }
            v.requestVideoFrameCallback(frame)
          })
          await expect(host).toHaveJSProperty('ended', true, { timeout: 14000 })
          await expect(member).toHaveJSProperty('paused', true)
          const lastFrame = Number(await member.getAttribute('data-last-frame'))
          ending = { lastFrame, ...(await both()) }
          expect(lastFrame).toBeGreaterThan(resumed.member.t)
          expect(ending.member.t).toBeCloseTo(ending.host.t, 1)
          expect(ending.member.t - lastFrame).toBeGreaterThan(8)
          expect(ending.member.events?.match(/seeking/g)).toHaveLength(1)
        }
        console.log(
          JSON.stringify({
            order,
            delays: control?.delays,
            start,
            startup,
            stalled,
            before,
            mediaReady,
            resumed,
            ending,
          }),
        )
        if (control) {
          expect(control.delays.every(ms => ms >= 1790)).toBe(true)
          expect(resumed.member.correctionMs).toBeGreaterThanOrEqual(1990)
          expect(resumed.member.rate).toBeLessThanOrEqual(1.04)
        }
      } finally {
        control?.close()
        stream.close()
        await guest.close()
      }
    },
  )
}
