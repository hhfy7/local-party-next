import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { offline, peerPage, seriesLink, serveVideo } from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'
import { testVideo } from '../fixtures/sized-video'

test('手机轻触隐藏的进度条和分享标记只唤醒，点同排的画面中央仍能暂停', async ({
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
    await player.locator('.player-picture').tap()
    await expect(video).toHaveJSProperty('paused', true)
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
      [guest.page, '打开同一文件'],
      [page, '重新打开原文件'],
    ] as const) {
      await side.setViewportSize({ width: 320, height: 270 })
      const file = side.getByText(name, { exact: true })
      await expect(file).toHaveAttribute('tabindex', '0')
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
  await page.getByRole('button', { name: '粘贴选片' }).click()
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
    await phone.getByRole('button', { name: '粘贴选片' }).tap()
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
    await page.getByRole('button', { name: '粘贴选片' }).click()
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
      expect(b.height).toBeGreaterThanOrEqual(44)
      expect(a.x >= b.x + b.width || a.y >= b.y + b.height).toBe(true)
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
