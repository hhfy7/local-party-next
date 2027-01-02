// Optional network check for a public video. Never log signed URLs.
import assert from 'node:assert/strict'
import { chromium, expect, type Page } from '@playwright/test'
import { startProductionServer } from '../fixtures/production-server.mts'

const link = process.argv[2] ?? 'https://www.bilibili.com/video/BV1B7411m7LV/'
const server = await startProductionServer()
const browser = await chromium.launch({
  channel: 'chromium',
  ...(process.env.PLAYWRIGHT_CHROMIUM && {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  }),
  ...(process.env.HTTPS_PROXY && {
    proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1' },
  }),
})
try {
  const host = await browser.newPage()
  const member = await browser.newPage()
  for (const page of [host, member]) {
    const role = page === host ? 'host' : 'member'
    page.setDefaultTimeout(20000)
    page.on('response', response => {
      if (response.request().resourceType() === 'media')
        console.log(
          role,
          response.status(),
          response.headers()['content-range'],
        )
    })
    await page.goto(page === host ? server.base : host.url())
    await page.getByLabel('你的昵称').fill(role)
    await page
      .getByRole('button', { name: page === host ? '创建并进入' : '进入房间' })
      .click()
    await page.waitForURL(/room\//)
  }
  await host.getByRole('button', { name: '粘贴视频链接' }).click()
  await host.getByLabel('视频链接').fill(link)
  await host.getByRole('button', { name: '选这部' }).click()
  await host.getByText('2/2 可播放').waitFor({ timeout: 60000 })
  const read = (page: Page) =>
    page
      .locator('video')
      .evaluate(
        (
          video: HTMLVideoElement & { webkitAudioDecodedByteCount: number },
        ) => ({
          width: video.videoWidth,
          height: video.videoHeight,
          paused: video.paused,
          ready: video.readyState,
          duration: video.duration,
          time: video.currentTime,
          frames: video.getVideoPlaybackQuality().totalVideoFrames,
          audio: video.webkitAudioDecodedByteCount,
          buffered: Array.from(
            { length: video.buffered.length },
            (_, i) => [video.buffered.start(i), video.buffered.end(i)] as const,
          ),
        }),
      )
  const sample = () => Promise.all([read(host), read(member)])
  const toggle = () => host.locator('.player-picture').click()
  await toggle()
  await expect
    .poll(
      async () =>
        (await sample()).every(v => v.time > 1 && v.frames > 0 && v.audio > 0),
      { timeout: 30000 },
    )
    .toBe(true)
  await toggle()
  await expect
    .poll(async () => (await sample()).every(v => v.paused))
    .toBe(true)
  const before = await sample()
  console.log('Before seek', JSON.stringify(before))
  const slider = host.getByRole('slider', { name: '播放进度' })
  const box = await slider.boundingBox()
  assert.ok(box)
  const fraction = 0.82
  const target = before[0].duration * fraction
  const tolerance = Math.max(1, before[0].duration / box.width)
  for (const v of before)
    expect(v.buffered.some(([a, b]) => a <= target && target < b)).toBe(false)
  await host.mouse.click(box.x + box.width * fraction, box.y + box.height / 2)
  await expect
    .poll(
      async () =>
        (await sample()).every(
          v =>
            Math.abs(v.time - target) <= tolerance &&
            v.paused &&
            v.buffered.some(([a, b]) => a <= v.time && v.time < b),
        ),
      { timeout: 30000 },
    )
    .toBe(true)
  const paused = await sample()
  await toggle()
  await expect
    .poll(
      async () => {
        const playing = await sample()
        return (
          Math.abs(playing[0].time - playing[1].time) < 0.5 &&
          playing.every((v, i) => {
            const previous = paused[i]
            assert.ok(previous)
            return (
              !v.paused &&
              v.ready >= 3 &&
              v.time > previous.time + 1 &&
              v.frames > previous.frames &&
              v.audio > previous.audio
            )
          })
        )
      },
      { timeout: 30000 },
    )
    .toBe(true)
  console.log('After seek', JSON.stringify(await sample()))
} finally {
  await browser.close()
  await server.close()
}
