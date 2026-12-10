import { test, expect, type Browser } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { RoomHelper } from '../fixtures/room-helper'
import { sizedVideo } from '../fixtures/sized-video'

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
            await host.page.setViewportSize({ width: 320, height: 270 })
            await expect(
              host.page.getByRole('textbox', { name: '聊天消息' }),
            ).toBeInViewport({ ratio: 1 })
            await expect(
              host.page.getByRole('button', { name: '取消传输' }),
            ).toBeInViewport({ ratio: 1 })
            await host.page.setViewportSize({ width: 390, height: 844 })
          }
          const invite = guest.page
            .getByRole('log')
            .getByRole('region', { name: '文件传输' })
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
  test('拒绝、取消和重试独立留在聊天，标记可打开卡片并保持播放位置', async ({
    browser,
  }) => {
    await withRoom(browser, false, async (host, guest) => {
      const history = host.page
        .getByRole('log')
        .getByRole('region', { name: '文件传输' })
      const invitations = guest.page
        .getByRole('log')
        .getByRole('region', { name: '文件传输' })
      await guest.page.getByRole('button', { name: '收起房间侧栏' }).click()
      await host.shareVideo()
      await invitations.getByRole('button', { name: '拒绝' }).click()
      await expect(history.getByRole('status')).toHaveText('分享已被拒绝')
      const video = host.page.locator('video')
      await video.evaluate((v: HTMLVideoElement) => {
        v.currentTime = Math.min(3, v.duration / 2)
      })
      const before = await video.evaluate(
        (v: HTMLVideoElement) => v.currentTime,
      )
      await host.page.getByRole('button', { name: '收起房间侧栏' }).click()
      await host.page.getByRole('button', { name: /查看分享/ }).click()
      await expect(history).toBeFocused()
      expect(await video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBe(
        before,
      )
      await host.shareVideo()
      await host.page.getByRole('button', { name: '清空聊天记录' }).click()
      await host.page
        .getByRole('dialog')
        .getByRole('button', { name: '清空', exact: true })
        .click()
      await expect(invitations).toHaveCount(1)
      await history.getByRole('button', { name: '取消传输' }).click()
      await expect(invitations.last().getByRole('status')).toHaveText(
        '分享已取消',
      )
      await expect(
        invitations.getByRole('button', { name: '接受' }),
      ).toHaveCount(0)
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

for (const mib of [128, 132, 516]) {
  test(`P2P ${mib}MiB 文件完整校验及存储边界，换片后释放`, async ({
    browser,
  }) => {
    test.setTimeout(240_000)
    const { path, size, cleanup } = await sizedVideo(mib)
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
      ).toHaveText('视频传输完成', { timeout: 200_000 })
      await expect(guest.locator('video')).toBeVisible()
      const stored = () =>
        guest.evaluate(async () => {
          const root = await navigator.storage.getDirectory()
          let dir: FileSystemDirectoryHandle
          try {
            dir = await root.getDirectoryHandle('local-party-transfers')
          } catch {
            return []
          }
          const sizes: number[] = []
          for await (const handle of dir.values()) {
            if (handle.kind === 'file')
              sizes.push((await handle.getFile()).size)
          }
          return sizes
        })
      expect(await stored()).toEqual(mib === 128 ? [] : [size])
      const receivedSize = await guest
        .locator('video')
        .evaluate(async (video: HTMLVideoElement) => {
          const response = await fetch(video.src, {
            headers: { Range: 'bytes=0-0' },
          })
          await response.arrayBuffer()
          return Number(
            response.headers.get('content-range')?.split('/').at(-1),
          )
        })
      // OPFS receiver hands over a File only after full SHA-256 and server completion.
      expect(receivedSize).toBe(size)
      await guest.locator('#hidden-file-input').setInputFiles(videoPath)
      await expect.poll(stored).toEqual([])
    } finally {
      await Promise.all([host.close(), guest.close()])
      await cleanup()
    }
  })
}

test('P2P 五人分两批分享，独立拒绝、排队、聊天及主题切换', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const { path, cleanup } = await sizedVideo(64)
  const host = new RoomHelper(await browser.newPage())
  const guests = await Promise.all(
    [1, 2, 3, 4].map(async () => new RoomHelper(await browser.newPage())),
  )
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(path)
    for (let i = 0; i < guests.length; i++)
      await guests[i].joinRoom(url, `成员${i + 1}`, true)
    await expect(host.page.getByRole('article')).toHaveCount(5)
    await host.shareVideo()
    const picker = host.page.getByRole('dialog', { name: '分享影片' })
    await expect(
      picker.getByRole('button', { name: '邀请 0 位成员' }),
    ).toBeDisabled()
    await picker.getByLabel('邀请 成员1').check()
    await picker.getByLabel('邀请 成员2').check()
    await expect(picker.getByLabel('邀请 成员3')).toBeDisabled()
    await picker.getByRole('button', { name: '邀请 2 位成员' }).click()
    await expect(
      guests[0].page.getByRole('button', { name: '接受', exact: true }),
    ).toBeVisible()
    await expect(
      guests[2].page.getByRole('button', { name: '接受', exact: true }),
    ).toHaveCount(0)
    await host.shareVideo()
    await expect(picker.getByText('已有邀请')).toHaveCount(2)
    await picker.getByLabel('邀请 成员3').check()
    await picker.getByLabel('邀请 成员4').check()
    await picker.getByRole('button', { name: '邀请 2 位成员' }).click()
    for (const guest of guests) {
      await expect(
        guest.page.getByRole('log').getByRole('region', { name: '文件传输' }),
      ).toHaveCount(4)
      await expect(
        guest.page.getByRole('button', { name: '接受', exact: true }),
      ).toHaveCount(1)
    }
    await guests[3].page
      .getByRole('button', { name: '拒绝', exact: true })
      .click()
    await expect(
      host.page
        .getByRole('region', { name: '文件传输' })
        .filter({ hasText: '成员4' }),
    ).toContainText('分享已被拒绝')
    await Promise.all(guests.slice(0, 3).map(guest => guest.acceptTransfer()))
    await expect(
      host.page.getByText('等待发送槽位', { exact: true }),
    ).toBeVisible()
    await host.page
      .getByRole('textbox', { name: '聊天消息' })
      .fill('传输期间仍然可以聊天')
    await host.page.getByRole('button', { name: '发送消息' }).click()
    await host.page
      .getByRole('combobox', { name: '放映室主题' })
      .selectOption('dark')
    await expect(
      guests[0].page.getByText('传输期间仍然可以聊天', { exact: true }),
    ).toBeVisible()
    await Promise.all(
      guests.slice(0, 3).map(async (guest, i) => {
        await expect(
          guest.page
            .getByRole('region', { name: '文件传输' })
            .filter({ hasText: '成员' + (i + 1) })
            .getByRole('status'),
        ).toHaveText('视频传输完成', { timeout: 120_000 })
        await expect(guest.page.locator('video')).toHaveAttribute(
          'src',
          /^blob:/,
        )
      }),
    )
    await expect(host.page.getByText('4/5 就绪')).toBeVisible()
  } finally {
    await Promise.all([host.page.close(), ...guests.map(g => g.page.close())])
    await cleanup()
  }
})

test('P2P 接收过程中主动换片使旧传输结果失效', async ({ browser }) => {
  test.setTimeout(120_000)
  const { path, cleanup } = await sizedVideo(132)
  const host = new RoomHelper(await browser.newPage())
  const guest = new RoomHelper(await browser.newPage())
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(path)
    await guest.joinRoom(url, '成员')
    await host.shareVideo()
    await guest.acceptTransfer()
    await guest.page.locator('#hidden-file-input').setInputFiles(videoPath)
    await expect(
      host.page.getByRole('region', { name: '文件传输' }).getByRole('status'),
    ).toHaveText('分享已取消')
    await expect(
      guest.page.getByRole('heading', { name: '选择房主的视频' }),
    ).toBeVisible()
    const local = guest.page.locator('video')
    await expect(local).toHaveAttribute('src', /^blob:/)
    await expect
      .poll(() =>
        local.evaluate(async (v: HTMLVideoElement) => {
          const bytes = await (await fetch(v.src)).arrayBuffer()
          return bytes.byteLength
        }),
      )
      .toBe(readFileSync(videoPath).byteLength)
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
    await cleanup()
  }
})
