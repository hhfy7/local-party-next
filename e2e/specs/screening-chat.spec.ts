import { nearBox } from '../fixtures/layout'
import { expect, test, type Page } from '@playwright/test'
import {
  cards,
  cdn,
  link,
  offline,
  peerPage,
  recommend,
  serveRange,
  serveVideo,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

async function observeMotion(page: Page) {
  await page.addInitScript(() => {
    const motion = { arrivals: 0, covers: 0, landed: 0, cancelled: 0, fades: 0 }
    Object.defineProperty(window, '__chatMotion', { value: motion })
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (this.matches('[data-message-id]')) motion.arrivals++
      if (animation.id === 'lobby-to-film')
        animation.addEventListener('finish', () => motion.fades++)
      if (animation.id === 'cover-to-stage') {
        motion.covers++
        // A decoder can report intrinsic dimensions as soon as the transition
        // starts, even if the viewport hasn't moved. Exercise this ordering
        // independently of the speed of the test machine.
        queueMicrotask(() =>
          document.querySelector('video')?.dispatchEvent(new Event('resize')),
        )
        void animation.finished.then(
          () => motion.landed++,
          () => motion.cancelled++,
        )
      }
      return animation
    }
    document.addEventListener('animationstart', e => {
      if (e.target instanceof Element && e.target.matches('[data-message-id]'))
        motion.arrivals++
    })
  })
}

const motion = (page: Page) =>
  page.evaluate(
    () =>
      Reflect.get(window, '__chatMotion') as {
        arrivals: number
        covers: number
        landed: number
        cancelled: number
        fades: number
      },
  )

test.beforeEach(async ({ page }) => {
  await offline(page)
  await observeMotion(page)
})

for (const touch of [false, true]) {
  test.describe(touch ? '手机减少动效' : '桌面', () => {
    test.use({
      viewport: touch
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      hasTouch: touch,
      reducedMotion: touch ? 'reduce' : 'no-preference',
    })

    test('连点取消清聊不会误播或唤起输入框，仍可立即用键盘操作', async ({
      page,
    }) => {
      const room = new RoomHelper(page)
      await room.createRoom('房主')
      await room.injectVideoFile('e2e/test-assets/small-video.mp4')
      const draft = page.getByLabel('聊天消息')
      await draft.fill('已经发送')
      await draft.press('Enter')
      await expect(draft).toHaveValue('')
      await draft.fill('未发草稿')
      const clear = page.getByRole('button', { name: '清空聊天记录' })
      await clear.click()
      const cancel = page.getByRole('button', { name: '取消', exact: true })
      await expect(cancel).toBeFocused()
      // The second physical press lands where the first button just disappeared.
      if (touch) {
        const box = (await cancel.boundingBox())!
        const tap = () =>
          page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
        await tap()
        await tap()
      } else await cancel.dblclick({ delay: 25 })
      await expect(clear).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(cancel).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(clear).toBeFocused()
      await expect(draft).toHaveValue('未发草稿')
      await expect(page.getByRole('log').getByText('已经发送')).toBeVisible()
      // A single click on the picture isn't applied until the 300ms double-click window ends.
      await page.waitForTimeout(350)
      await expect(page.locator('video')).toHaveJSProperty('paused', true)
    })
  })
}

test('极短屏保留分 P 链接原文，发送范围、精简地址和操作同时可见', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await new RoomHelper(page).createRoom('房主用户')
  await page.setViewportSize({ width: 320, height: 270 })
  const field = page.getByLabel('聊天消息')
  const longLink = link + '/?from=' + 'a'.repeat(200) + '&p=2'
  await field.fill(longLink)
  await expect(page.getByRole('button', { name: '发送推荐' })).toHaveText(
    '推荐',
  )
  const toggle = page.getByRole('button', { name: '仅发文字' })
  for (const target of [
    field,
    toggle,
    page.getByText('推荐给大家 · 不会自动播放'),
    page.getByText('将发送精简链接 ' + link + '/?p=2'),
    page.getByRole('button', { name: '发送推荐' }),
  ])
    await expect(target).toBeInViewport({ ratio: 0.99 })
  expect(
    await page
      .locator('.chat-note')
      .evaluate(node =>
        Math.max(
          node.scrollWidth - node.clientWidth,
          node.scrollHeight - node.clientHeight,
        ),
      ),
  ).toBeLessThanOrEqual(1)
  await toggle.click()
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(longLink)
  await expect(page.getByRole('button', { name: '改为推荐' })).toBeInViewport({
    ratio: 1,
  })
  await expect(page.getByRole('button', { name: '发送消息' })).toBeInViewport({
    ratio: 1,
  })
  await expect(cards(page)).toHaveCount(0)
})

test('仅可见的新消息入场，收起、切换成员、减少动效和恢复历史均不重播', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    await new RoomHelper(guest).joinRoom(url, '小林')
    const draft = page.getByLabel('聊天消息')
    await draft.fill('还在想')
    const send = async (content: string) => {
      const field = guest.getByLabel('聊天消息')
      await field.fill(content)
      await field.press('Enter')
      await expect(page.locator('[role="log"]')).toContainText(content)
    }
    await send('第一句')
    await expect
      .poll(() => motion(page))
      .toMatchObject({ arrivals: 1, covers: 0 })
    await page.getByRole('button', { name: '收起房间侧栏' }).click()
    await send('收起时收到')
    await page.keyboard.press('Escape')
    await expect(draft).toBeInViewport()
    await page.setViewportSize({ width: 390, height: 844 })
    const members = page.getByRole('button', { name: /^成员 ·/ })
    await members.click()
    await send('成员页收到')
    await page.getByRole('button', { name: /^聊天/ }).click()
    await expect(draft).toHaveValue('还在想')
    expect((await motion(page)).arrivals).toBe(1)
    await send('回来后收到')
    await expect.poll(async () => (await motion(page)).arrivals).toBe(2)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await send('减少动效')
    expect((await motion(page)).arrivals).toBe(2)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.reload()
    await expect(page.getByRole('log')).toContainText('减少动效')
    expect((await motion(page)).arrivals).toBe(0)
  } finally {
    await guest.close()
  }
})

test('同一分集的公开推荐在两端衔接，重复推荐不推断来源，换片确认不抢走滚动位置', async ({
  page,
  browser,
}) => {
  await serveVideo(page)
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  try {
    await serveVideo(guest)
    await observeMotion(guest)
    await new RoomHelper(guest).joinRoom(url, '小林', true)
    const second = link + '/?p=2'
    await recommend(guest, second)
    const firstCard = cards(page).first()
    for (const reader of [page, guest]) {
      const cover = cards(reader).locator('img')
      await expect(cover).toBeInViewport({ ratio: 0.9 })
      await cover.evaluate((img: HTMLImageElement) => img.decode())
    }
    await firstCard.getByRole('button', { name: '选这部' }).click()
    await expect(firstCard).toContainText('已在房间')
    await expect(cards(guest)).toContainText('本场已选中')
    for (const reader of [page, guest]) {
      await expect
        .poll(() => motion(reader))
        .toMatchObject({
          covers: 1,
          landed: 1,
          fades: 1,
          cancelled: 0,
        })
      await expect(reader.locator('.cover-transition')).toHaveCount(0)
      await expect(reader.locator('video')).toHaveAttribute(
        'src',
        /\.com\/102\//,
      )
    }
    await page
      .locator('video')
      .evaluate((video: HTMLVideoElement) => video.play())
    await recommend(guest, link)
    await recommend(page, link)
    for (const reader of [page, guest]) {
      await expect(cards(reader).first()).toContainText('本场正在看')
      await expect(cards(reader).filter({ hasText: '本场正在看' })).toHaveCount(
        1,
      )
    }
    const last = cards(page).last()
    await last.getByRole('button', { name: '换片' }).click()
    const cancel = last.getByRole('button', { name: '取消' })
    await expect(cancel).toBeFocused()
    const before = await cancel.boundingBox()
    const guestField = guest.getByLabel('聊天消息')
    await guestField.fill('我再想想')
    await guestField.press('Enter')
    await expect(page.getByRole('log')).toContainText('我再想想')
    expect(await cancel.boundingBox()).toEqual(nearBox(before))
    await page.keyboard.press('Escape')
    await expect(last.getByRole('button', { name: '换片' })).toBeFocused()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await last.getByRole('button', { name: '换片' }).click()
    await last.getByRole('button', { name: '确认换片' }).click()
    await expect(cards(guest).filter({ hasText: '本场已选中' })).toHaveCount(2)
    await expect(cards(guest).first()).not.toContainText('本场')
    for (const reader of [page, guest]) {
      await expect(reader.locator('video')).toHaveAttribute(
        'src',
        /\.com\/101\//,
      )
      await expect(reader.locator('video')).toHaveJSProperty('paused', true)
      expect((await motion(reader)).covers).toBe(1)
    }
  } finally {
    await guest.close()
  }
})

async function holdFirstFrame(page: Page) {
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  await page.route(cdn, async route => {
    await gate
    await serveRange(route)
  })
  return release
}

for (const until of ['首帧揭幕', '开启减少动效', '页面隐藏']) {
  test(
    '片源慢于封面时保留暗下来的海报，' + until + '后清理',
    async ({ page }) => {
      const release = await holdFirstFrame(page)
      const poster = page.locator('.curtain-art canvas')
      try {
        await new RoomHelper(page).createRoom('小林')
        await recommend(page, link)
        await cards(page)
          .locator('img')
          .evaluate((img: HTMLImageElement) => img.decode())
        await cards(page).getByRole('button', { name: '选这部' }).click()
        await expect.poll(async () => (await motion(page)).landed).toBe(1)
        await expect(page.locator('.cover-transition')).toHaveCount(0)
        await expect(poster).toHaveCount(1, { timeout: 1000 })
        const opacity = await poster.evaluate(el =>
          Number(getComputedStyle(el).opacity),
        )
        expect(opacity).toBeGreaterThan(0.2)
        expect(opacity).toBeLessThan(0.6)
        if (until === '开启减少动效') {
          await page.emulateMedia({ reducedMotion: 'reduce' })
          await expect(poster).toHaveCount(0, { timeout: 1000 })
          await page.emulateMedia({ reducedMotion: 'no-preference' })
        }
        if (until === '页面隐藏') {
          await page.evaluate(() => {
            Object.defineProperty(document, 'hidden', {
              configurable: true,
              value: true,
            })
            document.dispatchEvent(new Event('visibilitychange'))
            Reflect.deleteProperty(document, 'hidden')
            document.dispatchEvent(new Event('visibilitychange'))
          })
          await expect(poster).toHaveCount(0, { timeout: 1000 })
        }
      } finally {
        release()
      }
      await expect(page.locator('.cinema-player')).toHaveAttribute(
        'data-frame-ready',
        'true',
      )
      await expect(poster).toHaveCount(0)
    },
  )
}

test('封面展开途中仍清晰，播放操作立即撤掉转场，影片继续', async ({ page }) => {
  await serveVideo(page)
  await new RoomHelper(page).createRoom('小林')
  await recommend(page, link)
  const card = cards(page)
  const image = card.locator('img')
  await image.evaluate((img: HTMLImageElement) => img.decode())
  const start = await image.boundingBox()
  // Inspect an actual intermediate frame without racing the decoder or
  // Playwright's actionability checks against a 410 ms animation.
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (this.matches('.cover-transition canvas, .cover-projection')) {
        animation.pause()
        animation.currentTime = 150
      }
      return animation
    }
  })
  await card.getByRole('button', { name: '选这部' }).click()
  const inFlight = page.locator('.cover-transition canvas')
  const stage = page.locator('.cinema-player')
  await expect(stage).toHaveAttribute('data-frame-ready', 'true')
  const frame = await inFlight.evaluate(el => ({
    opacity: Number(getComputedStyle(el).opacity),
    width: el.getBoundingClientRect().width,
  }))
  expect(frame.opacity).toBeGreaterThan(0.7)
  expect(frame.width).toBeGreaterThan(start!.width)
  expect(frame.width).toBeLessThan((await stage.boundingBox())!.width)
  await stage.getByRole('button', { name: '播放', exact: true }).click()
  await expect(page.locator('.cover-transition,.cover-projection')).toHaveCount(
    0,
  )
  await expect
    .poll(() => motion(page))
    .toMatchObject({ cancelled: 1, landed: 0 })
  await expect(stage.locator('video')).toHaveJSProperty('paused', false)
})
