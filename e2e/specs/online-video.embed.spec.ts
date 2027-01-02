import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import {
  bytes,
  cards,
  cdn,
  emulateRotation,
  file,
  identify,
  link,
  offline,
  peerPage,
  recommend,
  serveRange,
  serveVideo,
  shares,
  youtube,
  ytApi,
  ytLink,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

const portrait = readFileSync('e2e/test-assets/portrait.mp4')

async function selectYouTube(page: Page) {
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await page.getByLabel('视频链接').fill(ytLink)
  await expect(page.getByText('YouTube · 00:30')).toBeVisible()
  await expect(page.locator('.source-cover img')).toHaveAttribute(
    'src',
    'https://i.ytimg.com/vi/M7lc1UVf-VE/mqdefault.jpg',
  )
  await expect(page.getByText(/使用 YouTube 官方播放器/)).toBeVisible()
  await page.getByRole('button', { name: '选这部' }).click()
  await expect(page.getByText(/房主控制 ·/)).toBeVisible()
}

test.describe('YouTube 横片全屏', () => {
  test.use({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })

  test('手机房主点全屏才请求横屏，旋转与退出不重建播放器', async ({ page }) => {
    await new RoomHelper(page).createRoom('房主用户')
    const { device, rotate, locks } = await emulateRotation(page)
    const video = await youtube(page)
    await page.getByRole('button', { name: '粘贴视频链接' }).tap()
    await page
      .getByLabel('视频链接')
      .fill('https://youtu.be/z9_DjCApEMQ?si=505MIfjSix5Z309M')
    await page.getByRole('button', { name: '选这部' }).tap()
    const iframe = page.locator('.youtube-viewport iframe')
    const original = await iframe.elementHandle()
    const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
    await video.evaluate((v: HTMLVideoElement) => v.play())
    await expect.poll(time).toBeGreaterThan(0)
    expect(locks).toEqual([])
    const enter = page.getByRole('button', { name: '全屏', exact: true })
    await expect(enter).toBeInViewport({ ratio: 1 })
    const box = (await iframe.boundingBox())!
    expect((await enter.boundingBox())!.y).toBeGreaterThanOrEqual(
      box.y + box.height,
    )
    await enter.tap()
    await expect(page.locator('.youtube-stage:fullscreen')).toBeVisible()
    await expect.poll(() => locks).toEqual(['landscapePrimary'])
    await rotate(true)
    const exit = page.getByRole('button', { name: '退出全屏' })
    await expect(exit).toBeInViewport({ ratio: 1 })
    await expect(iframe).toHaveCSS('height', '390px')
    const full = (await iframe.boundingBox())!
    expect((await exit.boundingBox())!.x).toBeGreaterThanOrEqual(
      full.x + full.width,
    )
    const rotated = await time()
    await expect.poll(time).toBeGreaterThan(rotated)
    await exit.tap()
    await expect.poll(() => locks).toEqual(['landscapePrimary', 'unlocked'])
    await rotate(false)
    await expect(enter).toBeInViewport()
    expect(await original.evaluate(el => el.isConnected)).toBe(true)
    const restored = await time()
    expect(restored).toBeGreaterThanOrEqual(rotated)
    await expect.poll(time).toBeGreaterThan(restored)
    await device.detach()
  })

  test('成员的系统全屏被拒后可在网页内开启跟随，房主仍用官方全屏', async ({
    page,
    browser,
  }) => {
    const host = await peerPage(browser, {
      isMobile: false,
      hasTouch: false,
      viewport: { width: 1280, height: 720 },
    })
    try {
      const { url } = await new RoomHelper(host).createRoom('房主用户')
      const main = await youtube(host)
      const other = await youtube(page)
      await new RoomHelper(page).joinRoom(url, '成员')
      await selectYouTube(host)
      await expect(host.locator('.youtube-fullscreen')).toHaveCount(0)
      await page.evaluate(() => {
        Element.prototype.requestFullscreen = async () => {
          throw new Error('denied')
        }
      })
      const enter = page.getByRole('button', { name: '全屏', exact: true })
      const follow = page.getByRole('button', { name: '开启跟随' })
      for (const [width, height] of [
        [320, 480],
        [568, 320],
        [768, 1024],
      ] as const) {
        await page.setViewportSize({ width, height })
        for (const target of [
          enter,
          follow,
          page.locator('.youtube-viewport iframe'),
        ])
          await expect(target).toBeInViewport({ ratio: 1 })
      }
      await enter.tap()
      await expect(
        page.locator('.youtube-stage[data-page-fullscreen="true"]'),
      ).toBeVisible()
      await follow.tap()
      await main.evaluate((v: HTMLVideoElement) => v.play())
      await expect(other).toHaveJSProperty('paused', false)
      await page.getByRole('button', { name: '退出全屏' }).tap()
      await expect(enter).toBeInViewport()
      await expect(other).toHaveJSProperty('paused', false)
      await expect(main).toHaveJSProperty('paused', false)
    } finally {
      await host.close()
    }
  })
})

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
    await cards(page).getByRole('button', { name: '选这部' }).click()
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
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await page.getByLabel('视频链接').fill('https://youtu.be/J0SsvMpSXv4')
  await page.getByRole('button', { name: '选这部' }).click()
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
    await page.getByRole('button', { name: '选这部' }).click()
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

test('@webkit-core YouTube 同屏播放、前后跳转、成员追赶、暂停换片和移交', async ({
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
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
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
  await cards(page).getByRole('button', { name: '选这部' }).click()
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
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await page.getByLabel('视频链接').fill(ytLink)
  await expect(page.getByText('YouTube · 00:30')).toBeVisible()
  expect(attempts).toBe(0)
  await page.getByRole('button', { name: '选这部' }).click()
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
