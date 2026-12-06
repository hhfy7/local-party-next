import { test, expect, type Browser } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { RoomHelper } from '../fixtures/room-helper'

// 文件传输使用完整 Chromium 的 WebRTC 网络栈。
test.use({ channel: 'chromium' })

const videoPath = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)
const expectedHash = createHash('sha256')
  .update(readFileSync(videoPath))
  .digest('hex')

async function withRoom(
  browser: Browser,
  mobile: boolean,
  run: (host: RoomHelper, guest: RoomHelper) => Promise<void>,
) {
  const viewport = mobile
    ? { width: 390, height: 844 }
    : { width: 1280, height: 800 }
  const first = await browser.newContext({ viewport })
  const second = await browser.newContext({ viewport })
  try {
    const host = new RoomHelper(await first.newPage())
    const guest = new RoomHelper(await second.newPage())
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(videoPath)
    await guest.joinRoom(url, '成员', true)
    await expect(
      guest.page.getByPlaceholder('聊点什么...').filter({ visible: true }),
    ).toBeVisible()
    await run(host, guest)
  } finally {
    await Promise.all([first.close(), second.close()])
  }
}

test.describe('P2P 房主向成员分享视频', () => {
  // 实际 ICE 协商最多等待 45 秒，还要给文件传输和播放断言留出时间。
  test.describe.configure({ timeout: 90_000 })
  for (const mobile of [false, true]) {
    test(
      (mobile ? '手机布局' : '桌面布局') +
        '：从邀请到字节一致的文件，再同步播放',
      async ({ browser }) => {
        await withRoom(browser, mobile, async (host, guest) => {
          await expect(
            guest.page.getByRole('button', { name: '分享当前视频给成员' }),
          ).toHaveCount(0)
          const hostVideo = host.page.locator('video')
          if (mobile)
            await hostVideo.evaluate((element: HTMLVideoElement) =>
              element.play(),
            )
          await host.shareVideo()
          if (mobile) {
            await host.page.setViewportSize({ width: 390, height: 420 })
            await expect(
              host.page.getByRole('textbox', { name: '聊天消息' }),
            ).toBeInViewport({ ratio: 1 })
            await expect(
              host.page.getByRole('button', { name: '取消传输' }),
            ).toBeInViewport()
            await host.page.setViewportSize({ width: 390, height: 844 })
          }
          const invite = guest.page.getByRole('dialog', {
            name: '收到视频分享',
          })
          await expect(invite).toContainText('small-video.mp4')
          await guest.acceptTransfer()
          const video = guest.page.locator('video')
          await expect(video).toHaveAttribute('src', /^blob:/, {
            timeout: 60_000,
          })
          const hash = await video.evaluate(
            async (element: HTMLVideoElement) => {
              const bytes = await (
                await fetch(element.currentSrc || element.src)
              ).arrayBuffer()
              const digest = await crypto.subtle.digest('SHA-256', bytes)
              return [...new Uint8Array(digest)]
                .map(byte => byte.toString(16).padStart(2, '0'))
                .join('')
            },
          )
          expect(hash).toBe(expectedHash)
          await expect(
            host.page
              .getByRole('region', { name: '文件传输' })
              .getByRole('status'),
          ).toHaveText('视频传输完成')
          if (!mobile)
            await hostVideo.evaluate((element: HTMLVideoElement) =>
              element.play(),
            )
          await expect(video).toHaveJSProperty('paused', false)
          await expect
            .poll(async () => {
              const [hostTime, guestTime] = await Promise.all([
                hostVideo.evaluate((el: HTMLVideoElement) => el.currentTime),
                video.evaluate((el: HTMLVideoElement) => el.currentTime),
              ])
              return Math.abs(hostTime - guestTime)
            })
            .toBeLessThan(2)
        })
      },
    )
  }
  test('拒绝或取消后可重新分享，收起面板不取消邀请', async ({ browser }) => {
    await withRoom(browser, false, async (host, guest) => {
      await host.shareVideo()
      const invite = guest.page.getByRole('dialog', { name: '收到视频分享' })
      await invite.getByRole('button', { name: '拒绝' }).click()
      const panel = host.page.getByRole('region', { name: '文件传输' })
      await expect(panel).toContainText('分享已被拒绝')
      await panel.getByRole('button', { name: '关闭' }).click()
      await expect(panel).toHaveCount(0)
      await host.shareVideo()
      await panel.getByRole('button', { name: '收起' }).click()
      await expect(invite).toBeVisible()
      await host.page.getByRole('button', { name: '展开传输进度' }).click()
      await panel.getByRole('button', { name: '取消传输' }).click()
      await expect(invite).toHaveCount(0)
      await host.shareVideo()
      await guest.acceptTransfer()
      await expect(guest.page.locator('video')).toHaveAttribute(
        'src',
        /^blob:/,
        { timeout: 60_000 },
      )
    })
  })
})

test('P2P 大文件超过内存上限后写入私有临时文件，换片后释放', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const { mkdtemp, copyFile, open, rm, stat } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const directory = await mkdtemp(join(tmpdir(), 'local-party-video-'))
  const path = join(directory, 'large.mp4')
  const size = 132 * 1024 ** 2
  await copyFile(videoPath, path)
  const length = (await stat(path)).size
  const header = Buffer.alloc(8)
  header.writeUInt32BE(size - length)
  header.write('free', 4)
  const handle = await open(path, 'r+')
  await handle.write(header, 0, 8, length)
  await handle.truncate(size)
  await handle.close()
  const host = await browser.newPage()
  const guest = await browser.newPage()
  try {
    const room = new RoomHelper(host)
    const member = new RoomHelper(guest)
    const { url } = await room.createRoom('房主用户')
    await member.joinRoom(url, '成员', true)
    await room.injectVideoFile(path)
    await room.shareVideo()
    await member.acceptTransfer()
    await expect(
      guest.getByRole('region', { name: '文件传输' }).getByRole('status'),
    ).toHaveText('视频传输完成', { timeout: 90_000 })
    await expect(guest.locator('video')).toBeVisible()
    const stored = () =>
      guest.evaluate(async () => {
        const root = await navigator.storage.getDirectory()
        const dir = await root.getDirectoryHandle('local-party-transfers')
        const sizes: number[] = []
        for await (const handle of dir.values()) {
          if (handle.kind === 'file') sizes.push((await handle.getFile()).size)
        }
        return sizes
      })
    expect(await stored()).toEqual([size])
    await guest.locator('#hidden-file-input').setInputFiles(videoPath)
    await expect.poll(stored).toEqual([])
  } finally {
    await Promise.all([host.close(), guest.close()])
    await rm(directory, { recursive: true, force: true })
  }
})
