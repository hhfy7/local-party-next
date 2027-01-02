import { test, expect } from '@playwright/test'
import { AuthHelper } from '../fixtures/auth-helper'
import { RoomHelper } from '../fixtures/room-helper'

test.describe('Authentication & Security', () => {
  // 每个测试都使用全新的 Context，确保 Session 隔离

  test('同名成员改名并重连后保留编号，历史消息保留当时的昵称', async ({
    page,
    browser,
  }) => {
    const { url } = await new RoomHelper(page).createRoom('小明')
    const guest = await RoomHelper.open(browser)
    try {
      await guest.joinRoom(url, '小明', true)
      const members = page.getByRole('article', { name: '小明' })
      await expect(members).toHaveCount(2)
      await expect(members.first()).toContainText('小明 · A')
      await expect(members.last()).toContainText('小明 · B')

      const draft = guest.page.getByRole('textbox', { name: '聊天消息' })
      await draft.fill('这里是第二位小明')
      await draft.press('Enter')
      const history = page.getByRole('log')
      await expect(history).toContainText('小明 · B')
      await guest.page.getByRole('button', { name: '修改昵称' }).click()
      const field = guest.page.getByRole('textbox', {
        name: '昵称',
        exact: true,
      })
      await field.fill('小林')
      await field.press('Enter')
      await expect(page.getByRole('article', { name: '小林' })).toContainText(
        '小林 · B',
      )
      // The host can see the rename before the guest saves it and closes the editor.
      await expect(
        guest.page.getByRole('button', { name: '修改昵称 小林' }),
      ).toBeVisible()
      await guest.page.reload()
      await expect(
        guest.page.getByRole('article', { name: '小林' }),
      ).toContainText('小林 · B')
      await expect(guest.page.getByRole('log')).toContainText('我 · B')
      await page.reload()
      await expect(history).toContainText('小明 · B')
    } finally {
      await guest.page.close()
    }
  })

  test('入房说明关闭后，键盘焦点用下划线提示，鼠标操作不残留焦点框', async ({
    page,
  }) => {
    await page.goto('/')
    const notice = page.getByRole('button', { name: '入房后会自动上报什么？' })
    const close = page.getByRole('dialog').getByRole('button', { name: '关闭' })
    await notice.click()
    await close.click()
    await expect(notice).toBeFocused()
    await expect(notice).toHaveCSS('outline-style', 'none')
    await expect(notice).toHaveCSS('text-decoration-line', 'none')

    await notice.click()
    await expect(close).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(notice).toBeFocused()
    await expect(notice).toHaveCSS('text-decoration-line', 'underline')
    await expect(notice).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)')

    await page.keyboard.press('Enter')
    await expect(close).toBeFocused()
    await expect(close).toHaveCSS('border-radius', '50%')
    await expect(close).toHaveCSS('outline-offset', /^-/)
    await page.keyboard.press('Escape')
    await expect(notice).toBeFocused()
    await expect(notice).toHaveCSS('text-decoration-line', 'underline')
    // 创建按钮在昵称为空时也能使用，接在可选设置与说明之间。
    const create = page.getByRole('button', { name: '创建并进入' })
    await expect(create).toBeEnabled()
    await page.keyboard.press('Shift+Tab')
    await expect(create).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(
      page.getByRole('button', { name: /房间名和密码/ }),
    ).toBeFocused()
  })

  test('创建和邀请页按需查看上报说明，关闭后保留表单', async ({
    page,
    browser,
  }) => {
    await page.goto('/')
    const nickname = page.getByLabel('你的昵称')
    await nickname.fill('放映员')
    const notice = page.getByRole('button', { name: '入房后会自动上报什么？' })
    const dialog = page.getByRole('dialog', { name: '数据与隐私' })
    await expect(page.getByText('管理员能看到什么？')).toHaveCount(0)
    await notice.click()
    await expect(dialog).toContainText('播放和传输状态')
    await expect(dialog).toContainText('不显示片名或链接')
    await expect(dialog).toContainText(/原始 IP\s*地址、端口/)
    await expect(dialog).toContainText('场次记录及服务器日志')
    await expect(dialog).toContainText('P2P 直传')
    await expect(dialog).toContainText(/哔哩哔哩和\s*YouTube/)
    await expect(dialog).toContainText(/7 天.*30 天/)
    await page.keyboard.press('Escape')
    await expect(notice).toBeFocused()
    await expect(nickname).toHaveValue('放映员')
    await page.getByRole('button', { name: '创建并进入' }).click()
    await expect(page).toHaveURL(/\/room\//)
    const guest = await browser.newPage()
    try {
      await guest.goto(page.url())
      const storage = guest.getByText('本机临时存储', { exact: true })
      await expect(storage).toBeHidden()
      await guest
        .getByRole('button', { name: '入房后会自动上报什么？' })
        .click()
      await expect(guest.getByText('清理临时文件')).toBeHidden()
      await storage.click()
      await expect(guest.getByText('清理临时文件')).toBeDisabled()
      await guest
        .getByRole('dialog')
        .getByRole('button', { name: '关闭' })
        .click()
      await expect(guest.getByRole('dialog')).toHaveCount(0)
      await expect(guest.getByLabel('你的昵称')).toBeVisible()
    } finally {
      await guest.close()
    }
  })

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
      await guest.getByRole('button', { name: '加入房间', exact: true }).click()
      await guest.getByLabel('你的昵称').fill('房号访客')
      await guest.getByLabel('房间号或邀请链接').fill(roomId.toLowerCase())
      await guest.getByRole('button', { name: '进入房间', exact: true }).click()
      await expect(guest).toHaveURL(url)
      await expect(
        page.getByRole('article', { name: '房号访客', exact: true }),
      ).toBeVisible()
    } finally {
      await guest.close()
    }
  })

  test('首页粘贴邀请核对场次，回房沿用同一场次和昵称', async ({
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
      await guest
        .getByRole('button', { name: '入房后会自动上报什么？' })
        .click()
      await guest
        .getByRole('dialog')
        .getByRole('button', { name: '关闭' })
        .click()
      await expect(guest.getByLabel('你的昵称')).toHaveValue('来宾')
      const field = guest.getByLabel('房间号或邀请链接')
      const enter = guest.getByRole('button', { name: '进入房间' })
      for (const link of [old.href, old.href + '#token=expired']) {
        await field.fill(link)
        await enter.click()
        await expect(guest.getByRole('alert')).toContainText('本场放映已结束')
      }
      await expect(page.getByRole('article')).toHaveCount(1)
      await field.fill(url)
      await enter.click()
      await expect(guest).toHaveURL(url)
      const verifySession = async () => {
        await guest.getByRole('button', { name: /^成员/ }).click()
        await guest.getByText('场次与诊断说明').click()
        await expect(guest.getByText('管理员能看到什么？')).toBeVisible()
        await expect(guest.getByLabel('本场编号')).toHaveValue(sessionId!)
        await expect(guest.getByText('场次编号 · 来宾')).toBeVisible()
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
      await field.fill('https://example.com/room/ABCDE#token=invalid')
      await enter.click()
      await expect(guest.getByRole('alert')).toContainText('本站的邀请链接')
      await field.fill(url + '#token=invalid')
      await expect(guest.getByText('使用免密邀请')).toBeVisible()
      await enter.click()
      await expect(guest.getByRole('alert')).toContainText('免密邀请已失效')
      await guest.getByLabel('房间密码', { exact: true }).fill('8888')
      await enter.click()
      await expect(guest).toHaveURL(url)
      await expect(
        page.getByRole('article', { name: '来宾', exact: true }),
      ).toBeVisible()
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
      await guest.goto(url + '#token=invalid')
      const name = guest.getByLabel('你的昵称')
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
        page.getByRole('article', { name: '邀请访客', exact: true }),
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
    const guestInput = guest.page.getByLabel('你的昵称')
    await guestInput.fill('Guest')

    const pwdInput = guest.page.getByLabel('房间密码', { exact: true })
    await expect(pwdInput).toBeHidden()
    await guest.page.getByRole('button', { name: '进入房间' }).click()
    await expect(pwdInput).toBeFocused()
    await expect(guestInput).toHaveValue('Guest')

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

    await hostContext.grantPermissions(['clipboard-read', 'clipboard-write'])
    // 点击复制链接
    await host.page.getByRole('button', { name: '邀请朋友' }).click()
    await expect(host.page.getByRole('dialog')).toHaveCount(0)
    await expect(host.page.getByText('免密链接已复制')).toBeVisible()

    const tokenUrl = await host.page.evaluate(() =>
      navigator.clipboard.readText(),
    )
    expect(tokenUrl).toContain('#token=')
    const credential = new URL(tokenUrl).hash.slice(1)
    let credentialInRequest = false
    guest.page.on('request', request => {
      if (
        [request.url(), request.headers().referer].some(value =>
          value?.includes(credential),
        )
      )
        credentialInRequest = true
    })

    // 3. 访客使用 Token 链接加入
    const invitation = new URL(tokenUrl)
    invitation.pathname = invitation.pathname.toLowerCase()
    await guest.page.goto(invitation.href)
    await expect(guest.page).toHaveURL(tokenUrl)
    await expect(guest.page.getByText('使用免密邀请')).toBeVisible()
    await expect(guest.page.locator('input[type="password"]')).toBeHidden()

    // 输入昵称直接加入
    await guest.page.getByLabel('你的昵称').fill('GuestToken')
    await guest.page.getByRole('button', { name: '进入房间' }).click()

    // 验证成功
    await expect(guest.page).toHaveURL(tokenUrl.replace(/#.*$/, ''))
    await expect(guest.page.getByText('Host').first()).toBeVisible()
    expect(credentialInRequest).toBe(false)
  })

  test('TC-06: 房主无感重连 (Session Persistence)', async ({ page }) => {
    const host = new AuthHelper(page)

    // 1. 创建有密码房间
    const { roomId } = await host.createProtectedRoom('HostMaster', '9999')

    // 2. 刷新页面
    await page.reload()

    await expect(page).toHaveURL(new RegExp(`/room/${roomId}`))
    await expect(page.getByRole('button', { name: '离开房间' })).toBeVisible()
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
