import { readFileSync } from 'node:fs'
import { test, expect, type Page, type Route } from '@playwright/test'
import { loginAdmin } from '../fixtures/auth-helper'
import { RoomHelper } from '../fixtures/room-helper'

const file = 'e2e/test-assets/small-video.mp4'
const cdn = 'https://test.bilivideo.com/**'
const link = 'https://www.bilibili.com/video/BV1PnnK61E6r'

test.beforeEach(async ({ page }) => {
  await page.route('https://i0.hdslb.com/**', route =>
    route.fulfill({
      path: 'packages/client/src/assets/stills/afterglow.webp',
      contentType: 'image/webp',
    }),
  )
})

test('直接粘贴自动识别，聊天和选片互不干扰，预览可再次粘贴或取消', async ({
  page,
  context,
  browser,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { roomId } = await new RoomHelper(page).createRoom('房主用户')
  const paste = async (value: string) => {
    await page.evaluate(text => navigator.clipboard.writeText(text), value)
    await page.keyboard.press('Control+v')
  }
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await chat.focus()
  await paste(link)
  await expect(chat).toHaveValue(link)
  const picker = page.getByRole('region', { name: '选片' })
  await expect(picker).toHaveCount(0)
  await page.getByRole('heading', { name: '今晚看什么？' }).click()
  await paste(link + '/?p=2')
  await expect(picker.getByText('哔哩哔哩 · 00:32')).toBeVisible()
  const cover = picker.locator('img')
  await expect(cover).toHaveAttribute(
    'src',
    'https://i0.hdslb.com/bfs/archive/fixture.jpg',
  )
  await expect(cover).toHaveAttribute('referrerpolicy', 'no-referrer')
  await paste(link)
  await expect(picker.getByText('哔哩哔哩 · 00:21')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(page.locator('video')).toHaveCount(0)
  await expect(chat).toHaveValue(link)
  const admin = await browser.newPage()
  try {
    await loginAdmin(admin)
    await admin.getByRole('complementary').getByText(new RegExp(roomId)).click()
    const detail = admin.getByRole('article')
    await expect(detail).toContainText('识别成功，尚未放入房间')
    await expect(detail.getByRole('progressbar')).toHaveCount(0)
    const live = await (await admin.request.get('/api/admin/live')).text()
    expect(live).not.toMatch(
      /coverUrl|hdslb|fixture.jpg|放映室测试短片|BV1PnnK61E6r/,
    )
  } finally {
    await admin.close()
  }
})

async function identify(page: Page, input = link) {
  const field = page.getByRole('textbox', { name: '视频链接' })
  if (!(await field.isVisible()))
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await field.fill(input)
  await expect(
    page.getByRole('heading', { name: '放映室测试短片', level: 3 }),
  ).toBeVisible()
}

const bytes = readFileSync(file)
function serveRange(route: Route) {
  const match = /^bytes=(\d+)-(\d*)/.exec(route.request().headers().range)
  const start = Number(match?.[1] || 0)
  const end = Math.min(Number(match?.[2] || bytes.length - 1), bytes.length - 1)
  return route.fulfill({
    status: 206,
    headers: {
      'accept-ranges': 'bytes',
      'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length,
    },
    contentType: 'video/mp4',
    body: bytes.subarray(start, end + 1),
  })
}

async function serveVideo(page: Page) {
  await page.route(cdn, route => serveRange(route))
}

test('只接受完整视频链接，分享参数在发往房间前移除', async ({ page }) => {
  const requests: string[] = []
  const capture = (payload: string | Buffer | null) => {
    if (typeof payload === 'string' && payload.includes('identify_video'))
      requests.push(payload)
  }
  page.on('websocket', ws =>
    ws.on('framesent', ({ payload }) => capture(payload)),
  )
  page.on('request', req => {
    if (req.url().includes('/socket.io/')) capture(req.postData())
  })
  await new RoomHelper(page).createRoom('房主用户')
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  const field = page.getByLabel('视频链接')
  await field.fill('BV1PnnK61E6r')
  await expect(page.getByRole('alert')).toContainText('完整的哔哩哔哩视频链接')
  expect(requests).toHaveLength(0)
  await identify(
    page,
    link + '/?spm_id_from=333.1007.0.0&vd_source=example&p=2#t=4',
  )
  await expect(
    page.getByRole('button', { name: /P2 · 第二集/ }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain(JSON.stringify(link + '/?p=2'))
})

test('在线选片、分 P、同步、换片取消、字幕、移交与切回本地', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const { url } = await host.createRoom('房主用户')
  const guest = await browser.newPage()
  try {
    await Promise.all([serveVideo(guest), serveVideo(page)])
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await expect(
      guest.getByRole('button', { name: '粘贴视频链接' }),
    ).toHaveCount(0)
    await identify(page, link + '/?p=2')
    await expect(
      page.getByRole('button', { name: /P2 · 第二集/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('哔哩哔哩 · 00:32')).toBeVisible()
    await expect(guest.locator('video')).toHaveCount(0)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 就绪')).toBeVisible()
    const main = page.locator('video')
    const other = guest.locator('video')
    await expect(other).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(main).toHaveJSProperty('paused', true)
    await expect(
      page.getByRole('button', { name: '分享当前视频给成员' }),
    ).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '更换视频' })).toHaveCount(0)
    await page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    await expect(guest.locator('video track')).toHaveCount(1)
    await main.evaluate((video: HTMLVideoElement) => {
      video.currentTime = 5
      video.playbackRate = 1.5
    })
    await expect(other).toHaveJSProperty('currentTime', 5)
    await expect(other).toHaveJSProperty('playbackRate', 1.5)
    const replace = page.getByRole('button', { name: '更换视频' })
    await replace.click()
    await identify(page)
    await page.getByRole('button', { name: /P3 · 分离音轨/ }).click()
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(page.getByRole('alert')).toContainText('单段 MP4')
    await page.keyboard.press('Escape')
    await expect(replace).toBeFocused()
    await expect(main).toHaveJSProperty('currentTime', 5)
    await expect(guest.locator('video track')).toHaveCount(1)
    await guest.reload()
    await expect(page.getByText('2/2 就绪')).toBeVisible()
    await expect(other).toHaveJSProperty('currentTime', 5)
    await expect(guest.locator('video track')).toHaveCount(1)
    await page.getByRole('button', { name: '离开房间' }).click()
    await expect(guest.getByText('1/1 就绪')).toBeVisible()
    await expect(other).toHaveJSProperty('paused', true)
    await expect(other).toHaveJSProperty('currentTime', 5)
    await expect(guest.locator('video track')).toHaveCount(1)
    await new RoomHelper(guest).injectVideoFile(file)
    await expect(other).toHaveAttribute('src', /^blob:/)
    await expect(guest.locator('video track')).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '更换视频' })).toBeEnabled()
  } finally {
    await guest.close()
  }
})

test('只有出错端刷新一次，失败可手动重试并恢复最新房间进度', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const { url } = await host.createRoom('房主用户')
  await serveVideo(page)
  await identify(page)
  await page.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByText('1/1 就绪')).toBeVisible()
  const main = page.locator('video')
  const src = await main.getAttribute('src')
  const guest = await browser.newPage()
  try {
    const addresses = new Set<string>()
    await guest.route(cdn, route => {
      addresses.add(route.request().url())
      return addresses.size <= 2
        ? route.fulfill({ status: 403 })
        : serveRange(route)
    })
    await new RoomHelper(guest).joinRoom(url, '成员乙')
    const retry = guest.getByRole('button', { name: '重试', exact: true })
    await expect(retry).toBeVisible()
    expect(addresses.size).toBe(2)
    await expect(page.getByText('1/2 就绪')).toBeVisible()
    await expect(page.getByRole('article', { name: '成员乙' })).toContainText(
      '加载异常',
    )
    await main.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 6
    })
    await page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    await expect(guest.locator('video track')).toHaveCount(1)
    await retry.click()
    await expect(page.getByText('2/2 就绪')).toBeVisible()
    await expect(guest.locator('video')).toHaveJSProperty('currentTime', 6)
    await expect(main).toHaveAttribute('src', src!)
    await expect(main).toHaveJSProperty('currentTime', 6)
    expect(addresses.size).toBe(3)
  } finally {
    await guest.close()
  }
})

test('手机候场与换片共用选片流程，真实换片清空字幕并回零', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  const host = new RoomHelper(page)
  await host.createRoom('房主用户')
  await serveVideo(page)
  await expect(
    page.getByRole('button', { name: '粘贴视频链接' }),
  ).toBeInViewport()
  await host.injectVideoFile(file)
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  await expect(page.locator('video track')).toHaveCount(1)
  await page.getByRole('button', { name: '更换视频' }).click()
  await identify(page, link + '/')
  await page.setViewportSize({ width: 320, height: 320 })
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('video')).toHaveAttribute(
    'src',
    /bilivideo\.com\/101\//,
  )
  await expect(page.locator('[data-frame-ready="true"]')).toBeVisible()
  await expect(page.locator('video')).toHaveJSProperty('currentTime', 0)
  await expect(page.locator('video track')).toHaveCount(0)
})

test('双端首播失败只换一次地址，已脱离成员在确认换分 P 后回到房间', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await browser.newPage()
  const requests = [new Set<string>(), new Set<string>()]
  try {
    for (const [i, peer] of [page, guest].entries()) {
      await peer.route(cdn, route => {
        requests[i].add(route.request().url())
        return requests[i].size === 1
          ? route.fulfill({ status: 403 })
          : serveRange(route)
      })
    }
    await new RoomHelper(guest).joinRoom(url, '成员丙')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 就绪')).toBeVisible()
    expect(requests[0].size).toBe(2)
    expect(requests[1]).toEqual(requests[0])
    const other = guest.locator('video')
    await other.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 7
    })
    await expect(guest.getByRole('button', { name: /追赶房主/ })).toBeVisible()
    await page.getByRole('button', { name: '更换视频' }).click()
    await identify(page)
    await page.getByRole('button', { name: /P2 · 第二集/ }).click()
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(other).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(page.getByText('2/2 就绪')).toBeVisible()
    await expect(other).toHaveJSProperty('currentTime', 0)
    await expect(guest.getByRole('button', { name: /追赶房主/ })).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('在线成员换址恢复后后台只记录该端故障，实际跟随播放才记共同开播', async ({
  page,
  browser,
}) => {
  const { roomId, url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await browser.newPage()
  const admin = await browser.newPage()
  try {
    await serveVideo(page)
    const failed = new Set<string>()
    await guest.route(cdn, route => {
      failed.add(route.request().url())
      return failed.size === 1
        ? route.fulfill({ status: 403 })
        : serveRange(route)
    })
    await new RoomHelper(guest).joinRoom(url, '成员丁')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 就绪')).toBeVisible()
    await loginAdmin(admin)
    await admin.getByRole('complementary').getByText(new RegExp(roomId)).click()
    const details = admin.getByRole('article')
    await expect(details).toContainText('B · 播放失败 · 已恢复')
    await expect(details).not.toContainText('A · 播放失败')
    await expect(details).not.toContainText('首次共同开播')
    await page
      .locator('video')
      .evaluate((video: HTMLVideoElement) => video.play())
    await expect(guest.locator('video')).toHaveJSProperty('paused', false)
    await expect(details).toContainText('B · 首次共同开播', { timeout: 12000 })
    expect(
      await (await admin.request.get('/api/admin/live')).text(),
    ).not.toMatch(/bilivideo|放映室测试短片|BV1PnnK61E6r/)
  } finally {
    await guest.close()
    await admin.close()
  }
})

test('看板区分加载失败与换片失败，恢复和关闭后仅保留匿名来源记录', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  const { url, roomId } = await new RoomHelper(page).createRoom('房主用户')
  const id = new URL(url).searchParams.get('session')!
  const member = await browser.newPage()
  const admin = await browser.newPage({
    viewport: { width: 1340, height: 950 },
  })
  const detail = admin.getByRole('article')
  const refresh = () => admin.getByRole('button', { name: '刷新' }).click()
  try {
    await serveVideo(page)
    await member.route(cdn, route => route.fulfill({ status: 403 }))
    await new RoomHelper(member).joinRoom(url, '小川')
    await identify(page, link + '/?p=2')
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(
      member.getByRole('button', { name: '重试', exact: true }),
    ).toBeVisible()
    await expect(page.getByText('1/2 就绪')).toBeVisible()
    await page.locator('video').evaluate((v: HTMLVideoElement) => {
      v.currentTime = 6
      v.playbackRate = 1.5
    })
    await loginAdmin(admin)
    await admin.getByLabel('影片来源').selectOption('file')
    const row = admin.getByRole('complementary').getByText(new RegExp(roomId))
    await expect(row).toHaveCount(0)
    await admin.getByLabel('影片来源').selectOption('bilibili')
    await row.click()
    await expect(detail).toContainText('哔哩哔哩 · P2')
    await expect(detail).toContainText('1/2 就绪')
    await expect(detail).toContainText('等待手动重试')
    await expect(detail).toContainText('小川 · 播放失败')
    await expect(
      detail.getByRole('progressbar', { name: '房主进度' }),
    ).toBeVisible()
    await expect(detail).toContainText('1.5×')
    await expect(detail).toContainText('00:06')
    await admin.locator('summary').filter({ hasText: '近 10 分钟' }).click()
    await expect(admin.getByRole('complementary')).toContainText('换址')
    await admin.screenshot({ path: test.info().outputPath('monitor.png') })
    await admin.setViewportSize({ width: 375, height: 820 })
    await admin.screenshot({ path: test.info().outputPath('mobile.png') })
    expect(await detail.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    )
    await member.unroute(cdn)
    await serveVideo(member)
    await member.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByText('2/2 就绪')).toBeVisible()
    await page.getByRole('button', { name: '更换视频' }).click()
    await identify(page, link + '/?p=3')
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(page.getByRole('alert')).toContainText('单段 MP4')
    await refresh()
    await expect(detail).toContainText('最近换片 · 取址失败')
    await expect(detail).toContainText('当前影片未更换')
    await expect(detail).toContainText('哔哩哔哩 · P2')
    await expect(detail).toContainText('B · 播放失败 · 已恢复')
    await expect(detail).toContainText('2/2 就绪')
    const live = await (await admin.request.get('/api/admin/live')).text()
    expect(live).not.toMatch(
      /第一集|第二集|分离音轨|放映室测试短片|coverUrl|hdslb|bilivideo|BV1PnnK61E6r/,
    )
    await detail.getByText('强制关房', { exact: true }).click()
    await admin.getByLabel('关房原因').selectOption('support')
    await admin.getByRole('button', { name: '确认关闭' }).click()
    await expect(detail).toContainText('选片 1 次 · 哔哩哔哩')
    await expect(detail).toContainText('在线加载失败 1 次')
    await expect(detail).toContainText('取址 2 次')
    await expect(detail).not.toContainText('分享完成 0/0')
    const history = await (
      await admin.request.get('/api/admin/history?sessionId=' + id)
    ).text()
    expect(history).not.toMatch(
      /小川|房主用户|第二集|分离音轨|放映室测试短片|coverUrl|hdslb|bilivideo|BV1PnnK61E6r|"position"|"part"|"duration"/,
    )
    expect(JSON.parse(history).rows[0]).toMatchObject({
      sources: ['bilibili'],
      selections: 1,
      loadFailures: 1,
      loadRecovered: 1,
      sourceFailures: 1,
    })
  } finally {
    await member.close()
    await admin.close()
  }
})
