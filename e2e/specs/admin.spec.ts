import { pixelTolerance } from '../fixtures/layout'
import { sizedVideo } from '../fixtures/sized-video'
import { fileURLToPath } from 'node:url'
import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { AuthHelper, loginAdmin } from '../fixtures/auth-helper'

test('从管理登录页和房间记录都能返回首页，返回不会退出管理登录', async ({
  page,
}) => {
  await page.goto('/')
  const enter = page.getByRole('link', { name: '站点管理' })
  const home = page.getByRole('link', { name: '返回首页' })
  await enter.click()
  await expect(page.getByLabel('管理口令')).toBeVisible()
  await expect(home).toBeVisible()
  await home.click()
  await expect(page).toHaveURL('/')

  await page.setViewportSize({ width: 320, height: 640 })
  await loginAdmin(page)
  await page.getByRole('button', { name: '房间记录' }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: '退出' })).toBeInViewport({
    ratio: 1,
  })
  await expect(home).toBeInViewport({ ratio: 1 })
  await home.click()
  await expect(page).toHaveURL('/')
  await enter.click()
  await expect(page.getByText('活跃房间')).toBeVisible()
})

test('手机管理页可复制并原样粘贴复杂口令', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/admin')
  const field = page.getByLabel('管理口令')
  const password = 'aB9!@#_+-='.repeat(12)
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await field.fill(password)
  await field.press('ControlOrMeta+a')
  await field.press('ControlOrMeta+c')
  await field.fill('')
  await field.press('ControlOrMeta+v')
  await expect(field).toHaveValue(password)
})

test('管理接口独立鉴权，退出即失效，管理页无观影连接', async ({ page }) => {
  const sockets: string[] = []
  page.on('websocket', s => sockets.push(s.url()))
  expect((await page.request.get('/api/admin/live')).status()).toBe(401)
  expect((await page.request.get('/api/admin/history')).status()).toBe(401)
  const post = () =>
    page.evaluate(
      async () =>
        (
          await fetch('/api/admin/close', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Local-Party': 'admin',
            },
            body: '{}',
          })
        ).status,
    )
  await page.goto('/admin')
  await page.getByRole('button', { name: '外观' }).click()
  await page.getByRole('switch', { name: '夜场模式' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByText('候场背景')).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(await post()).toBe(401)
  await page.getByLabel('管理口令').fill('wrong')
  await page.getByRole('button', { name: '登录' }).click()
  await expect(page.getByRole('alert')).toContainText('口令有误')
  await loginAdmin(page)
  const cookie = (await page.context().cookies()).find(
    c => c.name === 'lp_admin',
  )
  expect(cookie).toMatchObject({
    httpOnly: true,
    sameSite: 'Strict',
    path: '/api/admin',
  })
  expect(
    (await page.request.post('/api/admin/close', { data: {} })).status(),
  ).toBe(403)
  expect(await post()).toBe(400)
  expect(sockets.filter(s => s.includes('socket.io'))).toHaveLength(0)
  await page.getByRole('button', { name: '退出' }).click()
  await expect(page.getByLabel('管理口令')).toBeVisible()
  expect(
    (
      await page.request.get('/api/admin/live', {
        headers: { Cookie: 'lp_admin=' + cookie?.value },
      })
    ).status(),
  ).toBe(401)
})

test('管理页窄屏筛选可取消，影片来源立即生效，历史异常按查询提交和重置', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 730 })
  await loginAdmin(page)
  const source = page.getByRole('button', { name: '影片来源' })
  await source.click()
  await page.keyboard.press('End')
  await expect(page.getByRole('option', { name: '候场' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(source).toBeFocused()
  await expect(source).toHaveText('全部来源')
  await source.click()
  await page.getByRole('option', { name: '哔哩哔哩' }).click()
  await expect(source).toHaveText('哔哩哔哩')
  await page.getByRole('button', { name: '房间记录' }).click()
  const type = page.getByRole('button', { name: '异常类型' })
  await type.click()
  await page.getByRole('option', { name: '片源请求失败' }).click()
  await expect(type).toHaveText('片源请求失败')
  await expect(page).not.toHaveURL(/problem=/)
  await page.getByRole('button', { name: '查询' }).click()
  await expect(page).toHaveURL(/problem=sourceFailed/)
  await page.reload()
  await expect(type).toHaveText('片源请求失败')
  await page.getByRole('button', { name: '重置' }).click()
  await expect(type).toHaveText('全部异常类型')
  await expect(page).not.toHaveURL(/problem=/)
})

test('@quick 管理员确认关房，所有成员退出，窄屏筛选和场次可恢复，保留场次名称', async ({
  page,
  browser,
}) => {
  const hostContext = await browser.newContext()
  const [host, home, guest] = await Promise.all([
    hostContext.newPage(),
    hostContext.newPage(),
    browser.newPage(),
  ])
  try {
    const { roomId, url } = await new RoomHelper(host).createRoom('专场房主')
    const sessionId = new URL(url).searchParams.get('session')!
    // The other host tab only needs the host's saved session. Load it while
    // the guest joins, then fetch the administrator's two-person snapshot.
    await Promise.all([
      new RoomHelper(guest).joinRoom(url, '专场访客', true),
      home.goto('/'),
    ])
    await Promise.all([
      expect(home.getByText(/回到房间/)).toBeVisible(),
      loginAdmin(page),
    ])
    const room = page.getByRole('complementary').getByRole('button', {
      name: new RegExp(roomId),
    })
    await room.click()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(room).toBeFocused()
    await expect(room).toHaveCSS('outline-style', 'solid')
    await expect(room).toHaveCSS('outline-offset', /^-/)
    const detail = page.getByRole('article')
    await expect(detail).toContainText('专场访客')
    await page.reload()
    await expect(detail).toContainText(sessionId)
    const sessionNumber = detail.getByRole('button', { name: '复制场次编号' })
    await expect(sessionNumber).toHaveText(sessionId!)
    await page.screenshot({ path: test.info().outputPath('desktop.png') })
    await page.route('**/api/admin/live', route => route.abort())
    await page.getByRole('button', { name: '刷新' }).click()
    await expect(page.getByText('强制关房', { exact: true })).toBeDisabled()
    await page.unroute('**/api/admin/live')
    await page.getByRole('button', { name: '刷新' }).click()
    await page.getByText('强制关房', { exact: true }).click()
    await page.getByRole('button', { name: '取消' }).click()
    await page.route('**/api/admin/close', async route => {
      await route.fetch()
      await route.abort()
    })
    await page.getByText('强制关房', { exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('2 人在线')
    await expect(page.getByRole('button', { name: '确认关闭' })).toBeDisabled()
    await page.getByRole('button', { name: '关房原因' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '关房原因' })).toBeFocused()
    await expect(page.getByRole('button', { name: '确认关闭' })).toBeDisabled()
    await page.getByRole('button', { name: '关房原因' }).click()
    await page.getByRole('option', { name: '应成员请求', exact: true }).click()
    await page.getByRole('button', { name: '确认关闭' }).click()
    await expect(detail).toContainText('关房操作')
    await Promise.all(
      [host, guest].map(async peer => {
        await expect(peer).toHaveURL('/')
        await expect(peer.getByText('本场放映已由管理员结束。')).toBeVisible()
        await expect(peer.getByText(/回到房间/)).toHaveCount(0)
        expect(
          await peer.evaluate(
            key => localStorage.getItem('lp_room_session_' + key),
            roomId,
          ),
        ).toBeNull()
      }),
    )
    await expect(home.getByText(/回到房间/)).toHaveCount(0)
    await host.goto(url)
    await expect(host).toHaveURL('/')
    const history = await (
      await page.request.get('/api/admin/history?sessionId=' + sessionId)
    ).text()
    expect(history).toContain('专场访客')
    expect(history).toContain(roomId)
    expect(JSON.parse(history)).toMatchObject({
      selected: { sessionId, peak: 2, reason: 'admin' },
      operations: [{ result: 'closed', people: 2, reason: 'support' }],
    })
    await expect(sessionNumber).toHaveText(sessionId!)
    await page.setViewportSize({ width: 375, height: 730 })
    await page.getByText('← 返回列表').click()
    await page.getByLabel('搜索历史房间').fill('专场访客')
    await page.getByRole('button', { name: '查询' }).click()
    await page
      .getByRole('complementary')
      .getByText(/峰值 2 人/)
      .click()
    await expect(detail).toContainText('关房操作')
    await expect(page.getByText('← 返回列表')).toBeFocused()
    await page.screenshot({ path: test.info().outputPath('mobile.png') })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(375)
    await page.getByText('← 返回列表').click()
    await expect(page.getByRole('button', { name: /峰值 2 人/ })).toBeFocused()
    const search = page.getByLabel('搜索历史房间')
    await expect(search).toHaveValue('专场访客')

    // Paste into an occupied field using the browser's actual clipboard.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.evaluate(
      link => navigator.clipboard.writeText(link),
      url + '#token=' + 'private'.repeat(50),
    )
    await search.press('ControlOrMeta+v')
    await expect(search).toHaveValue(sessionId)
    await expect(page).not.toHaveURL(/sessionId=/)
    await page.getByRole('button', { name: '查询' }).click()
    await expect(page).toHaveURL('/admin?view=history&sessionId=' + sessionId)
    await page.reload()
    await expect(search).toHaveValue(sessionId)
    await expect(page.getByRole('button', { name: /峰值 2 人/ })).toContainText(
      sessionId,
    )
  } finally {
    await Promise.all([hostContext.close(), guest.close()])
  }
})

test('四人先入房观影，后台随后能按昵称定位单个缓冲成员并区分恢复', async ({
  browser,
  page,
}) => {
  test.setTimeout(60000)
  const movie = fileURLToPath(
    new URL('../test-assets/small-video.mp4', import.meta.url),
  )
  const peers = await Promise.all([
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
  ])
  try {
    const [host, guest] = peers
    const { url, roomId } = await host.createRoom('房主用户')
    for (const [i, member] of peers.slice(1).entries())
      await member.joinRoom(url, '观众' + (i + 1))
    await host.injectVideoFile(movie)
    await guest.injectVideoFile(movie)
    await host.page.locator('video').evaluate((v: HTMLVideoElement) => v.play())
    const video = guest.page.locator('video')
    await expect(video).toHaveJSProperty('paused', false)
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0.3)
    // Hold only this member's decoder in the waiting state while the host keeps playing.
    await video.evaluate((v: HTMLVideoElement) => {
      Object.defineProperty(v, 'readyState', { value: 2, configurable: true })
      v.dispatchEvent(new Event('waiting'))
    })
    await loginAdmin(page)
    await page.getByRole('complementary').getByText(new RegExp(roomId)).click()
    const details = page.getByRole('article')
    await expect(details).toContainText('首次共同开播')
    await expect(details).toContainText('观众1 · 本机缓冲', { timeout: 12000 })
    await video.evaluate((v: HTMLVideoElement) => {
      Reflect.deleteProperty(v, 'readyState')
      v.dispatchEvent(new Event('playing'))
    })
    await expect(details).toContainText('本机缓冲 · 已恢复', { timeout: 12000 })
    await host.page
      .locator('video')
      .evaluate((v: HTMLVideoElement) => v.pause())
    await expect(video).toHaveJSProperty('paused', true)
    await page.getByRole('button', { name: '刷新' }).click()
    await expect(details.getByText('跟随暂停')).toBeVisible()
  } finally {
    await Promise.all(peers.map(p => p.page.close()))
  }
})

test('P2P 两人接收一人排队时关房，四端退出且排队成员未被递补', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000)
  const { path, cleanup } = await sizedVideo(132)
  const peers = await Promise.all([
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
  ])
  const [host, ...guests] = peers
  try {
    const { roomId, url } = await host.createRoom('房主用户')
    await host.injectVideoFile(path)
    for (const [i, guest] of guests.entries())
      await guest.joinRoom(url, '接收者' + (i + 1))
    await loginAdmin(page)
    await page.getByRole('complementary').getByText(new RegExp(roomId)).click()
    for (const batch of [[1, 2], [3]]) {
      await host.openSharePicker()
      const picker = host.page.getByRole('dialog', { name: '分享影片' })
      for (const n of batch) await picker.getByLabel('邀请 接收者' + n).check()
      await picker
        .getByRole('button', { name: '邀请 ' + batch.length + ' 位成员' })
        .click()
    }
    await Promise.all(guests.map(g => g.acceptTransfer()))
    await expect(
      host.page.getByText('等待发送槽位', { exact: true }),
    ).toBeVisible()
    await expect(host.page.getByText('正在发送', { exact: true })).toHaveCount(
      2,
    )
    await page.getByRole('button', { name: '刷新' }).click()
    await expect(page.getByRole('article')).toContainText('排队')
    const shareRefs = page
      .getByRole('article')
      .getByRole('button', { name: '复制任务编号' })
    const liveRefs = new Set(await shareRefs.allInnerTexts())
    expect(liveRefs.size).toBe(3)
    await expect(shareRefs).toHaveCount(3)
    await expect(page.getByRole('article')).toContainText('房主用户 → 接收者1')
    await page.getByRole('button', { name: '强制关房' }).click()
    await expect(page.getByRole('dialog')).toContainText('3 笔分享将停止')
    await page.getByRole('button', { name: '关房原因' }).click()
    await page.getByRole('option', { name: '房间故障', exact: true }).click()
    await page.getByRole('button', { name: '确认关闭' }).click()
    await expect(page.getByRole('article')).toContainText('关房操作')
    expect(new Set(await shareRefs.allInnerTexts())).toEqual(liveRefs)
    await Promise.all(
      peers.map(async ({ page: peer }) => {
        await expect(peer).toHaveURL('/')
        await expect(peer.getByText(/正在进行的文件分享已停止/)).toBeVisible()
        await expect(peer.getByText(/回到房间/)).toHaveCount(0)
      }),
    )
    const sessionId = new URL(url).searchParams.get('session')
    const history = await (
      await page.request.get('/api/admin/history?sessionId=' + sessionId)
    ).json()
    expect(history.operations).toMatchObject([
      { tasks: 3, people: 4, result: 'closed' },
    ])
    expect(history.tasks).toHaveLength(3)
    for (const task of history.tasks) expect(task.status).toBe('cancelled')
    expect(
      history.tasks.filter((task: { step: string }) => task.step === 'queued'),
    ).toHaveLength(1)
  } finally {
    await Promise.all(peers.map(peer => peer.page.close()))
    await cleanup()
  }
})

test('窄屏长场次中事件与分享独立翻页，重载保留位置，概况不随分页改变', async ({
  page,
}) => {
  await loginAdmin(page)
  await page.setViewportSize({ width: 375, height: 700 })
  const sessionId = 'a'.repeat(20)
  const at = Date.now()
  // Exercise the paged UI without manufacturing hundreds of real peer transfers.
  await page.route('**/api/admin/history?**', async route => {
    const params = new URL(route.request().url()).searchParams
    const earlyEvents = params.get('eventOffset') === '200'
    const earlyTasks = params.get('taskOffset') === '50'
    const tasks = Array.from({ length: earlyTasks ? 1 : 50 }, (_, i) => ({
      taskId: String(i),
      started: at,
      updated: at,
      sender: 'A',
      receiver: 'B',
      status: earlyTasks ? 'rejected' : 'completed',
      transferLogRef: null,
    }))
    const events = [{ at, kind: earlyEvents ? 'created' : 'together' }]
    await route.fulfill({
      json: {
        rows: [],
        more: false,
        selected: {
          sessionId,
          started: at,
          ended: at,
          peak: 2,
          reason: 'empty',
        },
        tasks,
        events,
        moreEvents: !earlyEvents,
        moreTasks: !earlyTasks,
        operations: [],
        playback: {
          selections: 3,
          recentSources: ['file', 'youtube', 'file'],
          requests: [],
          loadFailures: 1,
          loadRecovered: 1,
          affected: 1,
          buffering: 0,
        },
      },
    })
  })
  await page.goto('/admin?view=history&selected=' + sessionId)
  const detail = page.getByRole('article')
  const button = (name: string) => detail.getByRole('button', { name })
  await expect(detail).toContainText('首次共同开播')
  await expect(button('较新事件')).toBeDisabled()
  await button('较早事件').click()
  await expect(detail).toContainText('创建房间')
  await expect(button('较新事件')).toBeInViewport()
  await expect(detail).toContainText('已完成')
  await button('较早分享').click()
  await expect(detail).toContainText('已拒绝')
  await page.reload()
  await expect(detail).toContainText('已拒绝')
  await expect(detail).toContainText('创建房间')
  await button('较新事件').click()
  await expect(detail).toContainText('首次共同开播')
  await expect(detail).toContainText('已拒绝')
  await expect(detail).toContainText(
    '选片 3 次 · 本地文件 → YouTube → 本地文件',
  )
  await expect(detail).toContainText(
    '在线加载失败 1 次 · 涉及 1 人 · 首帧恢复 1 次',
  )
  expect(await detail.evaluate(e => e.scrollWidth - e.clientWidth)).toBe(0)
})

test('房间管理入口与本场深链接，登录保留场次，原房间不掉线', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('link', { name: '站点管理' }).click()
  await expect(page.getByLabel('管理口令')).toBeVisible()
  const { url, roomId } = await new RoomHelper(page).createRoom('入口房主')
  const id = new URL(url).searchParams.get('session')
  const popup = page.waitForEvent('popup')
  await page.getByRole('link', { name: '管理本场' }).click()
  const admin = await popup
  await expect(admin).toHaveURL('/admin?selected=' + id)
  await admin.getByLabel('管理口令').fill('cinema-test-only')
  await admin.getByRole('button', { name: '登录' }).click()
  await expect(admin.getByRole('article')).toContainText('入口房主')
  await expect(
    admin.getByRole('heading', { name: '在线成员 1 / 7' }),
  ).toBeVisible()
  await admin.getByLabel('搜索实时房间').fill('没有此成员')
  await expect(admin.getByText('暂无匹配房间')).toBeVisible()
  await admin.getByLabel('搜索实时房间').fill('入口房主')
  await expect(admin.getByRole('complementary')).toContainText(roomId)
  await expect(page).toHaveURL(url)
  await admin.close()
})

test('手机系统设置保存后已在线房主按新期限邀请，重载保留且能恢复默认', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 680 })
  await loginAdmin(page)
  const tab = page.getByRole('button', { name: '系统设置' })
  await expect(tab).toBeInViewport({ ratio: 1 })
  await tab.click()
  const form = page.getByRole('form', { name: '房间与邀请' })
  const minutes = form.getByLabel('免密邀请有效期')
  const save = form.getByRole('button', { name: '保存' })
  await expect(minutes).toHaveValue('3')
  await expect(page.getByRole('textbox')).toHaveCount(9)
  await expect(page.getByRole('button', { name: '刷新' })).toHaveCount(0)
  expect(
    await page
      .locator('.adm-settings')
      .evaluate(el => el.scrollWidth <= el.clientWidth),
  ).toBe(true)
  await page.screenshot({ path: test.info().outputPath('settings-mobile.png') })
  const context = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  try {
    const host = await context.newPage()
    await new AuthHelper(host).createProtectedRoom('放映员', '1234')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.evaluate(() => navigator.clipboard.writeText('7'))
    await minutes.click()
    await page.keyboard.press('ControlOrMeta+v')
    await expect(minutes).toHaveValue('7')
    await save.click()
    await expect(form.getByRole('status')).toContainText('已保存')
    await host.getByRole('button', { name: '邀请朋友' }).click()
    await expect(host.getByText('请私发，限 7 分钟')).toBeVisible()
    await page.reload()
    await expect(minutes).toHaveValue('7')
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.screenshot({
      path: test.info().outputPath('settings-desktop.png'),
    })
  } finally {
    await context.close()
    await form.getByRole('button', { name: '恢复默认值' }).click()
    if (await save.isEnabled()) {
      await save.click()
      await expect(form.getByRole('status')).toContainText('已保存')
    }
    await page.reload()
    await expect(minutes).toHaveValue('3')
  }
})

for (const touch of [true, false]) {
  test.describe(touch ? '手机和平板' : '电脑', () => {
    test.use({ hasTouch: touch, isMobile: touch })
    test('系统设置日夜场布局紧凑，切换宽度时保留草稿和焦点', async ({
      page,
    }) => {
      const sizes: [number, number, number][] = touch
        ? [
            [320, 680, 1],
            [375, 812, 1],
            [390, 844, 1],
            [430, 932, 1],
            [768, 1024, 1],
            [1024, 768, 2],
            [820, 1180, 1],
            [1180, 820, 2],
            [1024, 1366, 1],
          ]
        : [
            [1280, 800, 2],
            [1440, 900, 2],
            [1920, 1080, 2],
          ]
      await loginAdmin(page)
      const tab = page.getByRole('button', { name: '系统设置' })
      await tab.click()
      const settings = page.locator('.adm-settings')
      const field = page.getByLabel('房主离线保护')
      await expect(settings.getByRole('textbox')).toHaveCount(9)
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expect(page.locator('html')).toHaveAttribute(
          'data-theme',
          colorScheme,
        )
        for (const [width, height, columns] of sizes) {
          await test.step(
            colorScheme + ' ' + width + '×' + height,
            async () => {
              await page.setViewportSize({ width, height })
              await expect(tab).toBeInViewport({ ratio: 1 })
              const layout = await settings.evaluate((root, tolerance) => {
                const columnCount = (items: Element[]) => {
                  const lefts: number[] = []
                  for (const item of items) {
                    const { left } = item.getBoundingClientRect()
                    if (!lefts.some(x => Math.abs(left - x) <= tolerance))
                      lefts.push(left)
                  }
                  return lefts.length
                }
                const forms = [...root.querySelectorAll('form')]
                return {
                  columns: columnCount(forms),
                  overflow: [
                    document.documentElement,
                    root,
                    ...root.querySelectorAll('form, label, .adm-setting-unit'),
                  ].some(el => el.scrollWidth > el.clientWidth),
                  aligned: forms.every(
                    f =>
                      columnCount([
                        ...f.querySelectorAll('.adm-setting-unit'),
                      ]) === 1,
                  ),
                  compact: [...root.querySelectorAll('input')].every(input => {
                    const { width, height } = input.getBoundingClientRect()
                    const box = getComputedStyle(
                      input.parentElement!,
                      '::before',
                    )
                    const visible =
                      height - parseFloat(box.top) - parseFloat(box.bottom)
                    return (
                      input.inputMode === 'numeric' &&
                      getComputedStyle(input).textAlign === 'center' &&
                      height >= 44 - tolerance &&
                      width >= 52 - tolerance &&
                      width <= 64 + tolerance &&
                      visible >= 32 - tolerance &&
                      visible <= 36 + tolerance
                    )
                  }),
                }
              }, pixelTolerance)
              expect(layout).toEqual({
                columns,
                overflow: false,
                aligned: true,
                compact: true,
              })
              if ([390, 820, 1024, 1440].includes(width))
                await page.screenshot({
                  path: test
                    .info()
                    .outputPath(
                      `settings-${width}x${height}-${colorScheme}.png`,
                    ),
                })
            },
          )
        }
      }
      if (touch) await field.tap()
      else await field.click()
      await page.keyboard.type('120')
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height })
        await expect(field).toBeFocused()
        await expect(field).toHaveValue('120')
      }
      await expect(field).toHaveCSS('outline-style', 'none')
      expect(
        await field.evaluate(
          el => getComputedStyle(el.parentElement!, '::before').outlineWidth,
        ),
      ).toBe('2px')
    })
    test('@webkit-core 系统设置首次点按可退格清空、直接替换，再次点按能局部修改', async ({
      page,
    }) => {
      await page.setViewportSize(
        touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      )
      await loginAdmin(page)
      await page.getByRole('button', { name: '系统设置' }).click()
      const minutes = page.getByLabel('免密邀请有效期')
      const host = page.getByLabel('房主离线保护')
      const hit = async (x: number) => {
        const position = { x, y: 22 }
        if (touch) await minutes.tap({ position })
        else await minutes.click({ position })
      }
      // 两次触点分开，避免被识别为双击选词。
      await hit(10)
      const selected = () =>
        minutes.evaluate((el: HTMLInputElement) => [
          el.selectionStart,
          el.selectionEnd,
        ])
      await expect.poll(selected).toEqual([0, 1])
      await page.keyboard.press('Backspace')
      await expect(minutes).toHaveValue('')
      await expect(page.getByRole('alert')).toHaveCount(0)
      await page.keyboard.type('123')
      await expect(minutes).toHaveValue('123')
      await hit(50)
      await page.keyboard.type('1')
      await expect(minutes).toHaveValue('1231')
      for (const [x, length] of [
        [30, 4],
        [10, 1],
      ] as const) {
        await host.focus()
        await hit(x)
        await expect.poll(selected).toEqual([0, length])
        await page.keyboard.type('7')
        await expect(minutes).toHaveValue('7')
      }
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.type('12')
      await expect(page.getByLabel('空房间保留')).toHaveValue('12')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Backspace')
      await expect(minutes).toHaveValue('')
      await page.keyboard.press('Tab')
      await expect(page.getByRole('alert')).toContainText('整数')
      await expect(
        page
          .getByRole('form', { name: '房间与邀请' })
          .getByRole('button', { name: '保存' }),
      ).toBeDisabled()
    })
  })
}
