import { type Browser, Page, expect } from '@playwright/test'

// Cut the room socket without touching WebRTC. Hold the next polling handshake
// so the test can observe the outage before Socket.IO finishes reconnecting.
export async function controlRoomConnection(page: Page) {
  const resume = Promise.withResolvers<void>()
  const socket = Promise.withResolvers<() => Promise<unknown>>()
  await page.routeWebSocket(/socket\.io/, client => {
    const server = client.connectToServer()
    socket.resolve(() => Promise.all([server.close(), client.close()]))
  })
  return {
    async disconnect() {
      await page.route(/socket\.io.*transport=polling/, async route => {
        await resume.promise
        await route.continue()
      })
      const close = await socket.promise
      await close()
    },
    resume: () => resume.resolve(),
  }
}

// Two real contacts in the same zone, above the controls on a short phone.
export async function doubleTapPicture(page: Page, fraction = 0.5) {
  const box = (await page.locator('.player-picture').boundingBox())!
  for (let i = 0; i < 2; i++)
    await page.touchscreen.tap(
      box.x + box.width * fraction,
      box.y + box.height * 0.4,
    )
}

export async function holdPicture(page: Page, fraction: number) {
  const box = (await page.locator('.player-picture').boundingBox())!
  const client = await page.context().newCDPSession(page)
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: box.x + fraction * box.width, y: box.y + box.height * 0.32 },
    ],
  })
  return async () => {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await client.detach()
  }
}

/**
 * 房间操作助手 (Room Helper Fixture)
 * 封装建房、加入、文件注入等通用逻辑
 */
export class RoomHelper {
  static async open(browser: Browser) {
    return new RoomHelper(await browser.newPage())
  }

  static openPair(browser: Browser) {
    return Promise.all([RoomHelper.open(browser), RoomHelper.open(browser)])
  }

  readonly page: Page

  constructor(page: Page) {
    this.page = page
  }

  /**
   * 创建房间
   */
  async createRoom(username: string) {
    await this.page.goto('/')

    const nameInput = this.page.getByLabel('你的昵称')
    await expect(nameInput).toBeVisible()
    await nameInput.fill(username)

    await this.page.getByRole('button', { name: '创建并进入' }).click()

    await expect(this.page).toHaveURL(/\/room\/\w+/)

    // 返回房间 ID
    const url = this.page.url()
    const { pathname } = new URL(url)
    const roomId = pathname.slice(pathname.lastIndexOf('/') + 1)
    return { roomId, url }
  }

  /**
   * 加入房间
   */
  async joinRoom(url: string, username: string, skipValidation = false) {
    await this.page.goto(url)

    const nameInput = this.page.getByLabel('你的昵称')

    const invite = this.page.getByRole('button', { name: '邀请朋友' })
    await expect(nameInput.or(invite)).toBeVisible()
    if (await nameInput.isVisible()) {
      await nameInput.fill(username)
      await this.page.getByRole('button', { name: '进入房间' }).click()
    }
    await expect(invite).toBeVisible({ timeout: 10000 })

    // 确认已进入房间 (验证侧边栏看到房主用户 - 支持中英文用户名)
    // Mobile 端由于布局不同，可能看不到 Sidebar，所以允许跳过验证
    if (!skipValidation) {
      await expect(
        this.page.getByText(/房主用户|HostUser/).first(),
      ).toBeVisible({
        timeout: 10000,
      })
    }
  }

  /**
   * [Host] 分享视频
   */
  async shareVideo() {
    await this.page.getByRole('button', { name: /^分享给.+ · / }).click()
  }

  async openSharePicker() {
    await this.page.getByRole('button', { name: '分享影片给成员' }).click()
  }

  async acceptTransfer() {
    await this.page
      .getByRole('log')
      .getByRole('region', { name: '文件传输' })
      .getByRole('button', { name: '接受' })
      .click()
  }

  /**
   * 注入视频文件 (绕过系统弹窗)
   */
  async injectVideoFile(filePath: string, timeout = 10_000) {
    const fileInput = this.page.locator('#hidden-file-input')
    await fileInput.setInputFiles(filePath)
    const confirm = this.page.getByRole('button', { name: /^确认(打开|更换)$/ })
    if (await confirm.isVisible()) await confirm.click()
    const video = this.page.locator('video')
    await expect(video).toBeAttached()
    await expect
      .poll(() =>
        video.evaluate((element: HTMLVideoElement) => element.readyState),
      )
      .toBeGreaterThanOrEqual(1)
    await expect(this.page.getByText(/^正在验证视频 · /)).toBeHidden({
      timeout,
    })
    const share = this.page.getByRole('button', {
      name: /^分享(影片给成员|给)/,
    })
    if (await share.isVisible()) await expect(share).toBeEnabled()
  }
}
