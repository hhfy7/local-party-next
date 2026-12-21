// Run after pnpm build. Supply only public, anonymous VOD samples.
// Output uses ordinal IDs so logs do not contain media addresses.
import { readFileSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'
import { startProductionServer } from '../fixtures/production-server.mjs'
import {
  publicVideos,
  stablePlaybackGap,
  verifyPublicPlayback,
} from '../fixtures/public-video.ts'

const late = process.argv.includes('--late')
const sampleFile = process.argv
  .find(arg => arg.startsWith('--samples='))
  ?.slice(10)
const samples = sampleFile
  ? JSON.parse(readFileSync(sampleFile, 'utf8'))
  : [
      'https://mdn.github.io/learning-area/html/multimedia-and-embedding/video-and-audio-content/rabbit320.mp4',
      ...publicVideos.slice(1).map(([, link]) => link),
    ]
if (!Array.isArray(samples) || samples.length === 0)
  throw Error('需要公开点播样本数组')
const totals = new Map()
const server = await startProductionServer()
const browser = await chromium.launch({
  channel: 'chromium',
  executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  proxy: process.env.HTTPS_PROXY && {
    server: process.env.HTTPS_PROXY,
    bypass: '127.0.0.1',
  },
})
async function enter(page, owner) {
  await page.getByPlaceholder('例如: Jack').fill(owner ? '房主' : '成员')
  await page
    .getByRole('button', { name: owner ? '创建并进入' : '进入房间' })
    .click()
  await page.getByRole('button', { name: '邀请朋友' }).waitFor()
}

async function lateJoin(host, member) {
  await expect(host.getByText('1/1 可播放')).toBeVisible({ timeout: 30000 })
  const video = host.locator('video')
  const position = await video.evaluate(
    v => (v.currentTime = Math.min(v.duration * 0.25, 5)),
  )
  await expect
    .poll(() => video.evaluate(v => !v.seeking && v.readyState >= 2))
    .toBe(true)
  await host.getByRole('button', { name: '播放', exact: true }).click()
  await member.goto(host.url())
  await enter(member, false)
  const reselect = member.getByText('无法确认原视频版本，请联系房主重新选片')
  // The member list can be hidden on mobile. Inspect the actual decoder.
  const guest = member.locator('video')
  await expect
    .poll(
      async () =>
        (await reselect.isVisible()) ||
        guest.evaluate(v => v.videoWidth > 0 && v.readyState >= 2),
      { timeout: 30000 },
    )
    .toBe(true)
  if (await reselect.isVisible()) {
    await expect(guest).toHaveJSProperty('videoWidth', 0)
    await host.getByRole('button', { name: '换片', exact: true }).click()
    await host.getByRole('button', { name: '重新确认当前链接' }).click()
    await host.getByRole('button', { name: '确认换片' }).click()
    await expect(host.getByText('2/2 可播放')).toBeVisible({ timeout: 30000 })
    await host.getByRole('button', { name: '播放', exact: true }).click()
    return {
      late: 'reselected',
      maxGapMs: await stablePlaybackGap(host, member, 0),
    }
  }
  return {
    late: 'followed',
    maxGapMs: await stablePlaybackGap(host, member, position),
  }
}

try {
  for (const [index, link] of samples.entries()) {
    const kind = /\.m3u8$/i.test(new URL(link).pathname) ? 'HLS' : 'MP4'
    const count = totals.get(kind) ?? { total: 0, passed: 0, reselected: 0 }
    totals.set(kind, count)
    count.total++
    const host = await browser.newPage()
    const member = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    let step = 'join'
    try {
      await host.goto(server.base)
      await enter(host, true)
      if (!late) {
        await member.goto(host.url())
        await enter(member, false)
      }
      step = 'identify'
      await host.getByRole('button', { name: '粘贴选片' }).click()
      await host.getByLabel('视频链接').fill(link)
      const publish = host.getByRole('button', {
        name: '放入房间',
        exact: true,
      })
      await expect(publish).toBeEnabled()
      step = 'publish'
      const start = performance.now()
      await publish.click()
      step = late ? 'late' : 'playback'
      const result = late
        ? await lateJoin(host, member)
        : await verifyPublicPlayback(host, member, start)
      if (result.late === 'reselected') count.reselected++
      else count.passed++
      console.log(JSON.stringify({ index, kind, ...result }))
    } catch (error) {
      const check = error.stack?.match(/public-video\.(?:ts|mjs):\d+/)?.[0]
      console.log(JSON.stringify({ index, kind, step, check, passed: false }))
      process.exitCode = 1
    } finally {
      await Promise.all([host.close(), member.close()])
    }
  }
  for (const [kind, count] of totals) {
    console.log(
      JSON.stringify({ kind, ...count, rate: count.passed / count.total }),
    )
  }
} finally {
  await browser.close()
  await server.close()
}
