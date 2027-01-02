import { expectMaxPx, expectMinPx, nearBox } from '../fixtures/layout'
import {
  test,
  expect,
  devices,
  type Page,
  type Locator,
} from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ ...devices['Pixel 5'] })

async function swipe(page: Page, target: Locator, distance: number) {
  const cdp = await page.context().newCDPSession(page)
  try {
    // CDP dispatches to a physical point. Sample the destination once the
    // previous gesture has settled, not at a point moving under the pointer.
    await target.evaluate(async el => {
      const panel = el.closest('aside')
      if (!panel) return
      await Promise.allSettled(
        [...panel.getAnimations(), ...el.getAnimations()].map(a => a.finished),
      )
    })
    const box = (await target.boundingBox())!
    const x = box.x + box.width * 0.52
    const y = box.y + box.height / 2
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y }],
    })
    for (let i = 1; i <= 6; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + (distance * i) / 6 }],
      })
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
  } finally {
    await cdp.detach()
  }
}

test('房间内下拉候场画面和视频不会触发页面刷新', async ({ page }) => {
  const host = new RoomHelper(page)
  await host.createRoom('手机房主')
  const root = page.locator('html')
  // 无头浏览器没有系统刷新动画，另查触发下拉刷新的根滚动策略。
  await expect(root).toHaveCSS('overscroll-behavior-y', 'none')
  const stage = page.locator('.video-stage')
  await expect(stage).toHaveCSS('touch-action', 'pan-x pinch-zoom')
  await swipe(page, page.locator('.empty-cinema'), 100)
  await host.injectVideoFile('e2e/test-assets/portrait.mp4')
  const video = page.locator('video')
  const original = await video.elementHandle()
  await swipe(page, page.locator('.player-picture'), 110)
  await expect(video).toHaveJSProperty('paused', true)
  expect(await original.evaluate(el => el.isConnected)).toBe(true)
  await page.reload()
  await expect(
    page.getByRole('button', { name: '重新打开原文件' }),
  ).toBeVisible()
  await swipe(page, page.locator('.empty-cinema'), 100)
  await expect(root).toHaveCSS('overscroll-behavior-y', 'none')
  await page.getByRole('button', { name: '离开房间' }).tap()
  await expect(root).toHaveCSS('overscroll-behavior-y', 'auto')
})

test('P2P 手机分享竖片直接看见等待和失败卡，能原位重新分享 @files', async ({
  page,
  browser,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 670 })
  const host = new RoomHelper(page)
  const guest = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('手机房主')
    await guest.joinRoom(url, '第二天', true)
    await host.injectVideoFile('e2e/test-assets/portrait.mp4')
    await page.evaluate(() => {
      RTCPeerConnection.prototype.createOffer = async () => {
        throw new Error('模拟连接失败')
      }
    })
    await host.shareVideo()
    const cards = page.getByRole('region', { name: '文件传输' })
    const card = cards.first()
    await expect(card.getByRole('status')).toHaveText('等待对方接受')
    await expect(card).toBeInViewport({ ratio: 1 })
    const restore = page.getByRole('button', { name: '还原播放区' })
    const expand = page.getByRole('button', { name: '放大聊天区' })
    // 等待卡能完整放下，失败原因和重试按钮出现后才需要自动放大。
    await expect(expand).toHaveText('放大')
    await page.screenshot({
      path: testInfo.outputPath('waiting.png'),
      scale: 'css',
    })
    await guest.acceptTransfer()
    await expect(card.getByRole('status')).toHaveText('传输失败')
    await expect(restore).toHaveText('还原')
    const retry = card.getByRole('button', { name: '重新分享当前视频' })
    await expect(retry).toBeVisible()
    const quickShare = page.getByRole('button', { name: /^分享给第二天/ })
    await expect(quickShare).toBeHidden()
    await expect(card).toBeInViewport({ ratio: 1 })
    await page.screenshot({
      path: testInfo.outputPath('failed.png'),
      scale: 'css',
    })
    await restore.tap()
    await expect(expand).toHaveText('放大')
    await expect(quickShare).toBeVisible()
    await page.getByRole('button', { name: /查看分享/ }).tap()
    await expect(card).toBeFocused()
    await expect(card).toBeInViewport({ ratio: 1 })
    await retry.tap()
    await expect(cards).toHaveCount(2)
    await expect(cards.last()).toBeInViewport({ ratio: 1 })
    await expect(cards.last().getByRole('status')).toHaveText('等待对方接受')
    await page.setViewportSize({ width: 320, height: 568 })
    await expect(cards.last()).toBeInViewport({ ratio: 1 })
    await cards.last().getByRole('button', { name: '取消传输' }).tap()
    await expect(cards.last().getByRole('status')).toHaveText('分享已取消')
    await expect(page.locator('video')).toBeInViewport({ ratio: 1 })
    await expect(expand).toBeVisible()
  } finally {
    await guest.page.close()
  }
})

test('缩短手机视口后，输入框仍在可操作的安全区域', async ({ page }) => {
  await new RoomHelper(page).createRoom('手机成员')
  await page.getByRole('button', { name: '聊天', exact: true }).tap()
  const input = page
    .getByPlaceholder('聊天，或粘贴链接推荐视频')
    .filter({ visible: true })
  const size = devices['Pixel 5'].viewport
  for (const { width, height } of [
    size,
    { width: size.width, height: size.height - 250 },
    { width: 320, height: 270 },
  ]) {
    await page.setViewportSize({ width, height })
    await expect(
      page.getByRole('complementary', { name: '房间面板' }),
    ).toBeInViewport()
    await expect(input).toBeInViewport({ ratio: 1 })
    const box = await input.boundingBox()
    expect(box).not.toBeNull()
    expectMaxPx(box!.y + box!.height, height - 10)
  }
})

test('连续发送消息后最新消息和输入框仍可见', async ({ page }, testInfo) => {
  await new RoomHelper(page).createRoom('手机成员')
  await page.getByRole('button', { name: '聊天', exact: true }).tap()
  const input = page
    .getByPlaceholder('聊天，或粘贴链接推荐视频')
    .filter({ visible: true })
  for (let i = 1; i <= 15; i++) {
    await input.fill(`消息 ${i}`)
    await input.press('Enter')
    // 消息可能先显示，输入框收到发送确认后才会清空。
    await expect(input).toHaveValue('')
    await expect(
      page.getByText(`消息 ${i}`, { exact: true }).filter({ visible: true }),
    ).toBeInViewport()
  }
  await expect(input).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('mobile-messages.png') })
  await testInfo.attach('mobile-messages', {
    path: testInfo.outputPath('mobile-messages.png'),
    contentType: 'image/png',
  })
})

test('竖持平板播放本地横片，拒绝方向锁后保留全屏、暂停位置和退出按钮', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  const host = new RoomHelper(page)
  await host.createRoom('房主用户')
  const calls = await page.evaluateHandle(() => {
    const events: string[] = []
    screen.orientation.lock = async direction => {
      events.push(direction)
      throw new DOMException('Blocked', 'SecurityError')
    }
    screen.orientation.unlock = () => events.push('unlock')
    return events
  })
  await host.injectVideoFile('e2e/test-assets/small-video.mp4')
  const video = page.locator('video')
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 4
  })
  await expect(video).toHaveJSProperty('seeking', false)
  const enter = page.getByRole('button', { name: '全屏', exact: true })
  await enter.tap()
  await expect.poll(() => calls.jsonValue()).toEqual(['landscape'])
  await expect(page.locator('.cinema-player:fullscreen')).toBeVisible()
  await page.getByRole('button', { name: '退出全屏' }).tap()
  await expect(enter).toBeInViewport()
  expect(await calls.jsonValue()).toEqual(['landscape'])
  await expect(video).toHaveJSProperty('paused', true)
  await expect(video).toHaveJSProperty('currentTime', 4)
})

test('竖片播放时上拉放大聊天区，能翻阅历史，下拉还原同一视频与草稿', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const host = new RoomHelper(page)
  await host.createRoom('手机房主')
  await host.injectVideoFile('e2e/test-assets/portrait.mp4')
  const video = page.locator('video')
  const element = await video.elementHandle()
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 4
  })
  const log = page.getByRole('log')
  const draft = page.getByLabel('聊天消息')
  const expand = page.getByRole('button', { name: '放大聊天区' })
  const restore = page.getByRole('button', { name: '还原播放区' })
  const header = page.locator('.panel-head')
  const height = () => log.evaluate(el => el.clientHeight)
  const bottomGap = () =>
    log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)
  await expect.poll(height).toBeGreaterThan(120)
  await expect(expand).toBeInViewport({ ratio: 1 })
  for (let i = 1; i <= 12; i++) {
    await draft.fill('看电影 ' + i)
    await draft.press('Enter')
    await expect(draft).toHaveValue('')
    await expect(log.getByText('看电影 ' + i, { exact: true })).toBeInViewport({
      ratio: 1,
    })
  }
  await draft.fill('保留我的草稿')
  await expand.tap()
  await page.setViewportSize({ width: 320, height: 480 })
  await expect(draft).toBeInViewport({ ratio: 1 })
  await expect.poll(height).toBeGreaterThan(250)
  await expect.poll(bottomGap).toBeLessThanOrEqual(2)
  await restore.tap()
  await expect(video).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 390, height: 844 })
  await expand.tap()
  await page.getByRole('button', { name: '全屏', exact: true }).tap()
  await expect(
    page.locator('.cinema-player[data-page-fullscreen="true"]'),
  ).toBeVisible()
  await expect(draft).toBeHidden()
  await expect(video).toBeInViewport({ ratio: 1 })
  expect((await video.boundingBox())!.height).toBeCloseTo(844, 3)
  await page.getByRole('button', { name: '退出全屏' }).tap()
  await expect(restore).toBeInViewport()
  await restore.tap()
  await expect(expand).toBeVisible()
  await expect.poll(bottomGap).toBeLessThanOrEqual(2)
  await swipe(page, log, -90)
  await expect(restore).toBeVisible()
  await expect.poll(height).toBeGreaterThan(365)
  await expect(draft).toBeInViewport({ ratio: 1 })
  const bottom = await log.evaluate(el => el.scrollTop)
  expect(bottom).toBeGreaterThan(0)
  // Let the browser finish the inertial scroll before tapping other controls.
  const scrolled = page.evaluate(
    () =>
      new Promise<void>(resolve =>
        document
          .querySelector('[role="log"]')!
          .addEventListener('scrollend', () => resolve(), { once: true }),
      ),
  )
  await swipe(page, log, 145)
  await scrolled
  await expect
    .poll(() => log.evaluate(el => el.scrollTop))
    .toBeLessThan(bottom - 50)
  await expect(restore).toBeVisible()
  await swipe(page, header, 95)
  await expect(expand).toBeVisible()
  await expect.poll(bottomGap).toBeGreaterThan(48)
  await swipe(page, header, -26)
  await expect(expand).toBeVisible()
  await swipe(page, header, -90)
  await expect(restore).toBeVisible()
  // Keyboard reversal doesn't require the 180ms animation to finish.
  await restore.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(restore).toBeFocused()
  await expect(draft).toHaveValue('保留我的草稿')
  await expect(video).toHaveJSProperty('currentTime', 4)
  expect(await element.evaluate(el => el.isConnected)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(restore).toBeHidden()
  await expect(draft).toBeInViewport({ ratio: 1 })
})

test('手机房主发布字幕时不遮挡输入框，进入全屏后不遮挡进度条', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const host = new RoomHelper(page)
  await host.createRoom('房主')
  await host.injectVideoFile('e2e/test-assets/portrait.mp4')
  const draft = page.getByLabel('聊天消息')
  await draft.fill('这条消息还没写完')
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  const notice = page.getByText('字幕已发布', { exact: true })
  await expect(notice).toBeVisible()
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('这条消息还没写完')
  const bottom = () =>
    notice.evaluate(el => el.parentElement!.getBoundingClientRect().bottom)
  expectMaxPx(await bottom(), (await draft.boundingBox())!.y)
  await page.getByRole('button', { name: '全屏', exact: true }).tap()
  await expect(page.getByRole('button', { name: '退出全屏' })).toBeVisible()
  await expect(notice).toBeVisible()
  expectMaxPx(
    await bottom(),
    (await page.getByLabel('播放进度').boundingBox())!.y,
  )
  await page.getByRole('button', { name: '退出全屏' }).tap()
  await page.setViewportSize({ width: 320, height: 270 })
  const fullscreen = page.getByRole('button', { name: '全屏', exact: true })
  await expect(fullscreen).toBeInViewport({ ratio: 1 })
  await fullscreen.tap({ trial: true })
  const frame = (await page.locator('video').boundingBox())!
  const controls = (await page
    .getByRole('group', { name: '播放控制' })
    .boundingBox())!
  expectMinPx(frame.height, 44)
  expectMaxPx(frame.x + frame.width, controls.x)
  await expect(draft).toHaveValue('这条消息还没写完')
})

test('手机成员待授权时，极短屏仍能点到播放、静音、全屏和追赶', async ({
  browser,
  page,
}) => {
  const host = await RoomHelper.open(browser)
  await host.page.setViewportSize({ width: 1366, height: 768 })
  const member = new RoomHelper(page)
  const { url } = await host.createRoom('房主')
  await member.joinRoom(url, '成员', true)
  for (const peer of [host, member])
    await peer.injectVideoFile('e2e/test-assets/portrait.mp4')
  await expect(host.page.getByText('2/2 可播放')).toBeVisible()
  const draft = page.getByLabel('聊天消息')
  const log = page.getByRole('log')
  for (let i = 1; i <= 10; i++) {
    await draft.fill('讨论 ' + i)
    await draft.press('Enter')
    await expect(draft).toHaveValue('')
  }
  await expect(log.getByText('讨论 10', { exact: true })).toBeInViewport()
  await draft.fill('保留草稿')
  await log.evaluate(el => {
    el.scrollTop = 0
  })
  const first = log.getByText('讨论 1', { exact: true })
  await expect(first).toBeInViewport()
  const box = await draft.boundingBox()
  const frame = await page.locator('video').boundingBox()
  await page.locator('video').evaluate((el: HTMLVideoElement) => {
    el.play = () =>
      Promise.reject(new DOMException('Policy', 'NotAllowedError'))
  })
  await host.page.locator('video').evaluate((el: HTMLVideoElement) => el.play())
  const allow = page.getByRole('button', { name: '点击播放并追赶' })
  await expect(allow).toBeVisible()
  const checkLayout = async () => {
    await expect(draft).toBeFocused()
    await expect(draft).toHaveValue('保留草稿')
    await expect(first).toBeInViewport()
    expect(await draft.boundingBox()).toEqual(nearBox(box))
    expect(await page.locator('video').boundingBox()).toEqual(nearBox(frame))
  }
  await checkLayout()
  await host.page
    .locator('video')
    .evaluate((el: HTMLVideoElement) => el.pause())
  await expect(allow).toBeHidden()
  await checkLayout()
  await host.page.locator('video').evaluate((el: HTMLVideoElement) => el.play())
  await expect(allow).toBeVisible()
  for (const size of [
    { width: 320, height: 480 },
    { width: 320, height: 270 },
  ]) {
    await page.setViewportSize(size)
    for (const name of ['播放', '静音', '全屏', '点击播放并追赶']) {
      const button = page.getByRole('button', { name, exact: true })
      await expect(button).toBeInViewport({ ratio: 1 })
      const box = (await button.boundingBox())!
      expectMinPx(Math.min(box.width, box.height), 44, name)
      await button.tap({ trial: true })
    }
  }
  await page
    .locator('video')
    .evaluate((el: HTMLVideoElement) => Reflect.deleteProperty(el, 'play'))
  await allow.tap()
  await expect(page.locator('video')).toHaveJSProperty('paused', false)
  await expect(page.getByLabel('聊天消息')).toHaveValue('保留草稿')
  await host.page.close()
})

for (const paused of [true, false]) {
  test(`手机成员刷新并重选同一文件，保留静音和${paused ? '临时暂停' : '跟随'}`, async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const host = await RoomHelper.open(browser)
    await host.page.setViewportSize({ width: 1366, height: 768 })
    const member = new RoomHelper(page)
    const { url } = await host.createRoom('小禾')
    await member.joinRoom(url, '阿林', true)
    const file = 'e2e/test-assets/portrait.mp4'
    for (const peer of [host, member]) await peer.injectVideoFile(file)
    const video = page.locator('video')
    const draft = page.getByLabel('聊天消息')
    const hostVideo = host.page.locator('video')
    const hold = page.getByText(/临时暂停 · 点击播放/)
    await expect(host.page.getByText('2/2 可播放')).toBeVisible()
    await hostVideo.evaluate((el: HTMLVideoElement) => el.play())
    await expect(video).toHaveJSProperty('paused', false)
    await page.getByRole('button', { name: '静音', exact: true }).tap()
    if (paused) {
      await page.getByRole('button', { name: '暂停', exact: true }).tap()
      await expect(hold).toBeVisible()
    }
    await draft.fill('说到这里，我想')
    await expect(video).toHaveJSProperty('muted', true)

    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        this.dataset.firstPlay ??= this.muted ? 'muted' : 'audible'
        return play.call(this)
      }
    })
    await page.reload()
    await expect(
      page.getByRole('button', { name: '打开同一份视频' }),
    ).toBeVisible()
    await expect(draft).toHaveValue('')
    await expect(video).toHaveCount(0)
    await member.injectVideoFile(file)
    await expect(host.page.getByText('2/2 可播放')).toBeVisible()
    await expect(video).toHaveJSProperty('muted', true)
    await expect(video).toHaveJSProperty('paused', paused)
    if (paused) await expect(video).not.toHaveAttribute('data-first-play')
    await expect(hostVideo).toHaveJSProperty('paused', false)
    if (paused) {
      await expect(hold).toBeVisible()
      await page.getByRole('button', { name: '播放', exact: true }).tap()
      await expect(hold).toBeHidden()
    }
    await expect(video).toHaveJSProperty('paused', false)
    await expect(video).toHaveJSProperty('muted', true)
    await expect(video).toHaveAttribute('data-first-play', 'muted')
    await page.getByRole('button', { name: '开启声音' }).tap()
    await expect(video).toHaveJSProperty('muted', false)
    await host.page.close()
  })
}
