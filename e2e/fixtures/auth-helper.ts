import { Page, expect } from '@playwright/test'
import { RoomHelper } from './room-helper'

/**
 * 认证与安全测试助手 (Auth & Security Helper Fixture)
 * 继承自 RoomHelper，封装了密码输入、Token获取、Session 验证等高级逻辑
 */
export class AuthHelper extends RoomHelper {
  constructor(page: Page) {
    super(page)
  }

  /**
   * 创建带密码的房间
   */
  async createProtectedRoom(username: string, password?: string) {
    await this.page.goto('/')

    // 2. 填写昵称
    const nameInput = this.page.getByLabel('你的昵称')
    await expect(nameInput).toBeVisible()
    await nameInput.fill(username)

    // 3. 填写密码 (如果有)
    if (password) {
      await this.page.getByRole('button', { name: /房间名和密码/ }).click()
      const pwdInput = this.page.locator('input[type="password"]')
      await expect(pwdInput).toBeVisible()
      await pwdInput.fill(password)
    }

    // 4. 点击 "创建并进入"
    // 等待密码确实被填入 (防止 react state update 延迟)
    if (password) {
      await expect(
        this.page.locator('input[value="' + password + '"]'),
      ).toBeVisible()
    }

    await this.page.getByRole('button', { name: '创建并进入' }).click()

    // 5. 等待跳转完成
    await expect(this.page).toHaveURL(/\/room\/\w+/)

    // 返回房间信息
    const url = this.page.url()
    const roomId = new URL(url).pathname.split('/').pop()
    return { roomId, url }
  }

  /**
   * 以访客身份尝试加入房间 (处理密码逻辑)
   */
  async joinProtectedRoom(
    url: string,
    username: string,
    password?: string,
    expectSuccess = true,
  ) {
    await this.page.goto(url)

    // 1. 填写昵称
    const nameInput = this.page.getByLabel('你的昵称')
    await nameInput.waitFor({ state: 'visible', timeout: 5000 })
    await nameInput.fill(username)

    // 2. 填写密码 (如果需要)
    if (password) {
      // 有免密邀请时可直接提交昵称。
      const tokenActive = await this.page.getByText('使用免密邀请').isVisible()

      if (!tokenActive) {
        // 只有在非 Token 模式下才填密码
        const pwdInput = this.page.getByLabel('房间密码', { exact: true })
        if (!(await pwdInput.isVisible()))
          await this.page.getByRole('button', { name: '有房间密码？' }).click()
        await pwdInput.fill(password)
      }
    }

    // 3. 点击 "进入房间"
    await this.page.getByRole('button', { name: '进入房间' }).click()

    if (expectSuccess) {
      // 验证成功进入
      await expect(this.page).toHaveURL(/\/room\/\w+/)
      // 验证没有报错 Toast
      await expect(this.page.getByText('密码错误')).toBeHidden()
    }
  }

  /**
   * 验证当前用户身份 (Host or Guest)
   */
  async verifyIdentity(isHost: boolean) {
    if (isHost) {
      // 房主应该能看到特定的控制元素，比如 "上传字幕"
      await expect(
        this.page.getByRole('button', { name: '上传字幕 (CC)' }),
      ).toBeVisible()
    } else {
      // 访客不应该看到
      await expect(
        this.page.getByRole('button', { name: '上传字幕 (CC)' }),
      ).toBeHidden()
    }
  }
}

export async function loginAdmin(page: Page, password = 'cinema-test-only') {
  await page.goto('/admin')
  await page.getByLabel('管理口令').fill(password)
  await page.getByRole('button', { name: '登录' }).click()
  await expect(page.getByText('活跃房间')).toBeVisible()
}
