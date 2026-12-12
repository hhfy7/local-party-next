import { Page, expect } from '@playwright/test'

/**
 * 房间操作助手 (Room Helper Fixture)
 * 封装建房、加入、文件注入等通用逻辑
 */
export class RoomHelper {
  readonly page: Page

  constructor(page: Page) {
    this.page = page
  }

  /**
   * 创建房间
   */
  async createRoom(username: string) {
    await this.page.goto('/')

    // 1. 在首页菜单点击 "创建房间" 卡片
    // 使用 text 匹配比较稳健
    await this.page.getByText('创建房间', { exact: true }).click()

    // 2. 填写表单
    // 昵称输入框 (根据 placeholder)
    const nameInput = this.page.getByPlaceholder('例如: Jack')
    await expect(nameInput).toBeVisible()
    await nameInput.fill(username)

    // 3. 点击 "立即创建" 按钮
    await this.page.getByRole('button', { name: '立即创建' }).click()

    // 4. 等待跳转完成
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

    // 处理 JoinModal (如果 Guest 之前没存过昵称)
    // 根据 JoinModal.tsx 的代码:
    // Input placeholder: "例如: Jack"
    // Button text: "进入聚会"

    const nameInput = this.page.getByPlaceholder('例如: Jack')

    const invite = this.page.getByRole('button', { name: '复制房间邀请链接' })
    await expect(nameInput.or(invite)).toBeVisible()
    if (await nameInput.isVisible()) {
      await nameInput.fill(username)
      await this.page.getByRole('button', { name: '进入聚会' }).click()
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
    await this.page.getByRole('button', { name: '分享当前视频给成员' }).click()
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
    // 确保隐藏的 input 存在
    // RoomPage/VideoEmptyState.tsx 里应该有一个 hidden input
    const fileInput = this.page.locator('#hidden-file-input')
    // 注意：Playwright 注入文件不需要 input 可见
    await fileInput.setInputFiles(filePath)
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
    const share = this.page.getByRole('button', { name: '分享当前视频给成员' })
    if (await share.isVisible()) await expect(share).toBeEnabled()
  }
}
