import { readFileSync } from 'node:fs'
import { test, expect, type Page, type Route } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

const file = 'e2e/test-assets/small-video.mp4'
const cdn = 'https://test.bilivideo.com/**'
const link = 'https://www.bilibili.com/video/BV1PnnK61E6r'

test.beforeEach(async ({ page }) => {
  await page.route('https://{i0.hdslb.com,i.ytimg.com}/**', route =>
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

test('在线选片、分 P、同步、换片取消、字幕、移交与切回本地', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const { url } = await host.createRoom('房主用户')
  const guest = await browser.newPage()
  try {
    let requests = 0
    await guest.route(cdn, route => {
      requests++
      return serveRange(route)
    })
    await serveVideo(page)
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
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    expect(requests).toBe(1)
    const main = page.locator('video')
    const other = guest.locator('video')
    await expect(other).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(main).toHaveJSProperty('paused', true)
    await expect(
      page.getByRole('button', { name: '分享影片给成员' }),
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
  const guest = await browser.newPage({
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
    const guest = await browser.newPage({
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
  await expect(
    page.getByRole('button', { name: '粘贴视频链接' }),
  ).toBeInViewport()
  await host.injectVideoFile(file)
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  await expect(page.locator('video track')).toHaveCount(1)
  await page.getByRole('button', { name: '换片' }).click()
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

test('双端首播失败只换一次地址，确认换分 P 后清除临时暂停', async ({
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
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    expect(requests[0].size).toBe(2)
    expect(requests[1]).toEqual(requests[0])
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
async function youtube(page: Page) {
  await page.route(ytApi, route =>
    route.fulfill({
      path: 'e2e/fixtures/youtube-player.js',
      contentType: 'application/javascript',
    }),
  )
  await page.route('**/youtube-fixture.mp4', route => serveRange(route))
  return page.frameLocator('.youtube-viewport iframe').locator('video')
}

async function selectYouTube(page: Page, replace = false) {
  if (replace) await page.getByRole('button', { name: '换片' }).click()
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await page.getByLabel('视频链接').fill(ytLink)
  await expect(page.getByText('YouTube · 00:30')).toBeVisible()
  await expect(page.locator('.source-cover img')).toHaveAttribute(
    'src',
    'https://i.ytimg.com/vi/M7lc1UVf-VE/mqdefault.jpg',
  )
  await expect(page.getByText(/使用 YouTube 官方播放器/)).toBeVisible()
  await page
    .getByRole('button', { name: replace ? '确认换片' : '放入房间' })
    .click()
  await expect(page.getByText(/房主控制 ·/)).toBeVisible()
}

test('YouTube 密钥无效或额度耗尽时只提示房主，哔哩哔哩继续同步并可再次选片', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await browser.newPage()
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
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
    const error = page.getByRole('alert')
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
  const guest = await browser.newPage()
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
    await selectYouTube(page, true)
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
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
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
  const guest = await browser.newPage()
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
    const times = await Promise.all(
      [main, other].map(video =>
        video.evaluate((v: HTMLVideoElement) => v.currentTime),
      ),
    )
    expect(Math.abs(times[0] - times[1])).toBeLessThan(0.5)
  } finally {
    await guest.close()
  }
})
