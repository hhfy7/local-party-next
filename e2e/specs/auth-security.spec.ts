import { test, expect } from '@playwright/test'
import { AuthHelper } from '../fixtures/auth-helper'
import { RoomHelper } from '../fixtures/room-helper'

test.describe('Authentication & Security', () => {
  // 每个测试都使用全新的 Context，确保 Session 隔离

  test('TC-01: 强制 4 位数字密码', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /房间名和密码/ }).click()

    const pwdInput = page.locator('input[type="password"]')

    // 1. 输入非数字
    await pwdInput.fill('abcd')
    await expect(pwdInput).toHaveValue('')

    // 2. 输入超过4位
    await pwdInput.fill('12345')
    await expect(pwdInput).toHaveValue('1234')

    // 3. 输入有效密码
    await pwdInput.fill('8888')
    await expect(pwdInput).toHaveValue('8888')
  })

  test('TC-02: 密码可见性切换', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /房间名和密码/ }).click()

    // 修正选择器：使用 label 关联或者直接找 password input
    const pwdInput = page.locator('input[type="password"]')
    await expect(pwdInput).toBeVisible()

    // 找到输入框容器内的按钮 (Toggle)
    // 结构：div.relative > input + button
    const toggleBtn = page
      .locator('.relative button')
      .filter({ has: page.locator('svg') })
      .last()

    await pwdInput.fill('1234')

    // 初始状态: password
    await expect(pwdInput).toHaveAttribute('type', 'password')

    // 点击切换
    await toggleBtn.click()

    // 变成 text
    // 注意：React 可能会重新渲染 Input，导致引用丢失，所以重新定位
    await expect(page.locator('input[value="1234"]')).toHaveAttribute(
      'type',
      'text',
    )

    // 再次点击
    await toggleBtn.click()
    await expect(page.locator('input[value="1234"]')).toHaveAttribute(
      'type',
      'password',
    )
  })

  test('访客可从首页输入小写房间号加入', async ({ page, browser }) => {
    const { roomId, url } = await new RoomHelper(page).createRoom('房主')
    expect(roomId).toMatch(/^[A-Z0-9]{5}$/)
    const guest = await browser.newPage()
    try {
      await guest.goto('/')
      await guest.getByText('加入房间', { exact: true }).click()
      await guest.getByPlaceholder('例如: Jack').fill('房号访客')
      await guest
        .getByPlaceholder('5 位房间号或邀请链接')
        .fill(roomId.toLowerCase())
      await guest.getByRole('button', { name: '进入房间', exact: true }).click()
      await expect(guest).toHaveURL(url)
      await expect(
        page.getByText('房号访客', { exact: true }).first(),
      ).toBeVisible()
    } finally {
      await guest.close()
    }
  })

  test('首页粘贴邀请核对场次，回房沿用同一场次和代号', async ({
    page,
    browser,
  }) => {
    const { roomId, url } = await new RoomHelper(page).createRoom('房主')
    const old = new URL(url)
    const sessionId = old.searchParams.get('session')
    expect(sessionId).toMatch(/^[a-f0-9]{20}$/)
    old.searchParams.set('session', '0'.repeat(20))
    const guest = await browser.newPage({
      viewport: { width: 375, height: 812 },
    })
    try {
      await guest.goto('/')
      await guest.getByRole('button', { name: '加入房间' }).click()
      await guest.getByLabel('你的昵称').fill('来宾')
      await expect(guest.getByText(/入房后自动上报/)).toBeVisible()
      const field = guest.getByLabel('房间号或邀请链接')
      const enter = guest.getByRole('button', { name: '进入房间' })
      for (const link of [old.href, old.href + '&token=expired']) {
        await field.fill(link)
        await enter.click()
        await expect(guest.getByRole('alert')).toContainText('本场放映已结束')
      }
      await expect(page.getByRole('article')).toHaveCount(1)
      await field.fill(url)
      await enter.click()
      await expect(guest).toHaveURL(url)
      const verifySession = async () => {
        await guest.getByRole('button', { name: '成员', exact: true }).click()
        await guest.getByText('场次与诊断说明').click()
        await expect(guest.getByLabel('场次编号与代号')).toHaveValue(
          sessionId + ' · B',
        )
      }
      await verifySession()
      await guest.getByRole('button', { name: '离开房间' }).click()
      await guest.getByRole('button', { name: '回到房间 ' + roomId }).click()
      await expect(guest).toHaveURL(url)
      await verifySession()
    } finally {
      await guest.close()
    }
  })

  test('从创建切到加入保留昵称，只接受本站邀请，失效时可补密码', async ({
    page,
    browser,
  }) => {
    const { url } = await new AuthHelper(page).createProtectedRoom(
      '房主',
      '8888',
    )
    const guest = await browser.newPage()
    try {
      await guest.goto('/')
      await guest.getByLabel('你的昵称').fill('来宾')
      await guest.getByRole('button', { name: '加入房间' }).click()
      await expect(guest.getByLabel('你的昵称')).toHaveValue('来宾')
      const field = guest.getByLabel('房间号或邀请链接')
      const enter = guest.getByRole('button', { name: '进入房间' })
      await field.fill('https://example.com/room/ABCDE?token=invalid')
      await enter.click()
      await expect(guest.getByRole('alert')).toContainText('本站的邀请链接')
      await field.fill(url + '&token=invalid')
      await expect(guest.getByText('使用免密邀请')).toBeVisible()
      await enter.click()
      await expect(guest.getByRole('alert')).toContainText('免密邀请已失效')
      await guest.getByLabel('房间密码', { exact: true }).fill('8888')
      await enter.click()
      await expect(guest).toHaveURL(url)
      await expect(page.getByText('来宾', { exact: true })).toBeVisible()
    } finally {
      await guest.close()
    }
  })

  test('免密邀请失效后可保留昵称并在原页面输入密码', async ({
    page,
    browser,
  }) => {
    const { url } = await new AuthHelper(page).createProtectedRoom(
      '房主',
      '8888',
    )
    const guest = await browser.newPage()
    try {
      await guest.goto(url + '&token=invalid')
      const name = guest.getByPlaceholder('例如: Jack')
      await name.fill('邀请访客')
      const join = guest.getByRole('button', { name: '进入房间' })
      await join.click()
      await expect(guest.getByRole('alert')).toHaveText(
        '免密邀请已失效，请输入房间密码',
      )
      await expect(name).toHaveValue('邀请访客')
      await guest.getByPlaceholder('输入 4 位房间密码').fill('8888')
      await join.click()
      await expect(
        page.getByText('邀请访客', { exact: true }).first(),
      ).toBeVisible()
    } finally {
      await guest.close()
    }
  })

  test('TC-03: 有密码房间的加入流程', async ({ browser }) => {
    const hostContext = await browser.newContext()
    const guestContext = await browser.newContext()

    const host = new AuthHelper(await hostContext.newPage())
    const guest = new AuthHelper(await guestContext.newPage())

    // 1. 房主创建房间 (密码 8888)
    const { url } = await host.createProtectedRoom('Host', '8888')

    // 2. 访客加入 (密码错误)
    await guest.page.goto(url)
    const guestInput = guest.page.getByPlaceholder('例如: Jack')
    await guestInput.fill('Guest')

    const pwdInput = guest.page.getByPlaceholder('若有密码请填写')
    await expect(pwdInput).toBeVisible()

    await pwdInput.fill('0000') // 错误密码
    await guest.page.getByRole('button', { name: '进入房间' }).click()

    // 验证报错
    await expect(guest.page.getByText('密码错误')).toBeVisible()

    await expect(
      guest.page.getByRole('button', { name: '进入房间' }),
    ).toBeVisible()

    // 3. 访客加入 (密码正确)
    await pwdInput.fill('8888')
    await guest.page.getByRole('button', { name: '进入房间' }).click()

    // 验证成功
    await expect(guest.page).toHaveURL(/\/room\/\w+/)
    // 使用更精确的选择器
    await expect(guest.page.getByText('Host').first()).toBeVisible()
  })

  test('TC-04: Token 免密加入', async ({ browser }) => {
    const hostContext = await browser.newContext()
    const guestContext = await browser.newContext()

    const host = new AuthHelper(await hostContext.newPage())
    const guest = new AuthHelper(await guestContext.newPage())

    // 1. 房主创建房间 (密码 8888)
    await host.createProtectedRoom('Host', '8888')

    // 2. 注入 clipboard mock 并获取 Token 链接
    await host.page.evaluate(() => {
      // @ts-expect-error adding custom property to window
      window._clipboardData = ''
      navigator.clipboard.writeText = async text => {
        // @ts-expect-error adding custom property to window
        window._clipboardData = text
      }
    })

    // 点击复制链接
    await host.page.getByRole('button', { name: '复制房间邀请链接' }).click()
    await expect(
      host.page.getByText('已复制免密邀请链接（3 分钟有效）'),
    ).toBeVisible()

    // 获取链接
    const tokenUrl = await host.page.evaluate(
      // @ts-expect-error accessing custom property on window
      () => window._clipboardData as string,
    )
    expect(tokenUrl).toContain('?token=')

    // 3. 访客使用 Token 链接加入
    const invitation = new URL(tokenUrl)
    invitation.pathname = invitation.pathname.toLowerCase()
    await guest.page.goto(invitation.href)
    await expect(guest.page).toHaveURL(tokenUrl)
    await expect(guest.page.getByText('使用免密邀请')).toBeVisible()
    await expect(guest.page.locator('input[type="password"]')).toBeHidden()

    // 输入昵称直接加入
    await guest.page.getByPlaceholder('例如: Jack').fill('GuestToken')
    await guest.page.getByRole('button', { name: '进入房间' }).click()

    // 验证成功
    await expect(guest.page).toHaveURL(/\/room\/\w+/)
    await expect(guest.page.getByText('Host').first()).toBeVisible()
  })

  test('TC-06: 房主无感重连 (Session Persistence)', async ({ page }) => {
    const host = new AuthHelper(page)

    // 1. 创建有密码房间
    const { roomId } = await host.createProtectedRoom('HostMaster', '9999')

    // 2. 刷新页面
    await page.reload()

    // 3. 验证自动重连/免密
    // 这里的行为取决于实现：是直接进房间？还是停在 Landing 但可以免密进？
    // 根据 useRoomLogic，如果 roomId 匹配 lastRoom，且有 cachedName，会尝试自动加入
    // 我们的 Session ID 机制应该让它直接通过

    // 预期：不需要输密码
    // 实际上目前的逻辑是：LandingPage -> autoJoin -> join_room(with clientId) -> Success

    // 等待进入房间
    await expect(page).toHaveURL(new RegExp(`/room/${roomId}`))

    // 在验证身份前，先注入一个文件，以确保 VideoStage 渲染，从而触发 Sidebar 上的某些状态？
    // 不，上传字幕按钮是在 Sidebar 里的，只要 Sidebar 渲染了就行。
    // Playwright 默认视口是 1280x720，应该是 md。

    // 问题可能是：房间刚加载时，currentUser 可能还没同步过来？
    // 或者需要等 socket 连接完全建立。
    await page.waitForTimeout(1000)

    // 验证依然是房主 (有上传字幕按钮)
    // 上传字幕按钮只有在有 videoUrl 时才显示！
    // 我们的 createProtectedRoom 没有注入视频。
    // 所以我们需要先注入视频，或者用其他方式验证房主。
    // 比如：看名字旁边有没有 HOST 标签。
    await host.injectVideoFile('e2e/test-assets/small-video.mp4')
    await host.verifyIdentity(true)
  })

  test('TC-08: 自动顶号机制 (Session Replacement)', async ({ browser }) => {
    // 使用同一个 Context 模拟同一个浏览器
    const context = await browser.newContext()

    const page1 = await context.newPage()
    const host1 = new AuthHelper(page1)

    // 1. Tab 1 创建房间
    const { url } = await host1.createProtectedRoom('MultiTabUser')

    // 2. Tab 2 打开同一链接
    const page2 = await context.newPage()
    const host2 = new AuthHelper(page2)

    await host2.page.goto(url)

    // Tab 2 应该自动加入 (因为是同一个 Context -> 同一个 localStorage -> 同一个 ClientID)
    // 且因为是房主(User 1)回自己的房间，应该直接恢复身份
    await expect(host2.page).toHaveURL(url)
    await expect(host2.page.getByText('MultiTabUser').first()).toBeVisible()

    // 3. 验证 Tab 1 被顶号
    // 页面应该显示断开连接，或者被踢出的提示
    // 根据 authHandler.ts: oldSocket.emit('kicked', ...)
    // 前端收到 kicked 会跳转回首页 (/)
    await expect(host1.page).toHaveURL(/\/$/)
    // 并且会有 Toast 提示 (Playwright 捕获 Toast 有点难，但 URL 变化足够证明被踢了)
  })
})
