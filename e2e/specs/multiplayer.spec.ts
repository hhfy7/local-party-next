import { test, expect, type BrowserContext } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)

test('含房主七人，第八位满房，房主离开时优先移交给已匹配的成员并保留影片', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const contexts: BrowserContext[] = []
  const newMember = async () => {
    const context = await browser.newContext()
    contexts.push(context)
    return new RoomHelper(await context.newPage())
  }
  try {
    const host = await newMember()
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(file)
    const members = []
    for (let i = 1; i <= 6; i++) {
      const member = await newMember()
      await member.joinRoom(url, `成员${i}`, true)
      await expect(
        member.page.getByRole('textbox', { name: '聊天消息' }),
      ).toBeVisible()
      members.push(member)
    }
    await expect(host.page.getByRole('article')).toHaveCount(7)
    await expect(host.page.getByText('7 人在线', { exact: true })).toBeVisible()
    const extra = await newMember()
    await extra.page.goto(url)
    await extra.page.getByPlaceholder('例如: Jack').fill('第八位')
    await extra.page.getByRole('button', { name: '进入房间' }).click()
    await expect(extra.page.getByRole('alert')).toContainText('上限7人')
    const matched = members[2]
    await matched.injectVideoFile(file)
    await expect(host.page.getByText('2/7 就绪')).toBeVisible()
    const subtitle = {
      name: 'sample.vtt',
      mimeType: 'text/vtt',
      buffer: Buffer.from(
        'WEBVTT\n\n00:00:01.000 --> 00:00:10.000\n一起观影\n',
      ),
    }
    await host.page.getByLabel('选择字幕文件').setInputFiles(subtitle)
    await expect(matched.page.locator('video track')).toHaveAttribute(
      'src',
      /^blob:/,
    )
    const hostVideo = host.page.locator('video')
    await hostVideo.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 8
      v.playbackRate = 1.75
    })
    await expect
      .poll(() =>
        matched.page
          .locator('video')
          .evaluate((v: HTMLVideoElement) => v.currentTime),
      )
      .toBeCloseTo(8, 1)
    await expect(matched.page.locator('video')).toHaveJSProperty(
      'playbackRate',
      1.75,
    )
    await host.page.getByRole('button', { name: '离开房间' }).click()
    await expect(host.page).not.toHaveURL(/\/room\//)
    await expect(
      matched.page.getByRole('article', { name: '成员3' }),
    ).toContainText('房主')
    await expect(matched.page.locator('video track')).toHaveAttribute(
      'src',
      /^blob:/,
    )
    await expect(matched.page.locator('video')).toHaveJSProperty(
      'playbackRate',
      1.75,
    )
    await expect(matched.page.locator('video')).toHaveJSProperty('paused', true)
    await expect(matched.page.getByRole('article')).toHaveCount(6)
    await extra.page.getByRole('button', { name: '进入房间' }).click()
    await expect(
      extra.page.getByRole('textbox', { name: '聊天消息' }),
    ).toBeVisible()
    await expect(matched.page.getByRole('article')).toHaveCount(7)
    await expect(
      members[0].page.getByRole('heading', { name: '与房主匹配影片' }),
    ).toBeVisible()
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})

test('1.75倍速稳定跟随十秒、无周期性硬 seek，主动本地观看不受房主控制', async ({
  browser,
}) => {
  test.setTimeout(60_000)
  const host = new RoomHelper(await browser.newPage())
  const guest = new RoomHelper(await browser.newPage())
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(file)
    await guest.joinRoom(url, '成员')
    await guest.injectVideoFile(file)
    const hv = host.page.locator('video'),
      gv = guest.page.locator('video')
    for (const rate of [1, 1.25, 1.75, 2]) {
      await hv.evaluate((v: HTMLVideoElement, rate) => {
        v.pause()
        v.currentTime = 2
        v.playbackRate = rate
      }, rate)
      await expect(gv).toHaveJSProperty('playbackRate', rate)
      await expect
        .poll(() => gv.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeCloseTo(2, 1)
      await expect
        .poll(() =>
          gv.evaluate((v: HTMLVideoElement) => v.readyState >= 3 && !v.seeking),
        )
        .toBe(true)
      await hv.evaluate((v: HTMLVideoElement) => v.play())
      await expect(gv).toHaveJSProperty('paused', false)
      await expect
        .poll(async () => {
          const [a, b] = await Promise.all([
            hv.evaluate((v: HTMLVideoElement) => v.currentTime),
            gv.evaluate((v: HTMLVideoElement) => v.currentTime),
          ])
          return Math.abs(a - b)
        })
        .toBeLessThanOrEqual(0.25)
      await gv.evaluate((v: HTMLVideoElement) => {
        v.dataset.seeks = '0'
        v.onseeking = () => {
          v.dataset.seeks = String(Number(v.dataset.seeks) + 1)
        }
      })
      const samples = []
      for (let i = 0; i < (rate === 1.75 ? 20 : 5); i++) {
        await host.page.waitForTimeout(500)
        const [a, b] = await Promise.all([
          hv.evaluate((v: HTMLVideoElement) => v.currentTime),
          gv.evaluate((v: HTMLVideoElement) => v.currentTime),
        ])
        samples.push(Math.abs(a - b))
      }
      samples.sort((a, b) => a - b)
      const p95 = samples[Math.ceil(samples.length * 0.95) - 1]
      console.log(`rate ${rate}: drift p95 ${Math.round(p95 * 1000)}ms`)
      expect(p95).toBeLessThanOrEqual(0.25)
      expect(Number(await gv.getAttribute('data-seeks'))).toBe(0)
      await hv.evaluate((v: HTMLVideoElement) => v.pause())
      await expect(gv).toHaveJSProperty('paused', true)
    }
    await hv.evaluate((v: HTMLVideoElement) => v.play())
    await expect(gv).toHaveJSProperty('paused', false)
    await gv.evaluate((v: HTMLVideoElement) => {
      v.pause()
      v.currentTime = 4
    })
    const catchup = guest.page.getByRole('button', { name: /追赶房主/ })
    await expect(catchup).toBeVisible()
    await hv.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 12
      v.playbackRate = 1.25
    })
    await expect(gv).toHaveJSProperty('paused', true)
    await expect(gv).toHaveJSProperty('currentTime', 4)
    await catchup.click()
    await expect(gv).toHaveJSProperty('paused', false)
    await expect
      .poll(() => gv.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(12)
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
  }
})
