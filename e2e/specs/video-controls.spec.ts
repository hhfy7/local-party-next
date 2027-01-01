import { test, expect, type Locator } from '@playwright/test'
import {
  controlRoomConnection,
  doubleTapPicture,
  holdPicture,
  RoomHelper,
} from '../fixtures/room-helper'
import { testVideo } from '../fixtures/sized-video'

test.describe('Video Playback Controls', () => {
  test.beforeEach(async ({ page }) => {
    const helper = new RoomHelper(page)
    await helper.createRoom('TestUser')
    await helper.injectVideoFile(testVideo)
    const video = page.locator('video')
    await expect(video).toBeVisible()
    await video.evaluate(async (v: HTMLVideoElement) => {
      await v.play()
      v.dataset.seeks = '0'
      v.dataset.seekTarget = '0'
      v.addEventListener('seeked', () => {
        v.dataset.seeks = String(Number(v.dataset.seeks) + 1)
        v.dataset.seekTarget = String(v.currentTime)
      })
    })
    await expect(video).toHaveJSProperty('paused', false)
  })

  test('@release 房主拖动只在松手跳转一次，两端保持原有的播放态', async ({
    page,
    browser,
  }) => {
    // Both decoders run at 4× CPU slowdown, including guest startup.
    test.setTimeout(60000)
    const guest = await browser.newPage()
    try {
      for (const client of [page, guest]) {
        const cdp = await client.context().newCDPSession(client)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
        await cdp.send('Network.enable')
        await cdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 80,
          downloadThroughput: 5 * 1024 ** 2,
          uploadThroughput: 2 * 1024 ** 2,
        })
      }
      const member = new RoomHelper(guest)
      await member.joinRoom(page.url(), '成员', true)
      await member.injectVideoFile(testVideo)
      const video = page.locator('video')
      const gv = guest.locator('video')
      await expect(gv).toHaveJSProperty('paused', false)
      for (const p of [page, guest]) {
        await p.locator('video').evaluate((v: HTMLVideoElement) => {
          v.dataset.toggles = '0'
          const record = () => {
            v.dataset.toggles = String(Number(v.dataset.toggles) + 1)
          }
          v.addEventListener('pause', record)
          v.addEventListener('play', record)
        })
      }
      const slider = page.getByRole('slider', { name: '播放进度' })
      const box = (await slider.boundingBox())!
      const y = box.y + box.height / 2
      const seeks = page.getByText(/^跳转到了 /)
      const count = await seeks.count()
      const initial = Number(await video.getAttribute('data-seeks'))
      await page.mouse.move(box.x + box.width * 0.31, y)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.68, y, { steps: 12 })
      const duringDrag = await gv.evaluate(
        (v: HTMLVideoElement) => v.currentTime,
      )
      await expect
        .poll(() => gv.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeGreaterThan(duringDrag + 0.4)
      await expect(seeks).toHaveCount(count)
      await expect(video).toHaveAttribute('data-seeks', String(initial))
      await page.mouse.up()
      await expect(seeks).toHaveCount(count + 1)
      await expect(video).toHaveAttribute('data-seeks', String(initial + 1))
      await expect
        .poll(() =>
          gv.evaluate(
            (v: HTMLVideoElement) =>
              !v.seeking && v.readyState >= 3 && v.currentTime > 19,
          ),
        )
        .toBe(true)
      for (const element of [video, gv]) {
        await expect(element).toHaveJSProperty('paused', false)
        await expect(element).toHaveAttribute('data-toggles', '0')
      }
      await expect(page.getByText('开始了播放', { exact: true })).toHaveCount(1)
      await page.getByRole('button', { name: '暂停', exact: true }).click()
      await expect(gv).toHaveJSProperty('paused', true)
      await slider.click({
        position: { x: box.width * 0.25, y: box.height / 2 },
      })
      await expect(seeks).toHaveCount(count + 2)
      await expect
        .poll(() => gv.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeCloseTo(7.5, 0)
      for (const element of [video, gv]) {
        await expect(element).toHaveJSProperty('paused', true)
        await expect(element).toHaveAttribute('data-toggles', '1')
      }
      await page.mouse.move(box.x + box.width * 0.8, y)
      await page.mouse.down()
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await expect(seeks).toHaveCount(count + 2)
      await expect(video).toHaveAttribute('data-seeks', String(initial + 2))
    } finally {
      await guest.close()
    }
  })

  test('@release 桌面播放键悬停和按下时保留浅色底，松手继续播放', async ({
    page,
  }) => {
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    const play = page.getByRole('button', { name: '播放', exact: true })
    await play.hover()
    await expect(play).toHaveCSS('background-image', /radial-gradient/)
    await page.mouse.down()
    try {
      await expect(play).toHaveCSS('background-image', /radial-gradient/)
      await expect(page.locator('video')).toHaveJSProperty('paused', true)
    } finally {
      await page.mouse.up()
    }
    await expect(page.locator('video')).toHaveJSProperty('paused', false)
  })

  test('单击播放，双击中央和右下角共用全屏，两侧和按钮跳过十秒', async ({
    page,
  }) => {
    const video = page.locator('video')
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    const picture = page.locator('.player-picture')
    await picture.dblclick()
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.fullscreenElement?.getAttribute('aria-label'),
        ),
      )
      .toBe('视频播放器')
    await page.getByRole('button', { name: '退出全屏' }).click()
    await expect
      .poll(() => page.evaluate(() => !!document.fullscreenElement))
      .toBe(false)
    const start = await video.evaluate((v: HTMLVideoElement) => v.currentTime)
    const box = (await picture.boundingBox())!
    for (const [x, target] of [
      [0.87, start + 10],
      [0.13, start],
    ] as const) {
      await picture.dblclick({
        position: { x: box.width * x, y: box.height / 2 },
      })
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeCloseTo(target, 1)
    }
    for (const [name, target] of [
      ['前进 10 秒', start + 10],
      ['后退 10 秒', start],
    ] as const) {
      await page.getByRole('button', { name }).click()
      await expect
        .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeCloseTo(target, 1)
    }
    await expect(video).toHaveJSProperty('paused', true)
    await picture.click()
    await expect(video).toHaveJSProperty('paused', false)
  })

  test('画面和时间轴长按方向键时只预览，抬键只同步一次，Esc 放弃', async ({
    page,
    browser,
  }) => {
    const guest = await browser.newPage()
    try {
      const hostVideo = page.locator('video')
      await page.getByRole('button', { name: '暂停', exact: true }).click()
      const member = new RoomHelper(guest)
      await member.joinRoom(page.url(), '成员', true)
      await member.injectVideoFile(testVideo)
      const guestVideo = guest.locator('video')
      const slider = page.getByRole('slider', { name: '播放进度' })
      const player = page.getByRole('region', { name: '视频播放器' })
      const messages = page.getByText(/^跳转到了 /)
      const peerMessages = guest.getByText(/^跳转到了 /)
      await player.focus()
      await page.keyboard.press('Tab')
      await expect(slider).toBeFocused()
      await page.keyboard.press('Tab')
      const play = page.getByRole('button', { name: '播放', exact: true })
      await expect(play).toBeFocused()
      await expect(play).toHaveCSS('outline-style', 'solid')
      await expect(
        guest.getByRole('progressbar', { name: '播放进度' }),
      ).toBeVisible()
      await expect(guest.getByRole('slider', { name: '播放进度' })).toHaveCount(
        0,
      )
      await guest
        .getByRole('region', { name: '视频播放器' })
        .press('ArrowRight')
      await expect(guestVideo).toHaveJSProperty('paused', true)
      await expect(peerMessages).toHaveCount(0)
      const initial = await hostVideo.evaluate(
        (v: HTMLVideoElement) => v.currentTime,
      )
      for (const [index, focus, key, target] of [
        [0, player, 'ArrowRight', initial + 15],
        [1, slider, 'ArrowLeft', initial],
      ] as const) {
        await focus.focus()
        const before = await guestVideo.evaluate(
          (v: HTMLVideoElement) => v.currentTime,
        )
        for (let i = 0; i < 3; i++) await page.keyboard.down(key)
        await expect
          .poll(() => slider.evaluate((s: HTMLInputElement) => s.valueAsNumber))
          .toBeCloseTo(target, 1)
        await expect(page.locator('.player-scrub-time')).toBeVisible()
        await expect(hostVideo).toHaveAttribute('data-seeks', String(index))
        expect(
          await guestVideo.evaluate((v: HTMLVideoElement) => v.currentTime),
        ).toBeCloseTo(before, 1)
        await expect(messages).toHaveCount(index)
        await page.keyboard.up(key)
        await expect(messages).toHaveCount(index + 1)
        await expect(peerMessages).toHaveCount(index + 1)
        await expect(hostVideo).toHaveAttribute('data-seeks', String(index + 1))
        await expect
          .poll(() =>
            guestVideo.evaluate((v: HTMLVideoElement) => v.currentTime),
          )
          .toBeCloseTo(target, 1)
        await expect(guestVideo).toHaveJSProperty('paused', true)
      }
      await expect(slider).toBeFocused()
      await expect(slider).toHaveCSS('outline-style', 'none')
      await page.keyboard.down('ArrowRight')
      await page.keyboard.press('Escape')
      await page.keyboard.up('ArrowRight')
      await expect(page.locator('.player-scrub-time')).toHaveCount(0)
      await expect(messages).toHaveCount(2)
      await expect(hostVideo).toHaveAttribute('data-seeks', '2')
    } finally {
      await guest.close()
    }
  })

  test('方向键触发准确的正反 5 秒跳转和服务端聊天反馈', async ({ page }) => {
    const video = page.locator('video')
    await video.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 8
    })
    await expect
      .poll(async () => Number(await video.getAttribute('data-seeks')))
      .toBeGreaterThan(0)
    await page.getByRole('region', { name: '视频播放器' }).focus()
    for (const key of ['ArrowRight', 'ArrowLeft']) {
      const before = await video.evaluate((v: HTMLVideoElement) => ({
        time: v.currentTime,
        seeks: Number(v.dataset.seeks),
      }))
      await page.keyboard.press(key)
      await expect
        .poll(async () => Number(await video.getAttribute('data-seeks')))
        .toBeGreaterThan(before.seeks)
      const target = Number(await video.getAttribute('data-seek-target'))
      const distance = (key === 'ArrowRight' ? 1 : -1) * (target - before.time)
      expect(distance).toBeGreaterThan(4.5)
      expect(distance).toBeLessThan(5.8)
      const seconds = String(Math.floor(target) % 60).padStart(2, '0')
      await expect(
        page.getByText('跳转到了 00:' + seconds, { exact: true }).last(),
      ).toBeVisible()
      await expect(video).toHaveJSProperty('paused', false)
    }
  })
})

test('触屏中央双击切换播放，两侧双击只跳转，全屏由按钮控制', async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    const helper = new RoomHelper(page)
    await helper.createRoom('房主')
    await helper.injectVideoFile(testVideo)
    const video = page.locator('video')
    await expect(video).toHaveJSProperty('paused', true)
    await doubleTapPicture(page, 0.85)
    await expect(video).toHaveJSProperty('currentTime', 10)
    await doubleTapPicture(page, 0.15)
    await expect(video).toHaveJSProperty('currentTime', 0)
    await expect(video).toHaveJSProperty('paused', true)
    await doubleTapPicture(page)
    await expect(video).toHaveJSProperty('paused', false)
    await expect(page.locator('.cinema-player')).toHaveAttribute(
      'data-idle',
      'true',
    )
    await doubleTapPicture(page)
    await expect(video).toHaveJSProperty('paused', true)
    await expect(page.locator(':fullscreen')).toHaveCount(0)
    await page.getByRole('button', { name: '全屏', exact: true }).tap()
    await expect(page.locator('.cinema-player:fullscreen')).toBeVisible()
    await expect(video).toHaveJSProperty('paused', true)
  } finally {
    await page.close()
  }
})

// During playback a follower may correct drift by up to 4% of the host rate.
// Paused players must report the exact rate.
async function expectPlayingRate(host: Locator, member: Locator, rate: number) {
  await expect(host).toHaveJSProperty('playbackRate', rate)
  await expect(member).toHaveJSProperty('paused', false)
  await expect
    .poll(async () => {
      const actual = await member.evaluate(
        (v: HTMLVideoElement) => v.playbackRate,
      )
      return Math.abs(actual - rate)
    })
    .toBeLessThanOrEqual(rate * 0.04 + Number.EPSILON)
}

test('房主触屏长按左右半边同步临时调速，松手恢复且不跳转', async ({
  browser,
}) => {
  const mobile = {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  }
  const host = new RoomHelper(await browser.newPage(mobile))
  const member = new RoomHelper(await browser.newPage(mobile))
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(testVideo)
    await member.joinRoom(url, '成员', true)
    await member.injectVideoFile(testVideo)
    const video = host.page.locator('video')
    const guest = member.page.locator('video')
    await video.evaluate(async (v: HTMLVideoElement) => {
      v.playbackRate = 1.25
      v.dataset.seeks = '0'
      v.addEventListener('seeking', () => {
        v.dataset.seeks = '1'
      })
      await v.play()
    })
    const check = (rate: number) => expectPlayingRate(video, guest, rate)
    await check(1.25)
    for (const [fraction, rate] of [
      [0.8, 1.75],
      [0.2, 1],
    ] as const) {
      const end = await holdPicture(host.page, fraction)
      const hint = host.page.locator('.player-hold-rate')
      await expect(hint).toContainText(rate + '×')
      await expect(hint).toBeVisible()
      await check(rate)
      await expect(hint).toBeHidden({ timeout: 2000 })
      await check(rate)
      await end()
      await expect(hint).toHaveCount(0)
      await check(1.25)
    }
    const end = await holdPicture(member.page, 0.8)
    await member.page.waitForTimeout(600)
    await expect(member.page.locator('.player-hold-rate')).toHaveCount(0)
    await check(1.25)
    await end()
    await expect(video).toHaveAttribute('data-seeks', '0')
    await expect(video).toHaveJSProperty('paused', false)
    await expect(host.page.getByText(/^跳转到了 /)).toHaveCount(0)
  } finally {
    await Promise.all([host.page.close(), member.page.close()])
  }
})

test('房主触屏长按加速时断线，双端恢复原倍速，重连后从冻结位置续播', async ({
  browser,
}) => {
  const host = new RoomHelper(
    await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    }),
  )
  const member = await RoomHelper.open(browser)
  const connection = await controlRoomConnection(host.page)
  try {
    const { url } = await host.createRoom('房主')
    await host.injectVideoFile(testVideo)
    await member.joinRoom(url, '成员', true)
    await member.injectVideoFile(testVideo)
    const video = host.page.locator('video')
    const guest = member.page.locator('video')
    const position = (target: typeof video) =>
      target.evaluate((v: HTMLVideoElement) => v.currentTime)
    await video.evaluate(async (v: HTMLVideoElement) => {
      v.playbackRate = 1.25
      await v.play()
    })
    await expect.poll(() => position(guest)).toBeGreaterThan(0.5)
    const release = await holdPicture(host.page, 0.8)
    await expectPlayingRate(video, guest, 1.75)
    const before = await position(guest)
    await connection.disconnect()
    const offline = member.page.getByText(/房主暂时离线/)
    await expect(offline).toBeVisible()
    await expect(guest).toHaveJSProperty('paused', true)
    await expect(guest).toHaveJSProperty('playbackRate', 1.25)
    await expect(video).toHaveJSProperty('playbackRate', 1.25)
    await expect(host.page.locator('.player-hold-rate')).toHaveCount(0)
    const frozen = await position(guest)
    expect(frozen).toBeGreaterThanOrEqual(before - 0.25)

    connection.resume()
    await expect(offline).toBeHidden({ timeout: 16_000 })
    await expect(video).toHaveJSProperty('paused', true)
    await expect
      .poll(async () => Math.abs((await position(video)) - frozen))
      .toBeLessThan(0.25)
    await release()
    for (const target of [video, guest]) {
      await expect(target).toHaveJSProperty('paused', true)
      await expect(target).toHaveJSProperty('playbackRate', 1.25)
    }
    await video.evaluate((v: HTMLVideoElement) => v.play())
    await expect.poll(() => position(guest)).toBeGreaterThan(frozen + 1)
    await expectPlayingRate(video, guest, 1.25)
    await video.evaluate((v: HTMLVideoElement) => v.pause())
    await expect(guest).toHaveJSProperty('paused', true)
    await expect(guest).toHaveJSProperty('playbackRate', 1.25)
    await expect(video).toHaveJSProperty('playbackRate', 1.25)
    await expect(host.page.getByText(/^跳转到了 /)).toHaveCount(0)
  } finally {
    connection.resume()
    await Promise.all([host.page.close(), member.page.close()])
  }
})
