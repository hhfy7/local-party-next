// Opt-in external playback, with two isolated sessions on a real room server.
import { chromium, expect } from '@playwright/test'
import { startProductionServer } from '../fixtures/production-server.mjs'
import {
  observeHostPlayback,
  publicVideos,
  verifyPublicPlayback,
  stablePlaybackGap,
} from '../fixtures/public-video.ts'

const server = await startProductionServer()
const seven = process.argv.includes('--seven')
const generic = process.argv.includes('--generic')
const late = seven || generic || process.argv.includes('--late')
const filter = process.argv.slice(2).find(arg => !arg.startsWith('--'))
const previousReselections = [
  'MP4',
  'WebM',
  'CloudFront MP4',
  'HLS 主清单',
  'HLS 媒体清单',
  'HLS 长片',
  'Google Cloud HLS',
]
const genericSamples = [
  [
    '公开 MP4',
    'https://mdn.github.io/learning-area/html/multimedia-and-embedding/video-and-audio-content/rabbit320.mp4',
  ],
  [
    '公开 WebM',
    'https://mdn.github.io/learning-area/html/multimedia-and-embedding/video-and-audio-content/rabbit320.webm',
  ],
  [
    '公开 HLS',
    'https://cdn.jsdelivr.net/gh/shaka-project/shaka-player@579fa7b79ddfa4e324b4ad57b163824b01247298/test/test/assets/hls-audio-only-variant/muxed_144.m3u8',
  ],
]
const extraSamples = [
  [
    'MDN MP4',
    'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
  ],
  [
    'MDN WebM',
    'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm',
  ],
  [
    'GitHub HLS',
    'https://raw.githubusercontent.com/shaka-project/shaka-player/579fa7b79ddfa4e324b4ad57b163824b01247298/test/test/assets/hls-audio-only-variant/muxed_144.m3u8',
  ],
  [
    'Google Cloud HLS',
    'https://storage.googleapis.com/shaka-demo-assets/angel-one-hls-apple/master.m3u8',
  ],
  [
    'CloudFront MP4',
    'https://d2zihajmogu5jn.cloudfront.net/elephantsdream/ed_hd.mp4',
  ],
]
const browser = await chromium.launch({
  channel: 'chromium',
  executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  proxy: process.env.HTTPS_PROXY && {
    server: process.env.HTTPS_PROXY,
    bypass: '127.0.0.1',
  },
})
try {
  for (const [name, link] of generic
    ? genericSamples
    : late
      ? [...publicVideos, ...extraSamples]
      : publicVideos) {
    if (filter && !name.includes(filter)) continue
    if (seven && !previousReselections.includes(name)) continue
    const host = await browser.newPage()
    const member = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    let step = 'join'
    const failures = new Set()
    const enter = async (page, owner) => {
      await page.goto(owner ? server.base : host.url())
      await page.getByPlaceholder('例如: Jack').fill(owner ? '房主' : '成员')
      await page
        .getByRole('button', { name: owner ? '创建并进入' : '进入房间' })
        .click()
      await page.getByRole('button', { name: '邀请朋友' }).waitFor()
    }
    try {
      for (const [i, p] of [host, member].entries()) {
        p.setDefaultTimeout(15000)
        p.on('requestfailed', r => {
          const u = new URL(r.url())
          if (u.protocol === 'https:')
            failures.add(u.hostname + ' ' + r.failure()?.errorText)
        })
        p.on('response', r => {
          const u = new URL(r.url())
          if (u.protocol === 'https:' && r.status() >= 400)
            failures.add(u.hostname + ' HTTP ' + r.status())
        })
        if (!i || !late) await enter(p, !i)
      }
      step = 'identify'
      await host.getByRole('button', { name: '粘贴选片' }).click()
      const input = host.getByLabel('视频链接')
      await input.focus()
      await host
        .context()
        .grantPermissions(['clipboard-write', 'clipboard-read'])
      await host.evaluate(text => navigator.clipboard.writeText(text), link)
      await host.keyboard.press('ControlOrMeta+v')
      await host.getByRole('button', { name: '放入房间', exact: true }).click()
      step = 'probe'
      await host.locator('video').waitFor({ timeout: 32000 })
      if (late) {
        step = 'late join'
        await expect(host.getByText('1/1 可播放')).toBeVisible({
          timeout: 32000,
        })
        const original = host.locator('video')
        const duration = await original.evaluate(v => v.duration)
        const position = Math.min(duration * 0.25, 5)
        await original.evaluate((v, t) => {
          v.currentTime = t
        }, position)
        await expect
          .poll(() => original.evaluate(v => !v.seeking && v.readyState >= 2))
          .toBe(true)
        const alreadyPlaying = duration > 15
        if (alreadyPlaying)
          await host.getByRole('button', { name: '播放', exact: true }).click()
        if (alreadyPlaying)
          await expect
            .poll(() => original.evaluate(v => v.currentTime))
            .toBeGreaterThan(position + 0.15)
        const checkHost = await observeHostPlayback(host)
        await enter(member, false)
        const peer = member.locator('video')
        const reselect = member.getByText(
          '无法确认原视频版本，请联系房主重新选片',
        )
        await expect
          .poll(
            async () =>
              (await reselect.isVisible()) ||
              (await peer.evaluate(v => v.videoWidth > 0 && v.readyState >= 2)),
            { timeout: 30000 },
          )
          .toBe(true)
        if (await reselect.isVisible()) {
          expect([
            'MP4',
            'WebM',
            'HLS 主清单',
            'HLS 媒体清单',
            'HLS 长片',
            'CloudFront MP4',
          ]).toContain(name)
          expect(
            await member.locator('video').evaluate(v => v.videoWidth),
          ).toBe(0)
          expect(
            await original.evaluate(v => v.currentTime),
          ).toBeGreaterThanOrEqual(position - 0.2)
          expect(await original.evaluate(v => v.paused)).toBe(!alreadyPlaying)
          await checkHost()
          console.log(JSON.stringify({ name, late: 'reselect' }))
          continue
        }
        if (!alreadyPlaying) {
          await checkHost()
          await expect
            .poll(async () =>
              Math.abs((await peer.evaluate(v => v.currentTime)) - position),
            )
            .toBeLessThan(0.5)
          await host.getByRole('button', { name: '播放', exact: true }).click()
        }
        const gap = await stablePlaybackGap(host, member, position + 0.3)
        if (alreadyPlaying) await checkHost()
        let resumedGapMs
        if (seven || generic) {
          await host.getByRole('button', { name: '暂停', exact: true }).click()
          await expect(peer).toHaveJSProperty('paused', true)
          const target = duration * 0.7
          await original.evaluate((v, t) => {
            v.currentTime = t
          }, target)
          await expect
            .poll(() =>
              peer.evaluate(
                (v, t) =>
                  !v.seeking &&
                  v.readyState >= 2 &&
                  Math.abs(v.currentTime - t) < 0.5,
                target,
              ),
            )
            .toBe(true)
          await host.getByRole('button', { name: '播放', exact: true }).click()
          resumedGapMs = await stablePlaybackGap(host, member, target + 0.3)
        }
        console.log(
          JSON.stringify({
            name,
            late: 'followed',
            gapMs: gap,
            resumedGapMs,
            alreadyPlaying,
          }),
        )
        continue
      }
      step = 'two decoders and playback'
      const result = await verifyPublicPlayback(host, member)
      if (name === 'HLS 长片') {
        expect(
          result.seeks.some(seek => seek.outside),
          '至少一次跳转越出双端已有缓冲',
        ).toBe(true)
      }
      console.log(JSON.stringify({ name, passed: true, ...result }))
      if (name === 'HLS 主清单' || name === 'HLS 长片') {
        const session = await member.context().newCDPSession(member)
        const main = host.locator('video'),
          other = member.locator('video')
        const initialWidth = await other.evaluate(v => v.videoWidth)
        if (name === 'HLS 主清单') {
          step = '码率切换'
          await session.send('Network.enable')
          await session.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 100,
            downloadThroughput: 130000,
            uploadThroughput: 125000,
          })
          await main.evaluate(v => {
            v.currentTime = v.duration * 0.88
          })
          await expect
            .poll(() => other.evaluate(v => v.videoWidth), { timeout: 60000 })
            .toBeLessThan(initialWidth)
        } else {
          step = '成员标签冻结恢复'
          await session.send('Page.setWebLifecycleState', { state: 'frozen' })
          const before = await main.evaluate(v => v.currentTime)
          await expect
            .poll(() => main.evaluate(v => v.currentTime))
            .toBeGreaterThan(before + 2)
          await session.send('Page.setWebLifecycleState', { state: 'active' })
        }
        let samples
        await expect
          .poll(
            async () => {
              samples = await Promise.all(
                [main, other].map(v =>
                  v.evaluate(e => ({
                    width: e.videoWidth,
                    time: e.currentTime,
                    ready: e.readyState,
                    paused: e.paused,
                  })),
                ),
              )
              return (
                samples.every(v => !v.paused && v.ready >= 3) &&
                Math.abs(samples[0].time - samples[1].time) < 0.5
              )
            },
            { timeout: 30000 },
          )
          .toBe(true)
        console.log(JSON.stringify({ name, step, initialWidth, samples }))
        await session.detach()
      }
    } catch (error) {
      const alert = await host.getByRole('alert').allTextContents()
      console.log(
        JSON.stringify({
          name,
          passed: false,
          step,
          alert,
          failures: [...failures],
          assertion: error.message.split('\n')[0].slice(0, 200),
          check: error.stack
            ?.split('\n')
            .find(line => line.includes('at verifyPublicPlayback'))
            ?.trim()
            .replace(/^.*public-video.ts:/, 'public-video.ts:'),
          players: await Promise.all(
            [host, member].map(p =>
              p
                .locator('video')
                .evaluate(v => ({
                  time: v.currentTime,
                  duration: v.duration,
                  ready: v.readyState,
                  paused: v.paused,
                  seeking: v.seeking,
                  buffered: Array.from(
                    { length: v.buffered.length },
                    (_, i) => [v.buffered.start(i), v.buffered.end(i)],
                  ),
                  error: v.error?.code,
                  rate: v.playbackRate,
                  tracks: Array.from(v.textTracks, t => ({
                    kind: t.kind,
                    mode: t.mode,
                    cues: t.cues?.length,
                    active: t.activeCues?.length,
                  })),
                }))
                .catch(() => null),
            ),
          ),
        }),
      )
      process.exitCode = 1
    } finally {
      await host.close()
      await member.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
