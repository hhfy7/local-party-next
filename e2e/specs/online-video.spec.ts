import { readFileSync } from 'node:fs'
import {
  test,
  expect,
  type Browser,
  type Page,
  type Route,
} from '@playwright/test'
import { loginAdmin } from '../fixtures/auth-helper'
import { RoomHelper } from '../fixtures/room-helper'

const file = 'e2e/test-assets/small-video.mp4'
const cdn = 'https://test.bilivideo.com/**'
const link = 'https://www.bilibili.com/video/BV1PnnK61E6r'

// Register first so specific fixtures take precedence. An unmocked platform
// or CDN request must fail locally, even from a second browser context.
async function offline(page: Page) {
  await page.route(
    url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1',
    async route => {
      await route.abort()
      expect
        .soft(
          new URL(route.request().url()).hostname,
          '在线点播测试漏配了外部请求样本',
        )
        .toBe('127.0.0.1')
    },
  )
  await page.route('https://{i0.hdslb.com,i.ytimg.com}/**', route =>
    route.fulfill({
      path: 'packages/client/src/assets/stills/afterglow.webp',
      contentType: 'image/webp',
    }),
  )
}

async function peerPage(
  browser: Browser,
  options?: Parameters<Browser['newPage']>[0],
) {
  const page = await browser.newPage(options)
  await offline(page)
  return page
}

test.beforeEach(async ({ page }) => {
  await offline(page)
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
    await page.keyboard.press('ControlOrMeta+v')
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
  const admin = await peerPage(browser)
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
    await page.getByRole('button', { name: '粘贴选片' }).click()
  await field.fill(input)
  await expect(
    page
      .getByRole('region', { name: '选片' })
      .getByRole('heading', { name: '放映室测试短片', level: 3 }),
  ).toBeVisible()
}

const bytes = readFileSync(file)
const portrait = readFileSync('e2e/test-assets/portrait.mp4')
function serveRange(route: Route, media = bytes) {
  const match = /^bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '')
  const start = Number(match?.[1] || 0)
  const end = Math.min(Number(match?.[2] || media.length - 1), media.length - 1)
  return route.fulfill({
    status: 206,
    headers: {
      'accept-ranges': 'bytes',
      'content-range': 'bytes ' + start + '-' + end + '/' + media.length,
    },
    contentType: 'video/mp4',
    body: media.subarray(start, end + 1),
  })
}

async function serveVideo(page: Page) {
  await page.route(cdn, route => serveRange(route))
}

function trackIdentifications(page: Page) {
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
  return requests
}

test('只接受完整视频链接，分享参数在发往房间前移除', async ({ page }) => {
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  await page.getByRole('button', { name: '粘贴选片' }).click()
  const field = page.getByLabel('视频链接')
  await field.fill('BV1PnnK61E6r')
  await expect(page.getByRole('alert')).toContainText('完整的视频链接')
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

test('聊天粘贴长链接先保留尾部的分 P 和 YouTube ID，超长普通消息留在草稿', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  const send = page.getByRole('button', { name: '发送消息' })
  const paste = async (value: string) => {
    await chat.focus()
    await chat.selectText()
    await page.evaluate(text => navigator.clipboard.writeText(text), value)
    await page.keyboard.press('ControlOrMeta+v')
  }
  const param = 'from=' + 'a'.repeat(200)
  const bili = link + '/?' + param + '&p=2'
  await paste(bili)
  await expect(chat).toHaveValue(bili)
  await expect(page.getByText('将发送精简链接 ' + link + '/?p=2')).toBeVisible()
  await chat.press('Enter')
  await expect(chat).toHaveValue('')
  await expect(page.getByRole('log')).toContainText('P2 · 第二集 · 00:32')
  expect(requests).toHaveLength(0)
  await page.getByRole('button', { name: '选集', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'P2 · 第二集' }),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '取消选片' }).click()
  const youtube = 'https://www.youtube.com/watch?'
  await paste(youtube + param + '&v=M7lc1UVf-VE')
  await page.getByRole('button', { name: '发送推荐' }).click()
  await expect(page.getByRole('log')).toContainText('同步测试 M7lc1UVf-VE')
  await expect(chat).toHaveValue('')
  for (const value of [
    '字'.repeat(201),
    '推荐 ' + bili,
    bili + link,
    (bili + '#').padEnd(2049, 'x'),
  ]) {
    await paste(value)
    await expect(send).toBeDisabled()
    await chat.press('Enter')
    await expect(chat).toHaveValue(value)
    await expect(page.getByRole('alert')).toContainText('200')
  }
  await paste('字'.repeat(200))
  await send.click()
  await expect(page.getByRole('log')).toContainText('字'.repeat(200))
  expect(requests).toHaveLength(1)
})

test('待播按视频 ID 和分 P 去重，聊天与粘贴复用预览，确认时才重新识别', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await serveVideo(page)
  await new RoomHelper(page).createRoom('房主用户')
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  const picker = page.getByRole('region', { name: '选片' })
  const add = picker.getByRole('button', { name: '加入待播' })
  const queued = picker.getByRole('button', { name: '已在待播' })
  await identify(page, link)
  await add.click()
  await expect(button('待播 1')).toBeVisible()
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await chat.fill(link.replace('www.', 'm.') + '/?p=1&vd_source=test#t=12')
  await chat.press('Enter')
  await page
    .getByRole('article', { name: '影片推荐' })
    .getByRole('button', { name: '选集' })
    .click()
  await expect(queued).toBeDisabled()
  expect(requests).toHaveLength(1)
  await button('P2 · 第二集').click()
  await add.click()
  await expect(button('待播 2')).toBeVisible()
  await identify(page, link.replace('https://www.', 'http://') + '/?t=8&p=2')
  await expect(queued).toBeDisabled()
  await expect(button('P2 · 第二集')).toHaveAttribute('aria-pressed', 'true')
  expect(requests).toHaveLength(1)
  await picker.getByRole('button', { name: '放入房间' }).click()
  await expect(page.locator('video')).toHaveAttribute(
    'src',
    /bilivideo\.com\/102\//,
  )
  expect(requests).toHaveLength(2)
  await expect(button('待播 1')).toBeVisible()
  await button('待播 1').click()
  await expect(
    page.getByRole('listitem').filter({ hasText: '第一集' }),
  ).toHaveCount(1)
})

test('YouTube 待播复用各形式链接，移除后再次识别，不合并不同 ID', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  const open = async (url: string) => {
    await page.getByRole('button', { name: '粘贴选片' }).click()
    await page.getByLabel('视频链接', { exact: true }).fill(url)
  }
  const id = 'M7lc1UVf-VE'
  const add = page.getByRole('button', { name: '加入待播' })
  await open('https://youtu.be/' + id + '?si=hello')
  await add.click()
  for (const url of [
    'https://m.youtube.com/watch?t=15&v=' + id + '&list=abc',
    'https://youtube.com/shorts/' + id,
    'https://www.youtube.com/embed/' + id + '?start=3',
  ]) {
    await open(url)
    await expect(page.getByRole('button', { name: '已在待播' })).toBeDisabled()
    await page.getByRole('button', { name: '取消选片' }).click()
  }
  expect(requests).toHaveLength(1)
  await open('https://youtu.be/M7lc1UVf-Ve')
  await add.click()
  await page.getByRole('button', { name: '待播 2' }).click()
  await page
    .getByRole('button', { name: '移除 同步测试 ' + id, exact: true })
    .click()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await open('https://www.youtube.com/watch?v=' + id)
  await add.click()
  await expect(page.getByRole('button', { name: '待播 2' })).toBeVisible()
  expect(requests).toHaveLength(3)
})

test('房主从聊天预览并混排待播，保留原片和分享，确认时重新识别指定分集', async ({
  page,
  browser,
}) => {
  const requests = trackIdentifications(page)
  const host = new RoomHelper(page)
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showOpenFilePicker')
  })
  const { url } = await host.createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await host.injectVideoFile(file)
    await expect(page.getByText('1/2 可播放', { exact: true })).toBeVisible()
    await page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    const video = page
      .getByRole('region', { name: '视频播放器' })
      .locator('video')
    await expect(video.locator('track')).toHaveCount(1)
    await video.evaluate((el: HTMLVideoElement) => {
      el.currentTime = 3
    })
    await host.shareVideo()
    const accept = guest.getByRole('button', { name: '接受', exact: true })
    await expect(accept).toBeVisible()
    const queue = page.getByRole('button', { name: /^待播 / })
    await expect(queue).toHaveCount(0)
    await page.getByRole('button', { name: '换片', exact: true }).click()
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '打开本地视频' }).click(),
    ])
    await chooser.setFiles({
      name: 'next.mp4',
      mimeType: 'video/mp4',
      buffer: bytes,
    })
    const add = page.getByRole('button', { name: '加入待播' })
    await add.click()
    await expect(queue).toHaveText('待播 1')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const input = guest.getByRole('textbox', { name: '聊天消息' })
    for (const message of [
      '推荐 ' + link,
      'https://www.bilibili.com/video/BV12',
      link + '/?spm_id_from=example',
    ]) {
      await input.fill(message)
      await input.press('Enter')
      await expect(input).toHaveValue('')
    }
    const cardsForGuest = guest.getByRole('article', { name: '影片推荐' })
    const cards = page.getByRole('article', { name: '影片推荐' })
    await expect(cards).toHaveCount(2)
    await expect(cards.first()).toContainText('推荐')
    const preview = cards.last().getByRole('button', { name: '选集' })
    await expect(
      cardsForGuest.getByRole('button', { name: '选集' }),
    ).toHaveCount(0)
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('我想看第二集')
    expect(requests).toHaveLength(0)
    await preview.click()
    await page.getByRole('button', { name: /P2 · 第二集/ }).click()
    await page
      .getByRole('region', { name: '选片' })
      .getByRole('button', { name: '加入待播' })
      .click()
    await expect(draft).toHaveValue('我想看第二集')
    await expect(queue).toHaveText('待播 2')
    await expect(guest.getByRole('button', { name: /^待播 / })).toHaveCount(0)
    await expect(guest.getByText('next.mp4')).toHaveCount(0)
    await expect(accept).toBeVisible()
    await expect(video).toHaveJSProperty('currentTime', 3)
    await expect(video.locator('track')).toHaveCount(1)
    await queue.click()
    const dialog = page.getByRole('dialog', { name: '待播列表' })
    await dialog.getByRole('button', { name: '置顶 放映室测试短片' }).click()
    await expect(dialog.getByRole('listitem').first()).toContainText('第二集')
    await dialog.getByRole('button', { name: '确认换片' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(guest.locator('video')).toHaveAttribute(
      'src',
      /bilivideo\.com\/102\//,
    )
    await expect(video).toHaveJSProperty('paused', true)
    await expect(video.locator('track')).toHaveCount(0)
    expect(requests).toHaveLength(2)
    expect(requests[1]).toContain(JSON.stringify(link + '/?p=2'))
    await expect(queue).toHaveText('待播 1')
    await queue.click()
    await dialog.getByRole('button', { name: '移除 next.mp4' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(queue).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('手机待播在片尾提示一次，稍后再说保留原片，确认后才打开本地文件', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await new RoomHelper(page).createRoom('房主用户')
  await serveVideo(page)
  await identify(page)
  await page.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
  await page.locator('#hidden-file-input').setInputFiles(file)
  await page.getByRole('button', { name: '加入待播' }).click()
  const queue = page.getByRole('button', { name: '待播 1' })
  await expect(queue).toBeInViewport()
  const video = page.locator('video')
  await video.evaluate(async (el: HTMLVideoElement) => {
    el.currentTime = el.duration - 0.45
    await el.play()
  })
  const prompt = page.getByRole('dialog', { name: /这部看完了/ })
  await expect(prompt).toContainText('small-video.mp4')
  await prompt.getByRole('button', { name: '稍后再说' }).click()
  await expect(video).toHaveAttribute('src', /bilivideo\.com/)
  await queue.click()
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(video).toHaveAttribute('src', /^blob:/)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(queue).toHaveCount(0)
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
})

test('待播切换失败仍保留原片和待播项', async ({ page }) => {
  const host = new RoomHelper(page)
  await host.createRoom('房主用户')
  await host.injectVideoFile(file)
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '换片', exact: true }).click()
  await identify(page)
  await page.getByRole('button', { name: /P3 · 分离音轨/ }).click()
  await page.getByRole('button', { name: '加入待播' }).click()
  await page.getByRole('button', { name: '待播 1' }).click()
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(page.getByRole('alert')).toContainText('单段 MP4')
  await expect(page.locator('video')).toHaveAttribute('src', /^blob:/)
  await expect(
    page.getByRole('button', { name: '移除 放映室测试短片' }),
  ).toBeEnabled()
})

test('在线选片、分 P、同步、换片取消、字幕、移交与切回本地', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const { url } = await host.createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    let requests = 0
    await guest.route(cdn, route => {
      requests++
      return serveRange(route)
    })
    await serveVideo(page)
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await expect(guest.getByRole('button', { name: '粘贴选片' })).toHaveCount(0)
    await identify(page, link + '/?p=2')
    await expect(
      page.getByRole('button', { name: /P2 · 第二集/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('哔哩哔哩 · 00:32')).toBeVisible()
    await expect(guest.locator('video')).toHaveCount(0)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    expect(requests).toBe(1)
    const main = page.locator('video')
    const other = guest.locator('video')
    await expect(other).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(main).toHaveJSProperty('paused', true)
    await expect(
      page.getByRole('button', { name: /^分享(影片给成员|给)/ }),
    ).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '换片' })).toHaveCount(0)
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
    const replace = page.getByRole('button', { name: '换片' })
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
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(other).toHaveJSProperty('currentTime', 5)
    await expect(guest.locator('video track')).toHaveCount(1)
    await page.getByRole('button', { name: '离开房间' }).click()
    await expect(guest.getByText('1/1 可播放')).toBeVisible()
    await expect(other).toHaveJSProperty('paused', true)
    await expect(other).toHaveJSProperty('currentTime', 5)
    await expect(guest.locator('video track')).toHaveCount(1)
    await new RoomHelper(guest).injectVideoFile(file)
    await expect(other).toHaveAttribute('src', /^blob:/)
    await expect(guest.locator('video track')).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '换片' })).toBeEnabled()
  } finally {
    await guest.close()
  }
})

test('手机首帧时长晚到、普通播放受限，房主前后跳转仍能自动同步哔哩哔哩', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    await new RoomHelper(guest).joinRoom(url, '手机', true)
    await guest.evaluate(() => {
      const proto = HTMLMediaElement.prototype
      const play = proto.play
      proto.play = function () {
        return this.muted
          ? play.call(this)
          : Promise.reject(new DOMException('Policy', 'NotAllowedError'))
      }
      const duration = Object.getOwnPropertyDescriptor(proto, 'duration')!
      Object.defineProperty(proto, 'duration', {
        ...duration,
        get() {
          return 0
        },
      })
      document.addEventListener(
        'canplay',
        event => {
          const video = event.target as HTMLVideoElement
          // The native decoder is ready before the browser exposes the duration.
          setTimeout(() => {
            Object.defineProperty(proto, 'duration', duration)
            video.dispatchEvent(new Event('durationchange'))
          }, 100)
        },
        { capture: true, once: true },
      )
      document.addEventListener(
        'loadeddata',
        e => e.stopImmediatePropagation(),
        true,
      )
    })
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(guest.locator('[data-frame-ready="true"]')).toBeVisible()
    const video = guest.locator('video')
    const timeline = guest.getByRole('progressbar', { name: '播放进度' })
    const box = (await timeline.boundingBox())!
    await timeline.tap({ position: { x: box.width * 0.8, y: box.height / 2 } })
    await expect(video).toHaveJSProperty('currentTime', 0)
    await expect(
      guest.getByRole('button', { name: '等待房主播放' }),
    ).toBeDisabled()
    const hostSlider = page.getByRole('slider', { name: '播放进度' })
    const bar = (await hostSlider.boundingBox())!
    await hostSlider.click({
      position: { x: bar.width * 0.3, y: bar.height / 2 },
    })
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeCloseTo(9, 0)
    await expect(video).toHaveJSProperty('paused', true)
    await expect(guest.getByRole('button', { name: /追赶房主/ })).toHaveCount(0)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect(video).toHaveJSProperty('paused', false)
    await expect(video).toHaveJSProperty('muted', true)
    await guest.getByRole('button', { name: '开启声音' }).tap()
    await expect(video).toHaveJSProperty('muted', false)
    await guest.getByRole('button', { name: '暂停', exact: true }).tap()
    const member = page.getByRole('article', { name: '手机' })
    await expect(member).toContainText('临时暂停')
    await page.getByRole('button', { name: '前进 10 秒' }).click()
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(18)
    await expect(video).toHaveJSProperty('paused', true)
    await expect(member).toContainText('临时暂停')
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    await expect(page.getByText('暂停了视频', { exact: true })).toBeVisible()
    await expect(page.getByRole('article', { name: '房主用户' })).toContainText(
      '房间已暂停',
    )
    await expect(member).toContainText('临时暂停')
    await guest.getByRole('button', { name: '播放', exact: true }).tap()
    await expect(member).toContainText('跟随房主')
    await expect(video).toHaveJSProperty('paused', true)
    await expect(
      guest.getByRole('button', { name: '等待房主播放' }),
    ).toBeDisabled()
  } finally {
    await guest.close()
  }
})

test('暂停后手机入房，自动或点击加载画面，保持静音暂停并跟上最新进度', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  await serveVideo(page)
  await identify(page)
  await page.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByText('1/1 可播放')).toBeVisible()
  const skip = page.getByRole('button', { name: '前进 10 秒' })
  await skip.click()
  await expect(page.getByText('房间已暂停')).toBeVisible()

  const join = async (name: string, blockFirstLoad: boolean) => {
    const guest = await peerPage(browser, {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    await serveVideo(guest)
    await guest.addInitScript(block => {
      // Simulate a browser ignoring preload="auto". Keep real playback and
      // decoding, but require a second, explicit load on one of the phones.
      const proto = HTMLVideoElement.prototype
      const setAttribute = proto.setAttribute
      proto.setAttribute = function (key, value) {
        setAttribute.call(this, key, key === 'preload' ? 'none' : value)
      }
      const load = proto.load
      proto.load = function () {
        if (block) {
          block = false
          return
        }
        load.call(this)
      }
      document.addEventListener(
        'play',
        () => {
          document.body.dataset.played = 'true'
        },
        true,
      )
    }, blockFirstLoad)
    await new RoomHelper(guest).joinRoom(url, name, true)
    return guest
  }
  const automatic = await join('自动加载', false)
  const manual = await join('手动加载', true)
  try {
    const load = manual.getByRole('button', { name: '点击加载画面' })
    await expect(load).toBeVisible()
    await expect(manual.getByText('房主已暂停 · 00:10')).toBeVisible()
    await expect(page.getByText('2/3 可播放')).toBeVisible()
    await expect(automatic.locator('video')).toHaveJSProperty('currentTime', 10)
    await skip.click()
    await expect(manual.getByText('房主已暂停 · 00:20')).toBeVisible()
    await manual.setViewportSize({ width: 568, height: 320 })
    await expect(manual.getByText('房主已暂停 · 00:20')).toBeInViewport({
      ratio: 1,
    })
    await expect(load).toBeInViewport({ ratio: 1 })
    await load.tap()
    await expect(load).toBeHidden()
    await expect(page.getByText('3/3 可播放')).toBeVisible()
    for (const peer of [page, automatic, manual]) {
      const video = peer.locator('video')
      await expect(video).toHaveJSProperty('currentTime', 20)
      await expect(video).toHaveJSProperty('paused', true)
      await expect(peer.locator('body')).not.toHaveAttribute(
        'data-played',
        'true',
      )
    }
    await expect(page.getByText('临时暂停')).toHaveCount(0)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    for (const guest of [automatic, manual])
      await expect(guest.locator('video')).toHaveJSProperty('paused', false)
  } finally {
    await automatic.close()
    await manual.close()
  }
})

test('哔哩哔哩网络：房主首个 CDN 请求一直无响应时只换址一次，双端实际解码播放', async ({
  page,
  browser,
}) => {
  test.setTimeout(45000)
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const member = await peerPage(browser)
  const addresses = new Set<string>()
  const pending = Promise.withResolvers<void>()
  try {
    await serveVideo(member)
    await page.route(cdn, async route => {
      addresses.add(route.request().url())
      if (addresses.size > 1) return serveRange(route)
      await pending.promise
      await route.abort()
    })
    await new RoomHelper(member).joinRoom(url, '成员丙')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/2 可播放')).toBeVisible()
    expect(addresses.size).toBe(1)
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 25000 })
    const [firstAddress] = addresses
    if (!firstAddress) throw new Error('未捕获房主的首个 CDN 请求')
    await expect(member.locator('video')).toHaveAttribute('src', firstAddress)
    await page.locator('.player-picture').click()
    const playbackTime = (peer: Page) =>
      peer
        .locator('video')
        .evaluate((v: HTMLVideoElement) =>
          !v.paused && v.getVideoPlaybackQuality().totalVideoFrames > 0
            ? v.currentTime
            : 0,
        )
    await expect
      .poll(
        async () => {
          const [hostTime, memberTime] = await Promise.all([
            playbackTime(page),
            playbackTime(member),
          ])
          return (
            hostTime > 1 &&
            memberTime > 1 &&
            Math.abs(hostTime - memberTime) < 0.5
          )
        },
        { timeout: 8000 },
      )
      .toBe(true)
    expect(addresses.size).toBe(2)
  } finally {
    pending.resolve()
    await member.close()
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
  await expect(page.getByText('1/1 可播放')).toBeVisible()
  const main = page.locator('video')
  const src = await main.getAttribute('src')
  const guest = await peerPage(browser)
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
    await expect(page.getByText('1/2 可播放')).toBeVisible()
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
    await expect(page.getByText('2/2 可播放')).toBeVisible()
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
  await expect(page.getByRole('button', { name: '粘贴选片' })).toBeInViewport()
  await host.injectVideoFile(file)
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  await expect(page.locator('video track')).toHaveCount(1)
  await page.getByRole('button', { name: '换片' }).click()
  await identify(page, link + '/')
  await expect(page.getByRole('button', { name: '加入待播' })).toBeInViewport({
    ratio: 0.95,
  })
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

test('双端首播失败只换一次地址，确认换分 P 后清除临时暂停', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  const hostRequests = new Set<string>()
  const guestRequests = new Set<string>()
  try {
    for (const [peer, requests] of [
      [page, hostRequests],
      [guest, guestRequests],
    ] as const) {
      await peer.route(cdn, route => {
        requests.add(route.request().url())
        return requests.size === 1
          ? route.fulfill({ status: 403 })
          : serveRange(route)
      })
    }
    await new RoomHelper(guest).joinRoom(url, '成员丙')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    expect(hostRequests.size).toBe(2)
    expect(guestRequests).toEqual(hostRequests)
    const other = guest.locator('video')
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await guest.getByRole('button', { name: '暂停', exact: true }).click()
    await expect(guest.getByText(/临时暂停 ·/)).toBeVisible()
    await page.getByRole('button', { name: '换片' }).click()
    await identify(page)
    await page.getByRole('button', { name: /P2 · 第二集/ }).click()
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(other).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(other).toHaveJSProperty('currentTime', 0)
    await expect(guest.getByText(/临时暂停 ·/)).toHaveCount(0)
    await expect(page.getByRole('article', { name: '成员丙' })).toContainText(
      '跟随房主',
    )
  } finally {
    await guest.close()
  }
})

const ytApi = 'https://www.youtube.com/iframe_api'
const ytLink = 'https://youtu.be/M7lc1UVf-VE?si=discard&t=3'
async function youtube(page: Page, media = bytes) {
  await page.route(ytApi, route =>
    route.fulfill({
      path: 'e2e/fixtures/youtube-player.js',
      contentType: 'application/javascript',
    }),
  )
  await page.route('**/youtube-fixture.mp4', route => serveRange(route, media))
  return page.frameLocator('.youtube-viewport iframe').locator('video')
}

async function selectYouTube(page: Page) {
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接').fill(ytLink)
  await expect(page.getByText('YouTube · 00:30')).toBeVisible()
  await expect(page.locator('.source-cover img')).toHaveAttribute(
    'src',
    'https://i.ytimg.com/vi/M7lc1UVf-VE/mqdefault.jpg',
  )
  await expect(page.getByText(/使用 YouTube 官方播放器/)).toBeVisible()
  await page.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByText(/房主控制 ·/)).toBeVisible()
}

test('YouTube 竖屏推荐在手机、平板和电脑保留同一播放器，全屏不影响另一端跟随', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    const main = await youtube(page, portrait)
    const other = await youtube(guest, portrait)
    await new RoomHelper(guest).joinRoom(url, '成员')
    await recommend(guest, 'https://youtube.com/shorts/J0SsvMpSXv4?si=discard')
    await cards(page).getByRole('button', { name: '放入房间' }).click()
    const desktopEnter = page.getByRole('button', { name: '全屏', exact: true })
    await expect(desktopEnter).toBeVisible()
    await expect(page.locator('.youtube-actions')).toHaveCount(0)
    const frame = guest.locator('.youtube-viewport iframe')
    const enter = guest.getByRole('button', { name: '全屏', exact: true })
    const follow = guest.getByRole('button', { name: '开启跟随' })
    await expect(follow).toBeVisible()
    const original = await frame.elementHandle()
    // A phone can accept fullscreen but rotate it to landscape. Detect even
    // successful requests, including ones immediately followed by an exit.
    await guest.evaluate(() => {
      const request = Element.prototype.requestFullscreen
      Element.prototype.requestFullscreen = function (options) {
        document.body.dataset.requestedFullscreen = 'yes'
        return request.call(this, options)
      }
    })
    for (const [width, height] of [
      [320, 480],
      [390, 651],
      [568, 320],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [390, 844],
    ] as const) {
      await guest.setViewportSize({ width, height })
      for (const control of [frame, enter, follow])
        await expect(control).toBeInViewport({ ratio: 1 })
      const box = await frame.boundingBox()
      expect(box?.height).toBeGreaterThanOrEqual(200)
      expect(box?.width).toBeGreaterThanOrEqual(200)
      const button = (await enter.boundingBox())!
      expect(button.width).toBeGreaterThanOrEqual(44)
      expect(button.height).toBeGreaterThanOrEqual(44)
      expect(
        button.y >= box!.y + box!.height || button.x >= box!.x + box!.width,
      ).toBe(true)
      // Allow the official timeline to use the margins on a short phone.
      if (height === 651) {
        expect(box!.width).toBeGreaterThanOrEqual(280)
        await guest.getByRole('button', { name: '放大聊天区' }).tap()
        await expect(frame).toBeHidden()
        expect(
          await guest.getByRole('log').evaluate(el => el.clientHeight),
        ).toBeGreaterThan(300)
        await expect(guest.getByLabel('聊天消息')).toBeInViewport({ ratio: 1 })
        await guest.getByRole('button', { name: '还原播放区' }).tap()
        await expect(follow).toBeInViewport({ ratio: 1 })
        expect(await original.evaluate(el => el.isConnected)).toBe(true)
      }
      if (height >= 768) {
        expect(box!.height).toBeGreaterThan(box!.width)
        await expect(guest.getByLabel('聊天消息')).toBeInViewport({ ratio: 1 })
      }
      if (width === 768) {
        await enter.tap()
        await expect(
          guest.locator('[data-page-fullscreen="true"]'),
        ).toBeVisible()
        expect((await frame.boundingBox())!.height).toBeGreaterThan(950)
        await guest.getByRole('button', { name: '退出全屏' }).tap()
      }
    }
    await enter.tap()
    await expect(guest.locator('[data-page-fullscreen="true"]')).toBeVisible()
    await expect(guest.locator('body')).not.toHaveAttribute(
      'data-requested-fullscreen',
      'yes',
    )
    await expect(follow).toBeInViewport({ ratio: 1 })
    const full = await frame.boundingBox()
    expect(full!.height).toBeGreaterThan(740)
    expect(full!.width).toBe(390)
    await follow.tap()
    await main.evaluate((v: HTMLVideoElement) => v.play())
    await expect(other).toHaveJSProperty('paused', false)
    const audio = await other.evaluateHandle(
      async (video: HTMLVideoElement) => {
        video.muted = false
        video.volume = 0.5
        const context = new AudioContext()
        await context.resume()
        const analyser = context.createAnalyser()
        context
          .createMediaElementSource(video)
          .connect(analyser)
          .connect(context.destination)
        return analyser
      },
    )
    const hasSound = () =>
      audio.evaluate(analyser => {
        const samples = new Float32Array(analyser.fftSize)
        analyser.getFloatTimeDomainData(samples)
        return samples.some(sample => Math.abs(sample) > 0.005)
      })
    await expect.poll(hasSound).toBe(true)
    await guest.getByRole('button', { name: '退出全屏' }).tap()
    await expect(enter).toBeVisible()
    await expect(guest.locator('.youtube-actions')).toHaveCount(0)
    expect((await frame.boundingBox())!.height).toBeGreaterThan(440)
    expect(
      await guest.getByRole('log').evaluate(el => el.clientHeight),
    ).toBeGreaterThan(120)
    expect(await original.evaluate(el => el.isConnected)).toBe(true)
    await expect(other).toHaveJSProperty('paused', false)
    await expect(other).toHaveJSProperty('muted', false)
    await expect(other).toHaveJSProperty('volume', 0.5)
    const before = await other.evaluate((v: HTMLVideoElement) => v.currentTime)
    await enter.tap()
    await guest.setViewportSize({ width: 844, height: 390 })
    await expect(
      guest.getByRole('button', { name: '退出全屏' }),
    ).toBeInViewport({ ratio: 1 })
    await guest.setViewportSize({ width: 390, height: 844 })
    await guest.getByRole('button', { name: '退出全屏' }).tap()
    await expect
      .poll(() => other.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(before)
    await expect.poll(hasSound).toBe(true)
    await desktopEnter.click()
    await expect(page.locator('.youtube-stage:fullscreen')).toHaveCount(1)
    const desktop = await page.locator('.youtube-viewport iframe').boundingBox()
    expect(desktop!.height).toBe(page.viewportSize()!.height)
    expect(desktop!.width / desktop!.height).toBeCloseTo(9 / 16, 2)
    await page.evaluate(() => document.exitFullscreen())
    await expect(
      page.getByRole('button', { name: '全屏', exact: true }),
    ).toBeVisible()
    await expect(main).toHaveJSProperty('paused', false)
  } finally {
    await guest.close()
  }
})

test('竖屏全屏被拒绝时在网页内展开，退出后换回横片恢复聊天与布局', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await new RoomHelper(page).createRoom('房主用户')
  await page.evaluate(() => {
    HTMLElement.prototype.requestFullscreen = () =>
      Promise.reject(new Error('blocked'))
  })
  await youtube(page, portrait)
  await page.route(cdn, route =>
    serveRange(
      route,
      route.request().url().includes('/101/') ? portrait : bytes,
    ),
  )
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接').fill('https://youtu.be/J0SsvMpSXv4')
  await page.getByRole('button', { name: '放入房间' }).click()
  const chat = page.getByLabel('聊天消息')
  const enter = page.getByRole('button', { name: '全屏', exact: true })
  await chat.fill('保留草稿')
  await enter.click()
  await expect(chat).toBeHidden()
  await expect(page.getByRole('button', { name: '退出全屏' })).toBeInViewport({
    ratio: 1,
  })
  const iframe = page.locator('.youtube-viewport iframe')
  await expect(iframe).toBeInViewport({ ratio: 1 })
  expect((await iframe.boundingBox())!.height).toBeGreaterThan(740)
  await page.keyboard.press('Escape')
  await expect(chat).toHaveValue('保留草稿')
  await expect(chat).toBeInViewport()
  await page.getByRole('button', { name: '换片' }).click()
  await identify(page)
  await page.getByRole('button', { name: '确认换片' }).click()
  const video = page.locator('video')
  await expect(video).toHaveJSProperty('videoHeight', 480)
  expect((await video.boundingBox())!.height).toBeGreaterThan(440)
  await enter.click()
  await expect(page.getByRole('button', { name: '退出全屏' })).toBeInViewport()
  expect((await video.boundingBox())!.height).toBe(844)
  await page.getByRole('button', { name: '退出全屏' }).click()
  await page.setViewportSize({ width: 568, height: 320 })
  expect((await video.boundingBox())!.height).toBeGreaterThan(230)
  await expect(enter).toBeInViewport({ ratio: 1 })
  await expect(chat).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '换片' }).click()
  await identify(page, link + '/?p=2')
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(video).toHaveJSProperty('videoHeight', 1080)
  expect((await video.boundingBox())!.height).toBeCloseTo((370 * 9) / 16, 1)
  await expect(chat).toHaveValue('保留草稿')
})

test('YouTube 密钥无效或额度耗尽时只提示房主，哔哩哔哩继续同步并可再次选片', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    const external: string[] = []
    for (const viewer of [page, guest]) {
      viewer.on('request', req => {
        if (/youtube|ytimg/.test(req.url())) external.push(req.url())
      })
      await serveVideo(viewer)
    }
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    const main = page.locator('video')
    const other = guest.locator('video')
    const src = await main.getAttribute('src')
    await main.evaluate(async (video: HTMLVideoElement) => {
      video.currentTime = 2
      await video.play()
    })
    await expect(other).toHaveJSProperty('paused', false)
    await page.getByRole('button', { name: '换片' }).click()
    await page.getByRole('button', { name: '粘贴选片' }).click()
    const error = page.getByRole('alert')
    await recommend(guest, 'https://youtu.be/OverQuota01')
    await expect(cards(page)).toContainText('暂不支持 YouTube 播放')
    await expect(cards(guest)).toContainText('OverQuota01')
    await expect(cards(guest)).not.toContainText('暂不支持 YouTube 播放')
    for (const id of ['BadKey00001', 'OverQuota01', 'RateLimit01']) {
      await page.getByLabel('视频链接').fill('https://youtu.be/' + id)
      await expect(error).toContainText('暂不支持 YouTube 播放')
      await expect(error).toBeInViewport()
      await expect(page.getByRole('button', { name: '确认换片' })).toHaveCount(
        0,
      )
      await expect(guest.getByRole('alert')).toHaveCount(0)
      for (const video of [main, other]) {
        await expect(video).toHaveAttribute('src', src!)
        await expect(video).toHaveJSProperty('paused', false)
      }
    }
    expect(external).toEqual([])
    expect(
      await other.evaluate((v: HTMLVideoElement) => v.currentTime),
    ).toBeGreaterThan(2)
    await identify(page, link + '/?p=2')
    await expect(error).toHaveCount(0)
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(other).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
  } finally {
    await guest.close()
  }
})

test('YouTube 同屏播放、前后跳转、成员追赶、暂停换片和移交', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const { url } = await host.createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    const main = await youtube(page)
    const other = await youtube(guest)
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await selectYouTube(page)
    await expect(page.getByLabel('选择字幕文件')).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '换片' })).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '开启跟随' })).toBeVisible()
    await main.evaluate((v: HTMLVideoElement) => v.play())
    await expect(guest.getByText('播放并追赶', { exact: true })).toBeVisible()
    await expect(other).toHaveJSProperty('paused', true)
    await guest.getByRole('button', { name: '播放并追赶' }).click()
    await expect(other).toHaveJSProperty('paused', false)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await main.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 16
    })
    await expect
      .poll(() => other.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(15)
    await main.evaluate((v: HTMLVideoElement) => {
      v.pause()
      v.currentTime = 3
      v.playbackRate = 1.5
    })
    await expect(other).toHaveJSProperty('paused', true)
    await expect(other).toHaveJSProperty('currentTime', 3)
    await expect(other).toHaveJSProperty('playbackRate', 1.5)
    for (const time of [21, 4]) {
      await main.evaluate((v: HTMLVideoElement, t) => {
        v.currentTime = t
      }, time)
      await expect(other).toHaveJSProperty('currentTime', time)
    }
    await other.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 9
    })
    await expect(other).toHaveJSProperty('currentTime', 4)
    await expect(main).toHaveJSProperty('currentTime', 4)
    await page.getByRole('button', { name: '换片' }).click()
    await page.getByRole('button', { name: '粘贴选片' }).click()
    await page.getByLabel('视频链接').fill(ytLink)
    await expect(page.getByText('已在房间')).toBeVisible()
    await expect(page.getByRole('button', { name: '确认换片' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(main).toHaveJSProperty('currentTime', 4)
    await main.evaluate((v: HTMLVideoElement) => v.play())
    await expect(other).toHaveJSProperty('paused', false)
    await other.evaluate((v: HTMLVideoElement) => v.pause())
    await expect(guest.getByText(/临时暂停 ·/)).toBeVisible()
    await main.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 13
    })
    await expect(guest.getByText(/跳转到了 00:13/).last()).toBeVisible()
    await expect
      .poll(() => other.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeCloseTo(13, 0)
    await expect(other).toHaveJSProperty('paused', true)
    await expect
      .poll(() => main.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(15)
    await other.evaluate((v: HTMLVideoElement) => v.play())
    await expect(guest.getByText('正在跟随房主')).toBeVisible()
    await expect
      .poll(() => other.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(15)
    await recommend(guest, shares[2].text)
    await cards(page).getByRole('button', { name: '换片' }).click()
    await cards(page).getByRole('button', { name: '确认换片' }).click()
    await expect(cards(page)).toContainText('已在房间')
    await expect(guest.getByText('正在跟随房主')).toBeVisible()
    await expect(other).toHaveJSProperty('currentTime', 0)
    await main.evaluate((v: HTMLVideoElement) => v.play())
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await page.getByRole('button', { name: '离开房间' }).click()
    await expect(guest.getByText(/房主控制 ·/)).toBeVisible()
    await expect(other).toHaveJSProperty('paused', true)
    await new RoomHelper(guest).injectVideoFile(file)
    await expect(guest.locator('iframe')).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('YouTube 慢加载保留原播放器，短屏仍能重试或单独观看', async ({ page }) => {
  await page.clock.install()
  await page.setViewportSize({ width: 568, height: 320 })
  await new RoomHelper(page).createRoom('房主用户')
  const main = await youtube(page)
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  await page.route('**/youtube-fixture.mp4', async route => {
    await gate
    await serveRange(route)
  })
  await recommend(page, ytLink)
  await cards(page).getByRole('button', { name: '放入房间' }).click()
  await expect(main).toBeAttached()
  try {
    await page.clock.fastForward(21_000)
    const stage = page.locator('.youtube-stage')
    await expect(stage.getByRole('status')).toContainText('仍在连接')
    await page.clock.fastForward(41_000)
    await expect(stage.getByRole('alert')).toBeInViewport({ ratio: 1 })
    await expect(stage.getByRole('button', { name: '重试' })).toBeInViewport({
      ratio: 1,
    })
    await expect(stage.getByRole('link', { name: '单独观看' })).toBeInViewport({
      ratio: 1,
    })
    await expect(main).toBeAttached()
  } finally {
    release()
  }
  await expect(page.getByText(/房主控制 ·/)).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('YouTube 移动端加载失败可重试，切换哔哩哔哩后清除嵌入播放器', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 750 })
  await new RoomHelper(page).createRoom('房主用户')
  const main = await youtube(page)
  await serveVideo(page)
  await selectYouTube(page)
  const iframe = page.locator('.youtube-viewport iframe')
  await expect(iframe).toBeInViewport()
  expect((await iframe.boundingBox())?.height).toBeGreaterThanOrEqual(200)
  for (const [width, height] of [
    [320, 480],
    [320, 568],
    [568, 320],
    [640, 360],
    [844, 390],
    [768, 1024],
    [375, 750],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(iframe).toBeInViewport({ ratio: 1 })
    await expect(page.getByText(/房主控制 ·/)).toBeInViewport({ ratio: 1 })
    const box = await iframe.boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(200)
    expect(box?.height).toBeGreaterThanOrEqual(200)
  }
  await main.evaluate(v => {
    setTimeout(() => v.dispatchEvent(new Event('fixture-error')), 50)
  })
  await expect(page.getByRole('alert')).toContainText('不允许在站外播放')
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText(/房主控制 ·/)).toBeVisible()
  await page.getByRole('button', { name: '换片' }).click()
  await identify(page)
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(iframe).toHaveCount(0)
  await expect(page.locator('video')).toHaveAttribute('src', /bilivideo.com/)
})

test('YouTube 脚本按需加载，网络错误可重试，晚加入成员能从当前进度追赶', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const main = await youtube(page)
  let attempts = 0
  await page.route(
    ytApi,
    route => {
      attempts++
      return route.abort()
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接').fill(ytLink)
  await expect(page.getByText('YouTube · 00:30')).toBeVisible()
  expect(attempts).toBe(0)
  await page.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByRole('alert')).toContainText('无法加载 YouTube')
  expect(attempts).toBe(1)
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText(/房主控制 ·/)).toBeVisible()
  await main.evaluate(async (v: HTMLVideoElement) => {
    v.currentTime = 10
    await v.play()
  })
  await expect(page.getByText('1/1 可播放')).toBeVisible()
  const guest = await peerPage(browser)
  try {
    const other = await youtube(guest)
    await new RoomHelper(guest).joinRoom(url, '成员乙')
    await guest.getByRole('button', { name: '播放并追赶' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect
      .poll(() => other.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(10)
    await main.evaluate((v: HTMLVideoElement) => v.pause())
    await expect(other).toHaveJSProperty('paused', true)
    const times = await Promise.all([
      main.evaluate((v: HTMLVideoElement) => v.currentTime),
      other.evaluate((v: HTMLVideoElement) => v.currentTime),
    ])
    expect(Math.abs(times[0] - times[1])).toBeLessThan(0.5)
  } finally {
    await guest.close()
  }
})

test('在线成员换址恢复后后台只记录该端故障，实际跟随播放才记共同开播', async ({
  page,
  browser,
}) => {
  const { roomId, url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  const admin = await peerPage(browser)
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
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await loginAdmin(admin)
    await admin.getByRole('complementary').getByText(new RegExp(roomId)).click()
    const details = admin.getByRole('article')
    await expect(details).toContainText('成员丁 · 播放失败 · 已恢复')
    await expect(details).toContainText('成员丁 · 播放失败 · 已恢复 · 自动')
    await expect(details).not.toContainText('房主用户 · 播放失败')
    await expect(details).not.toContainText('首次共同开播')
    await page
      .locator('video')
      .evaluate((video: HTMLVideoElement) => video.play())
    await expect(guest.locator('video')).toHaveJSProperty('paused', false)
    await expect(details).toContainText('成员丁 · 首次共同开播', {
      timeout: 12000,
    })
    expect(
      await (await admin.request.get('/api/admin/live')).text(),
    ).not.toMatch(/bilivideo|放映室测试短片|BV1PnnK61E6r/)
  } finally {
    await guest.close()
    await admin.close()
  }
})

test('看板区分加载失败与换片失败，恢复和关闭后保留昵称与来源且不记录影片身份', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  const { url, roomId } = await new RoomHelper(page).createRoom('房主用户')
  const id = new URL(url).searchParams.get('session')!
  const member = await peerPage(browser)
  const admin = await peerPage(browser, {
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
    await expect(page.getByText('1/2 可播放')).toBeVisible()
    await page.locator('video').evaluate((v: HTMLVideoElement) => {
      v.currentTime = 6
      v.playbackRate = 1.5
    })
    await loginAdmin(admin)
    await admin.getByRole('button', { name: '影片来源' }).click()
    await admin.getByRole('option', { name: '本地文件', exact: true }).click()
    const row = admin.getByRole('complementary').getByText(new RegExp(roomId))
    await expect(row).toHaveCount(0)
    await admin.getByRole('button', { name: '影片来源' }).click()
    await admin.getByRole('option', { name: '哔哩哔哩', exact: true }).click()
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
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await page.getByRole('button', { name: '换片' }).click()
    await identify(page, link + '/?p=3')
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(page.getByRole('alert')).toContainText('单段 MP4')
    await refresh()
    await expect(detail).toContainText('最近换片 · 哔哩哔哩 · 取址失败')
    await expect(detail).toContainText('当前影片未更换')
    await expect(detail).toContainText('哔哩哔哩 · P2')
    await expect(detail).toContainText('小川 · 播放失败 · 已恢复')
    await expect(detail).toContainText('2/2 就绪')
    const live = await (await admin.request.get('/api/admin/live')).text()
    expect(live).not.toMatch(
      /第一集|第二集|分离音轨|放映室测试短片|coverUrl|hdslb|bilivideo|BV1PnnK61E6r/,
    )
    await detail.getByText('强制关房', { exact: true }).click()
    await admin.getByRole('button', { name: '关房原因' }).click()
    await admin.getByRole('option', { name: '应成员请求', exact: true }).click()
    await admin.getByRole('button', { name: '确认关闭' }).click()
    await expect(detail).toContainText('选片 1 次 · 哔哩哔哩')
    await expect(detail).toContainText('在线加载失败 1 次')
    await expect(detail).toContainText('手动重试 1 次')
    await expect(detail).toContainText('平均用时')
    await expect(detail).toContainText('取址 2 次')
    await expect(detail).not.toContainText('分享完成 0/0')
    const history = await (
      await admin.request.get('/api/admin/history?sessionId=' + id)
    ).text()
    expect(history).not.toMatch(
      /第二集|分离音轨|放映室测试短片|coverUrl|hdslb|bilivideo|BV1PnnK61E6r|"position"|"part"|"duration"/,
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

const seriesLink = 'https://www.bilibili.com/video/BV1LPdemo002/'
async function finishEpisode(page: Page) {
  const player = page.locator('video')
  await expect(player).toHaveJSProperty('paused', false)
  await player.evaluate((v: HTMLVideoElement) => {
    v.currentTime = v.duration - 0.65
  })
}

test('长分 P 在电脑卡内和手机底部选集，筛选、键盘确认和取消只改预览', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await new RoomHelper(page).createRoom('房主用户')
  await serveVideo(page)
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page
    .getByLabel('视频链接')
    .fill('https://www.bilibili.com/video/BV1LPcourse1/?p=107')
  const pick = page.getByRole('button', { name: '选择分 P' })
  const selected = page.getByRole('option', { selected: true })
  const search = page.getByRole('searchbox', { name: '筛选分 P' })
  const sheet = page.getByRole('dialog', { name: '选择分 P' })
  await expect(pick).toContainText('P107')
  await pick.press('ArrowDown')
  await expect(sheet).toHaveCount(0)
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: '放入房间' })).toBeInViewport({
    ratio: 1,
  })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(pick).toContainText('P108')
  await expect(pick).toBeFocused()
  await pick.click()
  await search.fill('不存在的标题')
  await expect(page.getByText('没有找到匹配的分集')).toBeVisible()
  await page.getByRole('button', { name: '清空筛选' }).click()
  await expect(search).toBeFocused()
  await search.fill('变量')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(sheet).toBeVisible()
  await expect(search).toHaveValue('变量')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(selected).toBeInViewport({ ratio: 1 })
  await search.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(pick).toContainText('P108')
  await pick.click()
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport({ ratio: 1 })
  await search.fill('P107')
  await search.press('Enter')
  await expect(pick).toContainText('如何理解变量和函数')
  await expect(page.locator('video')).toHaveCount(0)
  await page.getByRole('button', { name: '从P107连播' }).click()
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/507\//)
  await finishEpisode(page)
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/508\//)
})

test('合集按选中集的实际 BV 去重，两个 BV 的 P1 都可待播，连播不消耗待播', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await serveVideo(page)
  await new RoomHelper(page).createRoom('房主用户')
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  const open = async (url: string) => {
    await button('粘贴选片').click()
    await page.getByLabel('视频链接', { exact: true }).fill(url)
  }
  const choose = async (name: string) => {
    await button('选择合集分集').click()
    await page.getByRole('option', { name: new RegExp(name) }).click()
  }
  await open(seriesLink)
  await choose('归途')
  await button('加入待播').click()
  await open(seriesLink.replace('002/', '003') + '?p=1&t=9')
  await expect(button('已在待播')).toBeDisabled()
  await expect(page.getByRole('heading', { name: '归途' })).toBeVisible()
  expect(requests).toHaveLength(1)
  await choose('山间的来信')
  await button('加入待播').click()
  await expect(button('待播 2')).toBeVisible()
  await open(seriesLink)
  await expect(button('已在待播')).toBeDisabled()
  expect(requests).toHaveLength(1)
  await button('从第 2 集连播').click()
  await expect(page.locator('video')).toHaveAttribute(
    'src',
    /bilivideo\.com\/202\//,
  )
  await expect(button('待播 2')).toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests[1]).toContain(JSON.stringify(seriesLink))
})

test('合集连播从第一集到末集，平板全屏、倍速和手机暂停意愿跨集保留', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 834, height: 1194 })
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 740 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await page.getByRole('button', { name: '粘贴选片' }).click()
    const input = page.getByLabel('视频链接')
    await input.fill(seriesLink.replace('002', '009'))
    await expect(page.getByRole('heading', { name: '序章' })).toBeVisible()
    await expect(page.getByRole('button', { name: /连播/ })).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: /选择合集分集|选择分 P/ }),
    ).toHaveCount(0)
    await page.getByText('更换链接').click()
    await input.fill(seriesLink)
    const list = page.getByRole('button', { name: '选择合集分集' })
    await expect(list).toContainText('第 2 集')
    await list.click()
    await expect(
      page.getByRole('dialog', { name: '选择合集分集' }),
    ).toBeVisible()
    await expect(page.getByRole('option', { selected: true })).toContainText(
      '山间的来信',
    )
    await expect(page.getByRole('searchbox')).toHaveCount(0)
    await page.getByRole('button', { name: '筛选', exact: true }).click()
    await page.getByRole('searchbox', { name: '筛选分集' }).fill('第 3 集')
    await expect(page.getByRole('option')).toHaveCount(1)
    await page.getByRole('option', { name: /归途/ }).click()
    await expect(page.getByRole('button', { name: '放入房间' })).toBeInViewport(
      { ratio: 1 },
    )
    await expect(page.getByRole('heading', { name: '归途' })).toBeVisible()
    await expect(
      page.getByRole('button', { name: /从第 .* 集连播/ }),
    ).toHaveCount(0)
    await expect(guest.locator('video')).toHaveCount(0)
    await list.click()
    await page.getByRole('option', { name: /山间的来信/ }).click()
    await page.getByRole('button', { name: '从头连播' }).click()
    const h = page.locator('video'),
      g = guest.locator('video')
    await expect(h).toHaveAttribute('src', /\.com\/201\//)
    await expect(g).toHaveJSProperty('paused', false)
    await page.getByRole('button', { name: '播放速度' }).click()
    await page.getByRole('option', { name: '1.25×', exact: true }).click()
    await page.getByRole('button', { name: '全屏', exact: true }).click()
    const speed = page.getByRole('button', { name: '播放速度' })
    await speed.press('ArrowUp')
    await expect(page.getByRole('option', { selected: true })).toHaveText(
      '1.25×',
    )
    await page.keyboard.press('Escape')
    await expect(speed).toBeFocused()
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await guest.locator('.player-picture').tap()
    await expect(guest.getByText(/临时暂停 ·/)).toBeVisible()
    await g.evaluate((v: HTMLVideoElement) => {
      v.muted = true
    })
    await finishEpisode(page)
    await expect(g).toHaveAttribute('src', /\.com\/202\//)
    await expect(h).toHaveJSProperty('paused', false)
    await expect(h).toHaveJSProperty('playbackRate', 1.25)
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true)
    await expect(g).toHaveJSProperty('paused', true)
    await expect(g).toHaveJSProperty('muted', true)
    await expect(guest.getByText(/临时暂停 ·/)).toBeVisible()
    await guest.locator('.player-picture').tap()
    await expect(g).toHaveJSProperty('paused', false)
    // Inspecting the current speed at the boundary must not suspend the run.
    await speed.press('ArrowDown')
    await expect(page.getByRole('listbox', { name: '播放速度' })).toBeVisible()
    await finishEpisode(page)
    await expect(g).toHaveAttribute('src', /\.com\/203\//)
    await expect(g).toHaveJSProperty('paused', false)
    await expect(h).toHaveJSProperty('playbackRate', 1.25)
    await finishEpisode(page)
    await expect(page.getByText('最后一集已播完')).toBeVisible()
    await expect(h).toHaveJSProperty('ended', true)
    await expect(page.getByRole('button', { name: '停止连播' })).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('手机分 P 连播从选中项开始，下一集失败保留原片，可停止', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await new RoomHelper(page).createRoom('房主用户')
  await serveVideo(page)
  await identify(page, link + '/?p=2')
  await page.getByRole('button', { name: '从P2连播' }).click()
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/102\//)
  await finishEpisode(page)
  await expect(page.getByText(/下一集加载失败/)).toBeVisible()
  await page.getByRole('button', { name: '停止连播' }).click()
  await expect(page.getByText(/下一集加载失败/)).toHaveCount(0)
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/102\//)
})

test('手机从头连播遇到播放限制，房主授权后才开播，成员可单独追赶', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const guest = await peerPage(browser, {
    viewport: { width: 834, height: 1194 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    for (const device of [page, guest]) {
      await device.evaluate(() => {
        const proto = HTMLMediaElement.prototype
        const play = proto.play
        let allowed = false
        document.addEventListener(
          'click',
          event => {
            if (
              /点一下继续播放|点击播放并追赶/.test(
                (event.target as Element).textContent ?? '',
              )
            )
              allowed = true
          },
          true,
        )
        proto.play = function () {
          return allowed
            ? play.call(this)
            : Promise.reject(new DOMException('Policy', 'NotAllowedError'))
        }
      })
    }
    await identify(page, link + '/?p=2')
    await expect(page.getByRole('button', { name: '放入房间' })).toBeInViewport(
      { ratio: 0.98 },
    )
    await page.getByRole('button', { name: '从头连播' }).click()
    const h = page.locator('video')
    const g = guest.locator('video')
    await expect(h).toHaveAttribute('src', /\.com\/101\//)
    const resume = page.getByRole('button', { name: '点一下继续播放' })
    await expect(resume).toBeInViewport()
    await expect(h).toHaveJSProperty('paused', true)
    await expect(g).toHaveJSProperty('paused', true)
    await resume.click()
    await expect(h).toHaveJSProperty('paused', false)
    await guest.getByRole('button', { name: '点击播放并追赶' }).tap()
    await expect(g).toHaveJSProperty('paused', false)
    await finishEpisode(page)
    await expect(g).toHaveAttribute('src', /\.com\/102\//)
    await expect(g).toHaveJSProperty('paused', false)
    await page.getByRole('button', { name: '停止连播' }).click()
    await expect(page.getByRole('button', { name: '停止连播' })).toHaveCount(0)
    await finishEpisode(page)
    await expect(h).toHaveJSProperty('ended', true)
    await expect(h).toHaveAttribute('src', /\.com\/102\//)
  } finally {
    await guest.close()
  }
})

test('连播首帧连续两次 403 时合并双端换址，下一集自动恢复，持续失败时停止请求', async ({
  page,
  browser,
}) => {
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 740 },
    isMobile: true,
    hasTouch: true,
  })
  const second = new Set<string>()
  const third = new Set<string>()
  try {
    for (const p of [page, guest]) {
      await p.route(cdn, async route => {
        const url = route.request().url()
        if (url.includes('/201/')) return serveRange(route)
        const requests = url.includes('/202/') ? second : third
        requests.add(url)
        if (requests === second && requests.size > 2) return serveRange(route)
        return route.fulfill({ status: 403, body: 'denied' })
      })
    }
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await page.getByRole('button', { name: '粘贴选片' }).click()
    await page.getByLabel('视频链接').fill(seriesLink)
    await page.getByRole('button', { name: '从头连播' }).click()
    await expect(guest.locator('video')).toHaveJSProperty('paused', false)
    await finishEpisode(page)
    const retry = (p: Page) =>
      p.getByRole('button', { name: '重试', exact: true })
    for (const p of [page, guest]) {
      await expect(p.locator('video')).toHaveAttribute('src', /\.com\/202\//)
      await expect(p.locator('video')).toHaveJSProperty('paused', false, {
        timeout: 8000,
      })
      await expect(retry(p)).toHaveCount(0)
    }
    expect(second.size).toBe(3)
    await finishEpisode(page)
    for (const p of [page, guest])
      await expect(retry(p)).toBeInViewport({ timeout: 8000 })
    expect(third.size).toBe(3)
    await expect(page.locator('video')).toHaveJSProperty('paused', true)
  } finally {
    await guest.close()
  }
})

const shares = [
  {
    text: '【【狼人杀】觉醒守卫大战狼巫加四狼，力挽狂澜-哔哩哔哩】 https://bili2233.cn/sample1?share=test',
    title: '觉醒守卫',
    duration: '19:43',
  },
  {
    text: '【【你听狼人杀】裸点四狼还要操心女巫，这个家没预言家真得散！-哔哩哔哩】 https://bili2233.cn/sample2',
    title: '裸点四狼',
    duration: '14:04',
  },
  {
    text: 'https://youtu.be/m1TNr-eqEyY?si=discard',
    title: '同步测试 m1TNr-eqEyY',
    duration: '00:30',
  },
] as const
const cards = (page: Page) => page.getByRole('article', { name: '影片推荐' })
async function recommend(page: Page, text: string) {
  const input = page.getByRole('textbox', { name: '聊天消息' })
  await input.fill(text)
  await page.getByRole('button', { name: '发送推荐' }).click()
  await expect(input).toHaveValue('')
}

test('三条分享在两端原位展示，同一影片长短链只排一次，私下选片不发消息', async ({
  page,
  browser,
}) => {
  const requests = trackIdentifications(page)
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    await new RoomHelper(guest).joinRoom(url, '小林', true)
    let count = 0
    for (const { text, title, duration } of shares) {
      for (const sender of [guest, page]) {
        await recommend(sender, text)
        count++
        for (const reader of [guest, page]) {
          await expect(cards(reader)).toHaveCount(count)
          await expect(cards(reader).last()).toContainText(title)
          await expect(cards(reader).last()).toContainText(duration)
        }
      }
    }
    await expect(
      cards(guest).getByRole('button', { name: /放入房间|待播|选集/ }),
    ).toHaveCount(0)
    await expect(page.locator('video,iframe')).toHaveCount(0)
    for (const reader of [page, guest]) {
      await expect(cards(reader).last().locator('img')).toHaveAttribute(
        'src',
        'https://i.ytimg.com/vi/m1TNr-eqEyY/mqdefault.jpg',
      )
    }
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('还在考虑')
    for (const { text, title } of shares) {
      const pair = cards(page).filter({ hasText: title })
      await pair.last().getByRole('button', { name: '加入待播' }).click()
      await expect(pair.getByRole('button', { name: '已在待播' })).toHaveCount(
        2,
      )
      if (title === shares[0].title) expect(requests).toHaveLength(0)
      await page.getByRole('button', { name: '粘贴选片' }).click()
      const picker = page.getByRole('region', { name: '选片' })
      await picker.getByLabel('视频链接').fill(text)
      await expect(picker).toContainText(title)
      await expect(
        picker.getByRole('button', { name: '已在待播' }),
      ).toBeDisabled()
      await page.keyboard.press('Escape')
    }
    await expect(page.getByRole('button', { name: '待播 3' })).toBeVisible()
    await expect(draft).toHaveValue('还在考虑')
    await expect(cards(guest)).toHaveCount(count)
    await expect(guest.getByText('仅房主可见')).toHaveCount(0)
    await expect(guest.locator('video,iframe')).toHaveCount(0)
    await recommend(guest, 'https://www.bilibili.com/video/BV1wLyTzHEHN/')
    await expect(
      cards(page).last().getByRole('button', { name: '已在待播' }),
    ).toBeDisabled()
    await guest.reload()
    await expect(cards(guest)).toHaveCount(count + 1)
    await expect(cards(guest).last()).toContainText(shares[0].title)
  } finally {
    await guest.close()
  }
})

test('聊天选集直接展开目录，切换尺寸和确认换片都不挤播放器', async ({
  page,
}) => {
  await serveVideo(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await new RoomHelper(page).createRoom('房主用户')
  await recommend(page, '【山间的来信】 ' + seriesLink)
  const card = cards(page)
  const button = (name: string) =>
    card.getByRole('button', { name, exact: true })
  await expect(card.getByText('山间的来信', { exact: true })).toBeVisible()
  await expect(card).not.toContainText('【山间的来信】')
  const stage = page.locator('.stage-frame')
  const lobby = await stage.boundingBox()
  await button('选集').click()
  await expect(card.getByRole('option', { selected: true })).toContainText(
    '山间的来信',
  )
  await expect(card.getByRole('listbox')).toBeInViewport({ ratio: 1 })
  expect(await stage.boundingBox()).toEqual(lobby)
  await card.getByRole('option', { name: /序章/ }).click()
  await button('放入房间').click()
  const video = page.locator('video')
  await expect(video).toHaveAttribute('src', /\.com\/201\//)
  const draft = page.getByLabel('聊天消息')
  await draft.fill('这集看过了')
  const size = await video.boundingBox()
  await button('选集').click()
  await expect(card.getByRole('listbox')).toBeVisible()
  expect(await video.boundingBox()).toEqual(size)
  await button('筛选').click()
  await card.getByRole('searchbox').fill('山间')
  for (const [width, height] of [
    [768, 1024],
    [390, 844],
    [320, 568],
    [844, 390],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(card.getByRole('dialog')).toBeVisible()
    await expect(card.getByRole('searchbox')).toHaveValue('山间')
    await expect(card.getByRole('option')).toBeInViewport({ ratio: 1 })
    await expect(stage.getByRole('region', { name: '选片' })).toHaveCount(0)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await card.getByRole('option').click()
  await expect(button('换片')).toBeInViewport({ ratio: 1 })
  await expect(draft).toHaveValue('这集看过了')
  await button('换片').click()
  await expect(button('取消')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button('换片')).toBeFocused()
  await expect(video).toHaveAttribute('src', /\.com\/201\//)
  await button('从第 2 集连播').click()
  await button('确认连播').click()
  await expect(video).toHaveAttribute('src', /\.com\/202\//)
  await expect(video).toHaveJSProperty('paused', false)
  await expect(card).toContainText('已在房间')
  await expect(draft).toHaveValue('这集看过了')
})

test('YouTube 聊天分享只取单片，待播与双端跟随不受另一张卡选集影响', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    const main = await youtube(page)
    const other = await youtube(guest)
    await new RoomHelper(guest).joinRoom(url, '成员')
    await recommend(guest, '一起看 ' + ytLink + '&list=example')
    const card = cards(page).first()
    await expect(card).toContainText('一起看')
    await expect(card).toContainText('同步测试 M7lc1UVf-VE')
    await expect(card.getByRole('button', { name: /选集|连播/ })).toHaveCount(0)
    await card.getByRole('button', { name: '加入待播' }).click()
    await expect(page.getByRole('button', { name: '待播 1' })).toBeVisible()
    await expect(page.locator('iframe')).toHaveCount(0)
    await card.getByRole('button', { name: '放入房间' }).click()
    await expect(card).toContainText('已在房间')
    await expect(page.getByRole('button', { name: '待播 1' })).toHaveCount(0)
    await expect(
      guest.getByRole('button', { name: '开启跟随' }),
    ).toBeInViewport()
    await main.evaluate((v: HTMLVideoElement) => v.play())
    await guest.getByRole('button', { name: '播放并追赶' }).click()
    await expect(other).toHaveJSProperty('paused', false)
    await recommend(page, seriesLink)
    const iframe = page.locator('.youtube-viewport iframe')
    const before = await iframe.boundingBox()
    await cards(page).last().getByRole('button', { name: '选集' }).click()
    const list = cards(page).last().getByRole('listbox')
    await expect(list).toBeInViewport({ ratio: 1 })
    const position = await list.boundingBox()
    const chat = guest.getByLabel('聊天消息')
    await chat.fill('我想看第一集')
    await chat.press('Enter')
    await expect(page.getByRole('log')).toContainText('我想看第一集')
    expect(await list.boundingBox()).toEqual(position)
    expect(await iframe.boundingBox()).toEqual(before)
    await expect(main).toHaveJSProperty('paused', false)
    await expect(other).toHaveJSProperty('paused', false)
  } finally {
    await guest.close()
  }
})

test('推荐失败留在原卡，放入成功才移出待播，换片失败保留进度和待播', async ({
  page,
}) => {
  await serveVideo(page)
  await new RoomHelper(page).createRoom('房主用户')
  await recommend(page, '想看 https://b23.tv/invalid')
  const failed = cards(page).first()
  await expect(failed).toContainText('想看')
  await failed.getByRole('button', { name: '重试' }).click()
  await expect(failed).toContainText('改发完整链接')
  await expect(cards(page)).toHaveCount(1)
  await recommend(page, 'https://b23.tv/sample1')
  const first = cards(page).last()
  await first.getByRole('button', { name: '加入待播' }).click()
  await first.getByRole('button', { name: '放入房间' }).click()
  await expect(first).toContainText('已在房间')
  await expect(page.getByRole('button', { name: '待播 1' })).toHaveCount(0)
  const video = page.locator('video')
  await expect(video).toHaveAttribute('src', /\.com\/101\//)
  await video.evaluate((el: HTMLVideoElement) => {
    el.currentTime = 5
  })
  await recommend(page, link + '/?p=3')
  const next = cards(page).last()
  await next.getByRole('button', { name: '加入待播' }).click()
  await next.getByRole('button', { name: '换片' }).click()
  await next.getByRole('button', { name: '确认换片' }).click()
  await expect(next.getByRole('alert')).toContainText('单段 MP4')
  await expect(video).toHaveJSProperty('currentTime', 5)
  await next.getByRole('button', { name: '取消' }).click()
  await expect(next.getByRole('button', { name: '已在待播' })).toBeDisabled()
})

test('私有候选不受推荐影响，换片仅在原卡确认成功后生效', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    await new RoomHelper(guest).joinRoom(url, '成员')
    await page.getByRole('button', { name: '粘贴选片' }).click()
    const picker = page.getByRole('region', { name: '选片' })
    await picker.getByLabel('视频链接').fill('https://b23.tv/sample1')
    await expect(picker).toContainText(shares[0].title)
    await recommend(guest, link + '/?p=2')
    await expect(cards(page)).toContainText('第二集')
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(guest.locator('video')).toHaveAttribute('src', /\.com\/101\//)
    const change = cards(page).getByRole('button', {
      name: '换片',
      exact: true,
    })
    await change.click()
    await expect(
      cards(page).getByRole('button', { name: '取消' }),
    ).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(change).toBeFocused()
    await expect(guest.locator('video')).toHaveAttribute('src', /\.com\/101\//)
    await change.click()
    await cards(page).getByRole('button', { name: '确认换片' }).click()
    await expect(guest.locator('video')).toHaveAttribute('src', /\.com\/102\//)
    await expect(guest.locator('video')).toHaveJSProperty('paused', true)
    await expect(cards(page)).toContainText('已在房间')
    await expect(
      cards(guest).getByRole('button', { name: '换片' }),
    ).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('仅发文字不查封面，可见推荐自动加载，坏图不影响推荐', async ({ page }) => {
  const images: string[] = []
  await page.route('https://i0.hdslb.com/**', route => {
    expect(route.request().headers().referer).toBeUndefined()
    images.push(route.request().url())
    return route.fulfill({ status: 404 })
  })
  await new RoomHelper(page).createRoom('房主用户')
  const input = page.getByRole('textbox', { name: '聊天消息' })
  await input.fill(shares[0].text)
  await page.getByRole('button', { name: '仅发文字' }).click()
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(page.getByRole('log')).toContainText(shares[0].text)
  await expect(cards(page)).toHaveCount(0)
  expect(images).toHaveLength(0)
  await recommend(page, shares[0].text)
  await expect(cards(page)).toContainText('19:43')
  await expect.poll(() => images.length).toBe(1)
  await expect(cards(page).locator('img')).toHaveCount(0)
  await expect(cards(page)).toContainText('19:43')
  await recommend(page, shares[1].text)
  await expect.poll(() => images.length).toBe(2)
  await cards(page)
    .last()
    .getByRole('button', { name: '关闭聊天外部封面' })
    .click()
  await expect(
    cards(page).getByRole('button', { name: '显示封面' }),
  ).toHaveCount(2)
  await expect(cards(page)).toHaveCount(2)
})

test('隐藏聊天不加载封面，本机关闭后刷新保留，可重新开启', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    await new RoomHelper(guest).joinRoom(url, '成员')
    const images: string[] = []
    page.on('request', request => {
      if (request.url().startsWith('https://i.ytimg.com/'))
        images.push(request.url())
    })
    await page.getByRole('button', { name: /^成员 ·/ }).click()
    await recommend(guest, shares[2].text)
    await expect(page.locator('.recommendation')).toContainText(shares[2].title)
    await expect(cards(guest).locator('img')).toBeVisible()
    expect(images).toHaveLength(0)
    await page.getByRole('button', { name: /^聊天/ }).click()
    const cover = cards(page).locator('img')
    await expect(cover).toBeVisible()
    expect(images).toHaveLength(1)
    await cards(page).getByRole('button', { name: '关闭聊天外部封面' }).click()
    await page.reload()
    const show = cards(page).getByRole('button', { name: '显示封面' })
    await expect(show).toBeVisible()
    await expect(cover).toHaveCount(0)
    expect(images).toHaveLength(1)
    await show.click()
    await expect(cover).toBeVisible()
    await page.reload()
    await expect(cover).toBeVisible()
  } finally {
    await guest.close()
  }
})

test('推荐与私下选片切换横竖屏，保留草稿和候选，触控入口不溢出', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  await recommend(page, shares[1].text)
  const card = cards(page)
  await expect(card).toContainText(shares[1].title)
  const draft = page.getByRole('textbox', { name: '聊天消息' })
  await draft.fill('我在想下一部')
  await page.getByRole('button', { name: '粘贴选片' }).click()
  const picker = page.getByRole('region', { name: '选片' })
  await picker.getByLabel('视频链接').fill(shares[0].text)
  await expect(picker).toContainText('19:43')
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [568, 320],
    [640, 360],
    [844, 390],
    [680, 780],
    [720, 540],
    [768, 1024],
    [820, 1180],
    [1024, 1366],
    [1180, 820],
    [1280, 720],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(picker).toContainText(shares[0].title)
    await expect(draft).toHaveValue('我在想下一部')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const issues = await page
      .locator('.source-picker,.recommendation,.chat-composer')
      .evaluateAll(els =>
        els.flatMap(el => {
          const buttons = Array.from(el.querySelectorAll('button')).filter(
            b => b.offsetWidth < 44 || b.offsetHeight < 44,
          )
          return [
            ...buttons.map(b => b.textContent || b.getAttribute('aria-label')),
            ...(el.scrollWidth > el.clientWidth + 1 ||
            el.getBoundingClientRect().right > innerWidth + 1
              ? [el.className]
              : []),
          ]
        }),
      )
    expect.soft(issues, width + ' × ' + height).toEqual([])
    await expect(draft).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: '发送消息' })).toBeInViewport(
      { ratio: 1 },
    )
    await expect(
      picker.getByRole('button', { name: '放入房间' }),
    ).toBeInViewport()
  }
  await picker.getByRole('button', { name: '加入待播' }).click()
  await expect(card).toHaveCount(1)
  await expect(page.getByRole('button', { name: '待播 1' })).toBeVisible()
  expect(requests).toHaveLength(1)
})

test('哔哩哔哩成员刷新后本机仍静音暂停，恢复跟随前不尝试播放', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    for (const p of [page, guest]) await serveVideo(p)
    await new RoomHelper(guest).joinRoom(url, '阿林', true)
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await guest.getByRole('button', { name: '静音', exact: true }).tap()
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await guest.getByRole('button', { name: '暂停', exact: true }).tap()
    const hold = guest.getByText(/临时暂停 ·/)
    await expect(hold).toBeVisible()
    await guest.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        this.dataset.started = 'yes'
        return play.call(this)
      }
    })
    await guest.reload()
    const video = guest.locator('video')
    await expect(video).toBeVisible()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(hold).toBeVisible()
    await expect(video).not.toHaveAttribute('data-started', 'yes')
    await expect(video).toHaveJSProperty('muted', true)
    await guest.getByRole('button', { name: '播放', exact: true }).tap()
    await expect(video).toHaveJSProperty('paused', false)
    await expect(video).toHaveJSProperty('muted', true)
  } finally {
    await guest.close()
  }
})

async function startFromHome(page: Page, text: string, title?: RegExp) {
  const sent: string[] = []
  const previews: string[] = []
  const record = (data: string | Buffer | null) => {
    if (typeof data === 'string' && data.includes('"preview_video"'))
      previews.push(data)
    if (
      typeof data === 'string' &&
      /"(create_room|identify_video|select_video)"/.test(data)
    )
      sent.push(data)
  }
  page.on('websocket', socket =>
    socket.on('framesent', ({ payload }) => record(payload)),
  )
  page.on('request', req => {
    if (req.url().includes('/socket.io/')) record(req.postData())
  })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  await page.getByPlaceholder('例如: Jack').fill('小林')
  await page.getByRole('heading', { name: /和朋友一起看/ }).click()
  await page.evaluate(value => navigator.clipboard.writeText(value), text)
  await page.keyboard.press('ControlOrMeta+v')
  const create = page.getByRole('button', { name: '创建并放入影片' })
  await expect(create).toBeEnabled()
  const preview = page.getByRole('group', { name: '影片预览' })
  if (title) {
    await expect(preview).toContainText(title)
    if (text.includes('?p=2'))
      await expect(preview).toContainText('P2 · 第二集')
    const cover = preview.locator('img')
    await expect(cover).toHaveAttribute('referrerpolicy', 'no-referrer')
    await expect
      .poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0)
  } else {
    await expect.poll(() => previews.length).toBe(1)
    await expect(preview).toContainText('youtu.be/OverQuota01')
  }
  expect(previews).toHaveLength(1)
  expect(previews[0]).not.toMatch(/分享视频|discard|share_source|[?&]t=/)
  await expect(page.locator('video,iframe')).toHaveCount(0)
  expect(sent).toHaveLength(0)
  await create.click()
  await expect(page).toHaveURL(/\/room\//)
  return (event: string) => sent.join('').split('"' + event + '"').length - 1
}

for (const [label, url, title] of [
  ['指定分 P', link + '/?p=2', /放映室测试短片/],
  [
    '短链分享',
    '【分享视频】 https://bili2233.cn/sample2?share_source=discard',
    /你听狼人杀/,
  ],
  ['b23', 'https://b23.tv/sample1', /觉醒守卫/],
  ['YouTube', ytLink, /同步测试/],
] as const) {
  test('首页快捷建房只发布一次，停在开头 · ' + label, async ({ page }) => {
    await serveVideo(page)
    const yt = label === 'YouTube'
    if (yt) await youtube(page)
    const count = await startFromHome(page, url, title)
    if (yt) await expect(page.getByText(/房主控制 ·/)).toBeVisible()
    else {
      const video = page.locator('video')
      await expect(video).toHaveAttribute(
        'src',
        label === '指定分 P' ? /bilivideo\.com\/102\// : /bilivideo\.com/,
      )
      await expect(video).toHaveJSProperty('paused', true)
      await expect(video).toHaveJSProperty('currentTime', 0)
    }
    for (const event of ['create_room', 'identify_video', 'select_video'])
      expect(count(event)).toBe(1)
    await expect(page.getByRole('log')).not.toContainText('https://')
  })
}
test('首页快捷建房识别失败时在原房重试，候选不发给成员', async ({
  page,
  browser,
}) => {
  const count = await startFromHome(page, 'https://youtu.be/OverQuota01')
  const error = page
    .getByRole('alert')
    .filter({ hasText: '暂不支持 YouTube 播放' })
  await expect(error).toBeVisible()
  const url = page.url()
  const friend = await peerPage(browser)
  try {
    await new RoomHelper(friend).joinRoom(url, '小安', true)
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect.poll(() => count('identify_video')).toBe(2)
    await expect(error).toBeVisible()
    await expect(friend.locator('body')).not.toContainText('OverQuota01')
    await page.getByRole('button', { name: '重新选片' }).click()
    await expect(page.getByRole('region', { name: '选片' })).toBeVisible()
    await expect(page).toHaveURL(url)
    expect(count('create_room')).toBe(1)
    expect(count('select_video')).toBe(0)
  } finally {
    await friend.close()
  }
})

for (const valid of [true, false])
  test(
    '首页快捷建房拖入影片 · ' + (valid ? '解码后才发布' : '失败可在原房重试'),
    async ({ page }) => {
      const publications = trackPublications(page)
      await page.goto('/')
      await page.getByPlaceholder('例如: Jack').fill('小林')
      await page.getByLabel('拖入本地影片').evaluate(
        (el, data) => {
          const transfer = new DataTransfer()
          transfer.items.add(
            new File(
              [Uint8Array.from(atob(data), c => c.charCodeAt(0))],
              '本地片.mp4',
              { type: 'video/mp4' },
            ),
          )
          el.dispatchEvent(
            new DragEvent('drop', {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
            }),
          )
        },
        (valid ? bytes : Buffer.from('broken')).toString('base64'),
      )
      expect(publications).toHaveLength(0)
      await page.getByRole('button', { name: '创建并打开影片' }).click()
      await expect(page).toHaveURL(/\/room\//)
      const video = page.locator('video')
      if (valid) {
        await expect(page.getByText('1/1 可播放')).toBeVisible()
        await expect(video).toHaveJSProperty('paused', true)
        expect(publications).toHaveLength(1)
      } else {
        const retry = page.getByRole('button', { name: '重试', exact: true })
        await expect(retry).toBeVisible()
        const url = await video.getAttribute('src')
        await retry.click()
        await expect(video).not.toHaveAttribute('src', url!)
        await expect(retry).toBeVisible()
        await expect(
          page.getByRole('button', { name: '重新选择', exact: true }),
        ).toBeVisible()
        expect(publications).toHaveLength(0)
      }
    },
  )
function trackPublications(page: Page) {
  const sent: string[] = []
  page.on('websocket', socket =>
    socket.on('framesent', ({ payload }) => {
      if (typeof payload === 'string' && payload.includes('"publish_file"'))
        sent.push(payload)
    }),
  )
  return sent
}
