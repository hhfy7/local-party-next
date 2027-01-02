import {
  expectBelowOrRight,
  expectMinPx,
  pixelTolerance,
} from '../fixtures/layout'
import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import {
  identify,
  link,
  offline,
  peerPage,
  seriesLink,
  serveVideo,
} from '../fixtures/online'
import { doubleTapPicture, RoomHelper } from '../fixtures/room-helper'
import { testVideo } from '../fixtures/sized-video'

test('触屏片名和分 P 不横滚，轻触详情、旋屏、关闭后保留原片和焦点', async ({
  browser,
}) => {
  const phone = await peerPage(browser, {
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    await serveVideo(phone)
    await new RoomHelper(phone).createRoom('小林')
    await identify(phone, link + '/?p=2')
    await phone.getByRole('button', { name: '选这部' }).tap()
    const tools = phone.getByRole('region', { name: '视频操作' })
    const title = tools.getByRole('heading', { name: '放映室测试短片' })
    const part = tools.getByText('哔哩哔哩 · P2', { exact: true })
    const video = phone.locator('video')
    await expect(video).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(tools).not.toContainText('可邀请朋友加入')
    for (const line of [title, part]) {
      await expect(line).toHaveCSS('overflow-x', 'hidden')
      await expect(line).not.toHaveAttribute('tabindex')
    }
    const more = tools.getByRole('button', { name: '查看影片详情' })
    await expect(more).toBeInViewport({ ratio: 1 })
    expectMinPx((await more.boundingBox())!.height, 44)
    await more.tap()
    const panel = phone.getByRole('dialog', { name: '影片详情' })
    await expect(panel).toContainText('P2 · 第二集')
    await phone.setViewportSize({ width: 640, height: 360 })
    await panel.getByRole('button', { name: '关闭' }).tap()
    await expect(more).toBeFocused()
    await expect(video).toHaveAttribute('src', /bilivideo\.com\/102\//)
    await expect(video).toHaveJSProperty('paused', true)
  } finally {
    await phone.close()
  }
})

test.describe('手机房主拖动进度条', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  // A mouse drag or a tap alone doesn't exercise the native range's touch events.
  async function drag(
    page: Page,
    from: number,
    to: number,
    duringPreview?: () => Promise<void>,
  ) {
    const slider = page.getByRole('slider', { name: '播放进度' })
    const box = (await slider.boundingBox())!
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove', fraction: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: [
          { x: box.x + box.width * fraction, y: box.y + box.height / 2 },
        ],
      })
    try {
      await touch('touchStart', from)
      await touch('touchMove', (from + to) / 2)
      await expect(page.locator('.player-scrub-time')).toBeVisible()
      await duringPreview?.()
      await touch('touchMove', to)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      })
    } finally {
      await cdp.detach()
    }
  }

  test('@release 哔哩哔哩连续前后拖动，松手才更新成员暂停画面，两端每次只记一条', async ({
    page,
    browser,
  }) => {
    const guest = await peerPage(browser)
    try {
      let commands = 0
      let pauses = 0
      const record = (payload: string | Buffer | null) => {
        if (typeof payload !== 'string') return
        for (const [, kind] of payload.matchAll(
          /"playback_command",\{[^}]*"kind":"(seek|pause)"/g,
        )) {
          if (kind === 'seek') commands++
          else pauses++
        }
      }
      page.on('websocket', socket =>
        socket.on('framesent', ({ payload }) => record(payload)),
      )
      page.on('request', req => {
        if (req.url().includes('/socket.io/')) record(req.postData())
      })
      await offline(page)
      await Promise.all([serveVideo(page), serveVideo(guest)])
      const { url } = await new RoomHelper(page).createRoom('房主')
      await new RoomHelper(guest).joinRoom(url, '小林', true)
      await identify(page)
      await page.getByRole('button', { name: '选这部' }).tap()
      const video = page.locator('video')
      const other = guest.locator('video')
      await expect(page.getByRole('slider', { name: '播放进度' })).toBeEnabled()
      await page.getByRole('button', { name: '播放', exact: true }).tap()
      const picture = page.locator('.player-picture')
      const controls = page.locator('.player-controls')
      await picture.tap()
      await expect(controls).toHaveCSS('opacity', '0')
      await expect(other).toHaveJSProperty('paused', false)
      // The desktop guest's controls can go idle while the host is tapping.
      await guest.locator('.player-picture').hover()
      await guest.getByRole('button', { name: '暂停', exact: true }).click()
      await expect(guest.getByText(/临时暂停 · 点击播放/)).toBeVisible()
      const time = () => other.evaluate((v: HTMLVideoElement) => v.currentTime)
      const duration = await video.evaluate((v: HTMLVideoElement) => v.duration)
      const messages = page.getByText(/^跳转到了 /)
      await video.evaluate(v => {
        v.dataset.seeks = '0'
        v.addEventListener('seeking', () => {
          v.dataset.seeks = String(Number(v.dataset.seeks) + 1)
        })
      })
      let from = 0.05
      const targets = [0.31, 0.78, 0.35, 0.68, 0.41]
      await picture.tap()
      await expect(controls).toHaveCSS('opacity', '1')
      await expect(video).toHaveJSProperty('paused', false)
      expect(pauses).toBe(0)
      for (const [index, to] of targets.entries()) {
        const held = await time()
        await drag(page, from, to, async () => {
          const [preview] = await Promise.all([
            time(),
            expect(messages).toHaveCount(index),
            expect(video).toHaveAttribute('data-seeks', String(index)),
          ])
          expect(preview).toBe(held)
          expect(commands).toBe(index)
        })
        await expect.poll(time).toBeCloseTo(to * duration, 1)
        await Promise.all([
          expect(other).toHaveJSProperty('paused', true),
          expect(video).toHaveJSProperty('paused', false),
          expect(messages).toHaveCount(index + 1),
          expect(video).toHaveAttribute('data-seeks', String(index + 1)),
        ])
        expect(commands).toBe(index + 1)
        from = to
      }
      await page.getByRole('button', { name: '暂停', exact: true }).tap()
      await expect.poll(() => pauses).toBe(1)
      // The pause reaches both clients after any trailing seek from the last drag.
      for (const side of [page, guest]) {
        await expect(
          side.getByText('暂停了视频', { exact: true }),
        ).toBeVisible()
        await expect(side.getByText(/^跳转到了 /)).toHaveCount(targets.length)
      }
    } finally {
      await guest.close()
    }
  })

  test('@release 本地暂停时取消拖动后不误跳，重新拖动和点按同一秒各记一次', async ({
    page,
  }) => {
    const host = new RoomHelper(page)
    await host.createRoom('房主')
    await host.injectVideoFile(testVideo)
    const video = page.locator('video')
    const play = page.getByRole('button', { name: '播放', exact: true })
    const messages = page.getByText(/^跳转到了 /)
    for (const cancel of [
      () => page.keyboard.press('Escape'),
      () => play.focus(),
    ]) {
      await drag(page, 0.1, 0.75, cancel)
      await expect(video).toHaveJSProperty('currentTime', 0)
      await expect(messages).toHaveCount(0)
    }
    const slider = page.getByRole('slider', { name: '播放进度' })
    const box = (await slider.boundingBox())!
    const duration = await video.evaluate((v: HTMLVideoElement) => v.duration)
    const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
    await drag(page, 0.1, 22.2 / duration)
    await expect.poll(time).toBeCloseTo(22.2, 1)
    await slider.tap({
      position: { x: (box.width * 22.8) / duration, y: box.height / 2 },
    })
    await expect.poll(time).toBeCloseTo(22.8, 0)
    await expect(video).toHaveJSProperty('paused', true)
    await play.tap()
    await expect(page.getByText('开始了播放', { exact: true })).toBeVisible()
    await expect(messages).toHaveText(['跳转到了 00:22', '跳转到了 00:22'])
  })
})

test('手机轻触隐藏的进度条和分享标记只唤醒，同排画面中央双击可暂停', async ({
  browser,
  page,
}) => {
  const host = new RoomHelper(
    await browser.newPage({
      viewport: { width: 414, height: 896 },
      hasTouch: true,
      isMobile: true,
    }),
  )
  try {
    const { url } = await host.createRoom('房主')
    await new RoomHelper(page).joinRoom(url, '小林', true)
    await host.injectVideoFile(testVideo)
    await host.shareVideo()
    await page.getByRole('button', { name: '拒绝', exact: true }).click()
    const player = host.page.getByRole('region', { name: '视频播放器' })
    const marker = player.getByRole('button', { name: /查看分享/ })
    const progress = player.getByRole('slider', { name: '播放进度' })
    const video = player.locator('video')
    await expect(marker).toBeVisible()
    await player.getByRole('button', { name: '播放', exact: true }).tap()
    for (const control of [progress, marker]) {
      await expect(player).toHaveAttribute('data-idle', 'true')
      const box = (await control.boundingBox())!
      await host.page.touchscreen.tap(
        box.x + box.width / 2,
        box.y + box.height / 2,
      )
      await expect(player).toHaveAttribute('data-idle', 'false')
      await expect(control).not.toBeFocused()
    }
    await expect(player).toHaveAttribute('data-idle', 'true')
    await expect(video).toHaveJSProperty('paused', false)
    await expect(host.page.getByText(/^跳转到了 /)).toHaveCount(0)
    await doubleTapPicture(host.page)
    await expect(video).toHaveJSProperty('paused', true)

    // A second 44px row must not squeeze out the captioned picture.
    await host.page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    const cc = player.getByRole('button', { name: '显示字幕' })
    await expect(cc).toHaveAttribute('aria-pressed', 'true')
    await expect(marker).toBeVisible()
    await player.evaluate(el => {
      el.style.height = '96px'
    })
    await expect(marker).toBeHidden()
    await expect(video).toBeVisible()
    await expect(progress).toBeVisible()
    await cc.tap()
    await expect(marker).toBeVisible()
  } finally {
    await host.page.close()
  }
})

test('短屏匹配影片和回房时能用键盘看全文件名，展开后不增加焦点', async ({
  page,
  browser,
}) => {
  const guest = await RoomHelper.open(browser)
  const name =
    '星夜海边的假日 · 完整未删节导演评论修复珍藏版-2026.12.20.1080P.AV1.AAC.mp4'
  try {
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await guest.joinRoom(url, '小林', true)
    await page.locator('#hidden-file-input').setInputFiles({
      name,
      mimeType: 'video/mp4',
      buffer: await readFile('e2e/test-assets/small-video.mp4'),
    })
    await page.getByRole('button', { name: '确认打开' }).click()
    await expect(guest.page.getByText(name, { exact: true })).toBeVisible()
    await page.reload()
    for (const [side, label] of [
      [guest.page, '打开同一份视频'],
      [page, '重新打开原文件'],
    ] as const) {
      await side.setViewportSize({ width: 320, height: 270 })
      const file = side.getByText(name, { exact: true })
      await expect(file).toHaveAttribute('tabindex', '0')
      await expect(file).toBeInViewport({ ratio: 1 })
      expect(await file.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(
        true,
      )
      await side.getByRole('button', { name: label }).focus()
      await side.keyboard.press('Shift+Tab')
      await expect(file).toBeFocused()
      await side.keyboard.press('ArrowRight')
      await expect
        .poll(() => file.evaluate(e => e.scrollLeft))
        .toBeGreaterThan(0)
      await side.setViewportSize({ width: 1440, height: 900 })
      await expect(file).toBeVisible()
      await expect(file).not.toHaveAttribute('tabindex')
    }
  } finally {
    await guest.page.close()
  }
})

test('减少动态效果时，片尾快进后沿用同一播放器，反馈不带到下一集', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await offline(page)
  await serveVideo(page)
  await new RoomHelper(page).createRoom('房主用户')
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await page.getByLabel('视频链接').fill(seriesLink)
  await page.getByRole('button', { name: '从头连播' }).click()
  const player = page.getByRole('region', { name: '视频播放器' })
  const video = player.locator('video')
  await expect(video).toHaveAttribute('src', /\.com\/201\//)
  await expect(video).toHaveJSProperty('paused', false)
  await expect(player).toHaveAttribute('data-reveal', 'opening')
  const original = await video.evaluateHandle((v: HTMLVideoElement) => {
    v.currentTime = v.duration - 4
    return v
  })
  await player.getByRole('button', { name: '前进 10 秒' }).click()
  await expect(video).toHaveAttribute('src', /\.com\/202\//)
  expect(await video.evaluate((v, first) => v === first, original)).toBe(true)
  await expect(player.getByText('+10 s')).toHaveCount(0)
  await expect(player).toHaveAttribute('data-reveal', 'episode')
  await expect(video).toHaveJSProperty('paused', false)
})

test('手机移交时连播停止，两端保留画面和进度，新房主可继续播放', async ({
  page,
  browser,
}) => {
  const phone = await peerPage(browser, {
    viewport: { width: 414, height: 896 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await offline(page)
    await Promise.all([serveVideo(phone), serveVideo(page)])
    const { url } = await new RoomHelper(phone).createRoom('小林')
    await new RoomHelper(page).joinRoom(url, '阿禾', true)
    await phone.getByRole('button', { name: '粘贴视频链接' }).tap()
    await phone.getByLabel('视频链接').fill(seriesLink)
    await phone.getByRole('button', { name: '从头连播' }).tap()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    const sides = [phone, page]
    const screens = await Promise.all(
      sides.map(async side => {
        const player = side.getByRole('region', { name: '视频播放器' })
        const video = player.locator('video')
        await expect(video).toHaveJSProperty('paused', false)
        const clock = () =>
          video.evaluate((el: HTMLVideoElement) => el.currentTime)
        await expect.poll(clock).toBeGreaterThan(0.8)
        const original = await video.evaluateHandle(el => {
          const state = { el, emptied: false }
          el.addEventListener(
            'emptied',
            () => {
              state.emptied = true
            },
            { once: true },
          )
          return state
        })
        return { player, video, original, clock }
      }),
    )
    await phone.getByRole('button', { name: /^成员 · 2/ }).tap()
    await phone.getByRole('button', { name: '移交房主给阿禾' }).tap()
    await expect(phone.getByText('当前连播将停止。')).toBeVisible()
    await phone.getByRole('button', { name: '确认移交' }).tap()
    await expect(page.getByRole('slider', { name: '播放进度' })).toBeVisible()
    await expect(
      phone.getByRole('progressbar', { name: '播放进度' }),
    ).toBeVisible()
    for (const { player, video, original } of screens) {
      await expect(video).toHaveJSProperty('paused', true)
      expect(
        await video.evaluate(
          (el, first) => el === first.el && !first.emptied,
          original,
        ),
      ).toBe(true)
      await expect(player).toHaveAttribute('data-frame-ready', 'true')
      await expect(player).toHaveAttribute('data-reveal', 'none')
      await expect(
        player.getByRole('button', { name: '停止连播' }),
      ).toHaveCount(0)
    }
    const times = await Promise.all(screens.map(screen => screen.clock()))
    expect(Math.min(...times)).toBeGreaterThan(0.5)
    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(0.3)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    for (const { video } of screens)
      await expect(video).toHaveJSProperty('paused', false)
  } finally {
    await phone.close()
  }
})

test('窄屏和全屏连播时，本机缓冲不挤掉字幕重试，成功后仍在原片', async ({
  page,
  browser,
}) => {
  const guest = await peerPage(browser, {
    viewport: { width: 320, height: 568 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await offline(page)
    await Promise.all([serveVideo(page), serveVideo(guest)])
    // The first download asks for a stale revision. Retry must use the current one.
    let stale = true
    await guest.routeWebSocket(/\/socket\.io\//, client => {
      const server = client.connectToServer()
      client.onMessage(data => {
        if (
          stale &&
          typeof data === 'string' &&
          data.includes('"read_subtitle"')
        ) {
          stale = false
          server.send(data.replace(/"revision":\d+/, '"revision":0'))
        } else server.send(data)
      })
    })
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(guest).joinRoom(url, '小林', true)
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
    await page.getByLabel('视频链接').fill(seriesLink)
    await page.getByRole('button', { name: '从头连播' }).click()
    const player = guest.getByRole('region', { name: '视频播放器' })
    const video = player.locator('video')
    await expect(video).toHaveJSProperty('paused', false)
    await page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    const retry = player.getByRole('button', { name: '字幕加载失败，点击重试' })
    await expect(retry).toBeVisible()
    await video.evaluate((v: HTMLVideoElement) => {
      Object.defineProperty(v, 'readyState', { configurable: true, value: 2 })
      v.dispatchEvent(new Event('waiting'))
      Reflect.deleteProperty(v, 'readyState')
    })
    const waiting = player.getByText(/缓冲/)
    const check = async () => {
      await expect(waiting).toBeVisible()
      await expect(retry).toBeInViewport({ ratio: 1 })
      const a = (await waiting.boundingBox())!
      const b = (await retry.boundingBox())!
      expectMinPx(b.height, 44)
      expectBelowOrRight(a, b)
    }
    await check()
    await guest.setViewportSize({ width: 320, height: 270 })
    await retry.tap({ trial: true })
    const controls = player.getByRole('group', { name: '播放控制' })
    const compact = (await retry.boundingBox())!
    expect(compact.y + compact.height).toBeLessThanOrEqual(
      (await controls.boundingBox())!.y + 1,
    )
    await guest.setViewportSize({ width: 667, height: 375 })
    await check()
    await player.press('f')
    await expect(player.getByRole('button', { name: '退出全屏' })).toBeVisible()
    await check()
    await retry.tap()
    await expect(retry).toBeHidden()
    await video.evaluate(v => v.dispatchEvent(new Event('playing')))
    await expect(waiting).toBeHidden()
    await expect(player.getByRole('button', { name: '显示字幕' })).toBeVisible()
    await expect(video).toHaveAttribute('src', /\.com\/201\//)
  } finally {
    await guest.close()
  }
})

test('触屏切换画面外控件保留连播和进度，空闲后仍可操作', async ({
  browser,
}) => {
  const phone = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    await serveVideo(phone)
    await new RoomHelper(phone).createRoom('小林')
    const action = (name: string) =>
      phone.getByRole('button', { name, exact: true })
    await action('粘贴视频链接').tap()
    await phone.getByLabel('视频链接').fill(seriesLink)
    await action('从头连播').tap()
    const video = phone.locator('video')
    const clock = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
    await expect.poll(clock).toBeGreaterThan(0.6)
    const node = await video.elementHandle()
    const start = await clock()
    await action('外观').tap()
    await action('播放控件固定在画面下方').tap()
    await phone.keyboard.press('Escape')
    await expect(phone.locator('.cinema-player')).toHaveAttribute(
      'data-controls-below',
      'true',
    )
    await expect.poll(clock).toBeGreaterThan(start + 3.1)
    expect(
      await node!.evaluate(v => v === document.querySelector('video')),
    ).toBe(true)
    const controls = phone.locator('.player-controls')
    for (const [width, height] of [
      [390, 844],
      [360, 417],
      [667, 375],
      [320, 568],
    ] as const) {
      await phone.setViewportSize({ width, height })
      await expect(controls).toHaveCSS('opacity', '1')
      await expect
        .poll(
          async () => {
            const [picture, bar] = await Promise.all([
              video.boundingBox(),
              controls.boundingBox(),
            ])
            return (
              !!picture &&
              !!bar &&
              picture.height >= 36 - pixelTolerance &&
              picture.width > 0 &&
              (picture.y + picture.height <= bar.y + 1 ||
                picture.x + picture.width <= bar.x + 1)
            )
          },
          { message: '视频表面与控制条应分离 ' + width + '×' + height },
        )
        .toBe(true)
      await expect(action('暂停')).toBeInViewport()
    }
    await action('暂停').tap()
    await expect(video).toHaveJSProperty('paused', true)
    await action('外观').tap()
    await action('播放控件固定在画面下方').tap()
    await phone.keyboard.press('Escape')
    await expect(phone.locator('.cinema-player')).toHaveAttribute(
      'data-controls-below',
      'false',
    )
    await expect(action('停止连播')).toBeVisible()
  } finally {
    await phone.close()
  }
})

test('连播慢载保留上一集画面和时间，下一集解码后同步交还时间轴', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await offline(page)
  await serveVideo(page)
  const gate = Promise.withResolvers<void>()
  await page.route('https://test.bilivideo.com/202/**', async route => {
    await gate.promise
    await route.fallback()
  })
  await new RoomHelper(page).createRoom('小林')
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await page.getByLabel('视频链接').fill(seriesLink)
  await page.getByRole('button', { name: '从头连播' }).click()
  const video = page.locator('video')
  const clock = page.locator('.player-clock')
  const slider = page.getByRole('slider', { name: '播放进度' })
  const still = page.locator('.episode-still')
  const captions = await page.evaluateHandle(() => {
    const completed: string[] = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      if (animation.id.startsWith('episode-'))
        animation.addEventListener('finish', () => completed.push(animation.id))
      return animation
    }
    return completed
  })
  await expect(video).toHaveJSProperty('paused', false)
  const original = await video.evaluateHandle(el => {
    const v = el as HTMLVideoElement
    v.currentTime = v.duration - 0.7
    return v
  })
  try {
    await expect(video).toHaveAttribute('src', /\.com\/202\//)
    await expect(page.locator('.stage-heading h2')).toHaveText('山间的来信')
    await expect(still).toBeVisible()
    await expect(slider).toBeDisabled()
    await expect(clock).toHaveText(/00:(29|30)\s*\/\s*00:30/)
    await expect
      .poll(() => captions.evaluate(ids => ids.sort()))
      .toEqual(['episode-source-in', 'episode-title-in'])
    await expect(page.locator('.episode-out')).toHaveCount(0)
    await expect(still).toBeVisible()
  } finally {
    gate.resolve()
  }
  await expect(video).toHaveJSProperty('paused', false)
  expect(await video.evaluate((el, prev) => el === prev, original)).toBe(true)
  await expect(still).toHaveCount(0)
  await expect(slider).toBeEnabled()
  await expect(clock).toHaveText(/00:0\d\s*\/\s*00:30/)
})
