import { test, expect, type WebSocketRoute } from '@playwright/test'
import { AuthHelper } from '../fixtures/auth-helper'
import { RoomHelper } from '../fixtures/room-helper'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'

const videoPath = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)

test('@quick 房主播放中跳转，成员随后打开同一文件并跟随播放、暂停', async ({
  browser,
}) => {
  const hostContext = await browser.newContext()
  const guestContext = await browser.newContext()
  try {
    const host = new RoomHelper(await hostContext.newPage())
    const guest = new RoomHelper(await guestContext.newPage())
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(videoPath)
    await guest.joinRoom(url, '访客用户')
    const hostVideo = host.page.locator('video')
    await hostVideo.evaluate(async (video: HTMLVideoElement) => {
      await video.play()
      video.currentTime = 8
    })
    await expect(
      guest.page.getByText(/跳转到了 00:0[89]/).filter({ visible: true }),
    ).toBeVisible()
    await guest.injectVideoFile(videoPath)
    const guestVideo = guest.page.locator('video')
    await expect(guestVideo).toHaveJSProperty('paused', false)
    await expect
      .poll(() => guestVideo.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThanOrEqual(8)
    await hostVideo.evaluate((v: HTMLVideoElement) => v.pause())
    await expect(guestVideo).toHaveJSProperty('paused', true)
    const hostTime = await hostVideo.evaluate(
      (v: HTMLVideoElement) => v.currentTime,
    )
    expect(
      Math.abs(
        hostTime -
          (await guestVideo.evaluate((v: HTMLVideoElement) => v.currentTime)),
      ),
    ).toBeLessThan(1)

    await hostVideo.evaluate((v: HTMLVideoElement) => v.play())
    await expect(guestVideo).toHaveJSProperty('paused', false)
    const original = await readFile(videoPath)
    // 同名同大小，内容有差异。末尾的 free box 不改变视频的可播放性。
    const file = (marker: number) => ({
      name: 'small-video.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.concat([
        original,
        Buffer.from([0, 0, 0, 9, 102, 114, 101, 101, marker]),
      ]),
    })
    const nextVideo = file(2)
    const hostInput = host.page.locator('#hidden-file-input')
    const guestInput = guest.page.locator('#hidden-file-input')
    await hostInput.setInputFiles(file(1))
    await host.page.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
    await expect(
      guest.page.getByRole('heading', { name: '房主选了本地视频' }),
    ).toBeVisible()
    await expect(guestVideo).toHaveJSProperty('paused', true)
    await guestInput.setInputFiles(file(1))
    await expect(guestVideo).toBeVisible()
    await hostInput.setInputFiles(nextVideo)
    await host.page.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
    await expect(
      guest.page.getByRole('heading', { name: '房主选了本地视频' }),
    ).toBeVisible()
    await expect(hostVideo).toHaveJSProperty('currentTime', 0)
    const playMessages = guest.page
      .getByText('开始了播放', { exact: true })
      .filter({ visible: true })
    const previousPlays = await playMessages.count()
    await hostVideo.evaluate((v: HTMLVideoElement) => v.play())
    await expect(playMessages).toHaveCount(previousPlays + 1)
    await expect(guestVideo).toHaveJSProperty('paused', true)
    await guestInput.setInputFiles(nextVideo)
    await expect(guestVideo).toBeVisible()
    await expect(guestVideo).toHaveJSProperty('paused', false)
  } finally {
    await hostContext.close()
    await guestContext.close()
  }
})

test('密码房的房主在 WebSocket 短断后保留文件，重入后可以再次控制成员播放', async ({
  browser,
}) => {
  const hostContext = await browser.newContext()
  const guestContext = await browser.newContext()
  try {
    const host = new AuthHelper(await hostContext.newPage())
    const guest = new AuthHelper(await guestContext.newPage())
    const connections: Array<{
      client: WebSocketRoute
      server: WebSocketRoute
    }> = []
    await host.page.routeWebSocket(/\/socket\.io\//, client => {
      connections.push({ client, server: client.connectToServer() })
    })
    const { url } = await host.createProtectedRoom('房主用户', '3141')
    await guest.joinProtectedRoom(url, 'Guest', '3141')
    await host.injectVideoFile(videoPath)
    await guest.injectVideoFile(videoPath)
    await expect(host.page.getByText('2/2 可播放')).toBeVisible()
    const hostName = guest.page
      .getByText('房主用户', { exact: true })
      .filter({ visible: true })
      .first()
    await expect(hostName).toBeVisible()
    await expect.poll(() => connections.length).toBe(1)
    const connection = connections[0]
    if (!connection) throw new Error('未捕获房主连接')
    await Promise.all([connection.server.close(), connection.client.close()])
    await expect(hostName).toHaveCount(0)
    await expect(hostName).toBeVisible({ timeout: 10000 })
    await host.verifyIdentity(true)
    await host.page.locator('video').evaluate((v: HTMLVideoElement) => v.play())
    await expect(guest.page.locator('video')).toHaveJSProperty('paused', false)
  } finally {
    await hostContext.close()
    await guestContext.close()
  }
})
