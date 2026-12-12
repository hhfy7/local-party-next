import { readFileSync } from 'node:fs'
import { test, expect, type Page, type Route } from '@playwright/test'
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
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await new RoomHelper(page).createRoom('房主用户')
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
