import { test, expect, type Page } from '@playwright/test'
import {
  cdn,
  file,
  identify,
  link,
  offline,
  peerPage,
  serveRange,
  serveVideo,
} from '../fixtures/online'
import { doubleTapPicture, RoomHelper } from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

test.describe('横片全屏', () => {
  test.use({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })

  test('@release 手机播放哔哩哔哩横片，全屏才锁方向，旋转和系统返回都不中断播放', async ({
    page,
  }) => {
    await new RoomHelper(page).createRoom('房主用户')
    // Chromium reports the lock through DevTools. Only rotate the virtual
    // device after the browser accepts it, keeping both web APIs intact.
    const device = await page.context().newCDPSession(page)
    const rotate = (landscape: boolean) =>
      device.send('Emulation.setDeviceMetricsOverride', {
        mobile: true,
        deviceScaleFactor: 1,
        width: landscape ? 844 : 390,
        height: landscape ? 390 : 844,
        screenOrientationLockEmulation: true,
        screenOrientation: landscape
          ? { type: 'landscapePrimary', angle: 90 }
          : { type: 'portraitPrimary', angle: 0 },
      })
    await rotate(false)
    const locks: string[] = []
    device.on(
      'Emulation.screenOrientationLockChanged',
      ({ locked, orientation }) => {
        locks.push(locked ? orientation!.type : 'unlocked')
      },
    )
    await serveVideo(page)
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).tap()
    const video = page.locator('video')
    await expect(video).toHaveJSProperty('videoWidth', 1920)
    await expect(video).toHaveJSProperty('videoHeight', 1080)
    await page.getByRole('button', { name: '播放', exact: true }).tap()
    const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
    await expect.poll(time).toBeGreaterThan(0)
    const original = await video.elementHandle()
    expect(locks).toEqual([])
    const enter = page.getByRole('button', { name: '全屏', exact: true })
    await enter.tap()
    await expect(page.locator('.cinema-player:fullscreen')).toBeVisible()
    await expect.poll(() => locks).toEqual(['landscapePrimary'])
    await rotate(true)
    await expect(page.locator('.cinema-player:fullscreen')).toHaveCSS(
      'width',
      '844px',
    )
    const rotated = await time()
    await expect.poll(time).toBeGreaterThan(rotated)
    const panel = page.locator('.cinema-player:fullscreen')
    const picture = panel.locator('.player-picture')
    await picture.tap()
    await expect(panel.locator('.player-controls')).toHaveCSS('opacity', '0')
    await expect.poll(time).toBeGreaterThan(rotated)
    await expect(video).toHaveJSProperty('paused', false)
    await doubleTapPicture(page)
    await expect(video).toHaveJSProperty('paused', true)
    await expect(panel).toBeVisible()
    await doubleTapPicture(page)
    await expect(video).toHaveJSProperty('paused', false)
    await page.evaluate(() => document.exitFullscreen())
    await expect.poll(() => locks).toEqual(['landscapePrimary', 'unlocked'])
    await rotate(false)
    await expect(enter).toBeInViewport()
    expect(
      await original.evaluate(el => el === document.querySelector('video')),
    ).toBe(true)
    const restored = await time()
    await expect.poll(time).toBeGreaterThan(restored)
    await expect(video).toHaveJSProperty('paused', false)
    await device.detach()
  })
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
  const [automatic, manual] = await Promise.all([
    join('自动加载', false),
    join('手动加载', true),
  ])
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
    await Promise.all([automatic.close(), manual.close()])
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
    await Promise.all([
      new RoomHelper(member).joinRoom(url, '成员丙'),
      identify(page),
    ])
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

test('@release 单片首帧连续两次 403 HTML 后双端自动恢复，只使用三个地址', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  const seen = [new Set<string>(), new Set<string>()] as const
  try {
    for (const [peer, requests] of [
      [page, seen[0]],
      [guest, seen[1]],
    ] as const) {
      await peer.route(cdn, route => {
        requests.add(route.request().url())
        if (requests.size <= 2)
          return route.fulfill({
            status: 403,
            contentType: 'text/html',
            body: '<!doctype html><html><body>Forbidden</body></html>',
          })
        return serveRange(route)
      })
    }
    await new RoomHelper(guest).joinRoom(url, '成员乙')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 10000 })
    expect(seen[0].size).toBe(3)
    expect([...seen[1]]).toEqual([...seen[0]])
    for (const client of [page, guest]) {
      const video = client.locator('video')
      await expect(video).toHaveJSProperty('paused', true)
      await expect(video).toHaveJSProperty('currentTime', 0)
      await expect(
        client.getByRole('button', { name: '重试', exact: true }),
      ).toHaveCount(0)
      expect(
        await video.evaluate((v: HTMLVideoElement) => v.videoWidth),
      ).toBeGreaterThan(0)
    }
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect(guest.locator('video')).toHaveJSProperty('paused', false)
  } finally {
    await guest.close()
  }
})

test('只有出错端刷新，两次换址仍失败时手动重试并恢复最新房间进度', async ({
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
      return addresses.size <= 3
        ? route.fulfill({ status: 403 })
        : serveRange(route)
    })
    await new RoomHelper(guest).joinRoom(url, '成员乙')
    const retry = guest.getByRole('button', { name: '重试', exact: true })
    await expect(retry).toBeVisible()
    expect(addresses.size).toBe(3)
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
    expect(addresses.size).toBe(4)
  } finally {
    await guest.close()
  }
})

test('@release 双端首播失败只换一次地址，确认换分 P 后清除临时暂停', async ({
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
