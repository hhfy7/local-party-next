import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { testVideo } from '../fixtures/sized-video'

test.describe('Video Playback Controls', () => {
  test.beforeEach(async ({ page }) => {
    const helper = new RoomHelper(page)
    await helper.createRoom('TestUser')
    await helper.injectVideoFile(testVideo)
    const video = page.locator('video')
    await expect(video).toBeVisible()
    await video.evaluate(async (v: HTMLVideoElement) => {
      await v.play()
      v.dataset.seeks = '0'
      v.dataset.seekTarget = '0'
      v.addEventListener('seeked', () => {
        v.dataset.seeks = String(Number(v.dataset.seeks) + 1)
        v.dataset.seekTarget = String(v.currentTime)
      })
    })
    await expect(video).toHaveJSProperty('paused', false)
  })

  test('点击原生时间轴有真实 seek，播放不中断', async ({ page }) => {
    const video = page.locator('video')
    const box = await video.boundingBox()
    expect(box).not.toBeNull()
    // Video has native Chromium controls; hover reveals the actual timeline.
    await video.hover({
      position: { x: box!.width * 0.65, y: box!.height - 22 },
    })
    await video.click({
      position: { x: box!.width * 0.65, y: box!.height - 22 },
    })
    await expect
      .poll(async () => Number(await video.getAttribute('data-seeks')))
      .toBeGreaterThan(0)
    const target = Number(await video.getAttribute('data-seek-target'))
    const duration = await video.evaluate((v: HTMLVideoElement) => v.duration)
    expect(target).toBeGreaterThan(duration * 0.55)
    expect(target).toBeLessThan(duration * 0.75)
    await expect(video).toHaveJSProperty('paused', false)
    const seconds = String(Math.floor(target) % 60).padStart(2, '0')
    await expect(
      page.getByText('跳转到了 00:' + seconds, { exact: true }),
    ).toBeVisible()
    // Chromium may briefly emit native pause during a scrub; the room must not
    // announce a pause or leave the player paused for that seek.
    await expect(page.getByText('暂停了视频', { exact: true })).toHaveCount(0)
  })

  test('方向键触发准确的正反 5 秒跳转和服务端聊天反馈', async ({ page }) => {
    const video = page.locator('video')
    await video.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 8
    })
    await expect
      .poll(async () => Number(await video.getAttribute('data-seeks')))
      .toBeGreaterThan(0)
    await page.getByRole('region', { name: '视频播放器' }).focus()
    for (const key of ['ArrowRight', 'ArrowLeft']) {
      const before = await video.evaluate((v: HTMLVideoElement) => ({
        time: v.currentTime,
        seeks: Number(v.dataset.seeks),
      }))
      await page.keyboard.press(key)
      await expect
        .poll(async () => Number(await video.getAttribute('data-seeks')))
        .toBeGreaterThan(before.seeks)
      const target = Number(await video.getAttribute('data-seek-target'))
      const distance = (key === 'ArrowRight' ? 1 : -1) * (target - before.time)
      expect(distance).toBeGreaterThan(4.5)
      expect(distance).toBeLessThan(5.8)
      const seconds = String(Math.floor(target) % 60).padStart(2, '0')
      await expect(
        page.getByText('跳转到了 00:' + seconds, { exact: true }).last(),
      ).toBeVisible()
      await expect(video).toHaveJSProperty('paused', false)
    }
  })
})
