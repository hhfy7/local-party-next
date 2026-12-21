import { test, expect, type Page } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

test('静置后停止绘制候场，昵称让原动画接着走，密码不唤醒', async ({ page }) => {
  await page.clock.install()
  await page.emulateMedia({
    reducedMotion: 'no-preference',
    colorScheme: 'light',
  })
  await page.goto('/')
  await button(page, '房间名和密码 可选').click()
  const art = page.locator('.screening-art')
  const motions = await art.evaluateHandle(el =>
    el.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation),
  )
  expect(await motions.evaluate(items => items.length)).toBeGreaterThan(0)
  await page.clock.fastForward(17_000)
  const paused = () =>
    motions.evaluate(items => items.every(a => a.playState === 'paused'))
  await expect.poll(paused).toBe(true)
  await page.getByLabel('房间密码', { exact: true }).fill('0123')
  expect(await paused()).toBe(true)
  await page.getByLabel('你的昵称').fill('阿宁')
  await expect
    .poll(() =>
      motions.evaluate(items => items.every(a => a.playState === 'running')),
    )
    .toBe(true)
})

test('晴海与星蚀跟随本机主题，选定照片后独立切换，关闭动效保留全部入口', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  const art = page.locator('.screening-art')
  await expect(art).toHaveAttribute('data-scene', 'day')
  await page
    .locator('.lobby-still')
    .evaluate((el: HTMLImageElement) => el.decode())
  const photos = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter(r => r.name.endsWith('.webp'))
      .map(r => r.name),
  )
  expect(photos).toHaveLength(1)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(art).toHaveAttribute('data-scene', 'night')
  await button(page, '外观').click()
  await button(page, '选择山林候场画面').click()
  await button(page, '日场').click()
  await expect(art).toHaveAttribute('data-scene', 'mountains')
  await button(page, '随主题').click()
  await expect(art).toHaveAttribute('data-scene', 'day')
  await button(page, '场景动效').click()
  await page.keyboard.press('Escape')
  await expect(art).toHaveAttribute('data-motion', 'false')
  await expect(button(page, '粘贴链接')).toHaveCount(1)
  await page.getByLabel('你的昵称').fill('阿宁')
  await button(page, '创建并进入').click()
  await expect(page.locator('.empty-cinema .screening-art')).toHaveAttribute(
    'data-motion',
    'false',
  )
  await expect(button(page, '粘贴选片')).toBeEnabled()
  expect(
    await art.evaluate(el => el.getAnimations({ subtree: true }).length),
  ).toBe(0)
  await button(page, '外观').click()
  await button(page, '场景动效').click()
  await page.keyboard.press('Escape')
  await expect(art).toHaveAttribute('data-motion', 'true')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(art).toHaveAttribute('data-motion', 'false')
  expect(
    await art.evaluate(el => el.getAnimations({ subtree: true }).length),
  ).toBe(0)
})

test('昵称只牵动本地场景，密码不触发，入房后只回应真实新来的人', async ({
  page,
  browser,
}) => {
  await page.goto('/')
  await button(page, '外观').click()
  await button(page, '夜场').click()
  await page.keyboard.press('Escape')
  await button(page, '房间名和密码 可选').click()
  await page.mouse.move(1, 1)
  const sky = page.locator('.sky-lead')
  await page.getByLabel('你的昵称').fill('小林')
  await expect(sky).toHaveAttribute('style', /translate/)
  await expect(sky).not.toHaveAttribute('style', /translate/)
  const password = page.getByLabel('房间密码', { exact: true })
  await password.fill('0123')
  await button(page, '显示密码').click()
  await expect(sky).not.toHaveAttribute('style', /translate/)
  await password.fill('')
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const stage = document.querySelector<HTMLElement>(
        '.empty-cinema .screening-art',
      )
      if (!stage) return
      const entrances = document
        .getAnimations()
        .filter(animation =>
          ['scene-handoff', 'lobby-actions-in', 'room-panel-in'].includes(
            animation.id,
          ),
        )
      void Promise.all(entrances.map(a => a.finished)).then(
        () => {
          document.documentElement.dataset.opened = String(entrances.length)
        },
        () => {
          document.documentElement.dataset.opened = 'interrupted'
        },
      )
      observer.disconnect()
    })
    observer.observe(document.body, { subtree: true, childList: true })
  })
  await button(page, '创建并进入').click()
  await expect(page.locator('html')).toHaveAttribute('data-opened', '3')
  await expect(page.locator('.empty-cinema .screening-art')).toHaveAttribute(
    'data-scene',
    'night',
  )
  await expect(page.locator('.sky-companion')).toHaveCount(0)
  const friend = await RoomHelper.open(browser)
  try {
    await friend.joinRoom(page.url(), '小禾', true)
    await expect(page.locator('.sky-companion')).toHaveCount(1)
    await expect(friend.page.locator('.screening-art')).toHaveAttribute(
      'data-scene',
      'day',
    )
    await button(page, '收起房间侧栏').click()
    await page.keyboard.press('Escape')
    await expect(page.getByLabel('聊天消息')).toBeVisible()
    await expect(page.locator('.sky-companion')).toHaveCount(1)
  } finally {
    await friend.page.close()
  }
})

test('手机横竖屏和竖屏平板完整显示首个操作，键盘焦点不会陷在已关面板', async ({
  browser,
}) => {
  const page = await browser.newPage({ hasTouch: true })
  try {
    await page.goto('/')
    const field = page.getByLabel('你的昵称')
    await field.fill('小希')
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [600, 960],
      [768, 1024],
      [844, 390],
      [667, 375],
      [568, 320],
    ] as const) {
      await page.setViewportSize({ width, height })
      const screen = await page.locator('.entry-art').boundingBox()
      const form = await page.locator('.home-form').boundingBox()
      if (width < height)
        expect(form!.y).toBeGreaterThanOrEqual(screen!.y + screen!.height - 1)
      else expect(form!.x).toBeGreaterThanOrEqual(screen!.x + screen!.width - 1)
      await expect(button(page, '创建并进入')).toBeInViewport({ ratio: 1 })
      await expect(button(page, '粘贴链接')).toHaveCount(1)
      await expect(
        page
          .getByText('可粘贴哔哩哔哩、YouTube 等平台的视频链接', {
            exact: true,
          })
          .filter({ visible: true }),
      ).toBeInViewport({ ratio: 1 })
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBe(0)
      expect(
        await page.evaluate(
          () => document.documentElement.scrollHeight - innerHeight,
        ),
      ).toBeLessThanOrEqual(1)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    const notice = button(page, '入房后会自动上报什么？')
    await notice.tap()
    await expect(button(page, '关闭')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(notice).toBeFocused()
    await notice.press('Enter')
    await expect(button(page, '关闭')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(notice).toBeFocused()
    await expect(page.locator('dialog')).toHaveCount(0)
    await expect(field).toHaveValue('小希')
  } finally {
    await page.close()
  }
})

test('窄屏复制邀请，提示留在顶栏且不遮标志，按钮位置保持不变', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByLabel('你的昵称').fill('小林')
  await button(page, '房间名和密码 可选').click()
  await page.getByLabel('房间密码', { exact: true }).fill('0123')
  await button(page, '创建并进入').click()
  const invite = button(page, '邀请朋友')
  await expect(invite).toBeEnabled()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  for (const [width, height] of [
    [320, 270],
    [390, 844],
    [600, 960],
    [667, 375],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.mouse.move(0, 0)
    const before = await invite.boundingBox()
    await invite.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const result = page.getByText('已复制免密邀请链接（3 分钟有效）')
    await expect(result).toBeVisible()
    const message = await result.boundingBox()
    const logo = await page.locator('.room-brand').boundingBox()
    const header = await page.locator('.room-header').boundingBox()
    expect(message!.x).toBeGreaterThanOrEqual(logo!.x + logo!.width)
    expect(message!.y).toBeGreaterThanOrEqual(header!.y)
    expect(message!.y + message!.height).toBeLessThanOrEqual(
      header!.y + header!.height,
    )
    expect(await invite.boundingBox()).toEqual(before)
  }
})

test('星蚀保留最近四次落点，星尾沿实际飞行轨迹淡出，昵称聚焦不发射流星', async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  const picture = page.locator('.entry-art')
  const nick = page.getByLabel('你的昵称')
  await nick.focus()
  await expect(picture.locator('.sky-pulse')).toHaveCount(1)
  await expect(picture.locator('.sky-trail')).toHaveCount(0)
  await nick.fill('小林')
  const lead = picture.locator('.sky-lead')
  const first = await lead.getAttribute('style')
  await nick.fill('小林在这里')
  expect(await lead.getAttribute('style')).not.toBe(first)
  await nick.fill('小林')
  expect(await lead.getAttribute('style')).toBe(first)
  const points = await picture.evaluate(el => {
    const box = el.getBoundingClientRect()
    for (const x of [0.7, 0.5, 0.6, 0.4, 0.15])
      el.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          clientX: box.x + x * box.width,
          clientY: box.y + 60,
        }),
      )
    return [...el.querySelectorAll<HTMLElement>('.sky-burst')].map(node =>
      Math.round(parseFloat(node.style.left)),
    )
  })
  expect(points).toEqual([50, 60, 40, 15])
  await expect(picture.locator('.sky-trail')).toHaveCount(4)
  await expect
    .poll(() =>
      picture
        .locator('.sky-trace')
        .evaluateAll(
          nodes =>
            new Set(
              nodes.map(node => Math.round(node.getBoundingClientRect().x)),
            ).size,
        ),
    )
    .toBeGreaterThan(1)
  await expect(picture.locator('.sky-burst')).toHaveCount(0)
  await expect(lead).not.toHaveAttribute('style', /translate/)
  await expect(picture.locator('.sky-trace')).toHaveCount(0)
})

test('夜场轻点一次只在本机回应，减少动效和强制颜色保留创建与邀请入口', async ({
  browser,
}) => {
  const page = await browser.newPage({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
  })
  try {
    await page.goto('/')
    const picture = page.locator('.entry-art')
    await picture.waitFor()
    await page.evaluate(() => {
      const run = Element.prototype.animate
      document.documentElement.dataset.taps = '0'
      Element.prototype.animate = function (...args) {
        const html = document.documentElement
        if (this.matches('.sky-trail,.sky-pulse'))
          html.dataset.taps = String(Number(html.dataset.taps) + 1)
        return run.apply(this, args)
      }
    })
    await picture.tap({ position: { x: 60, y: 60 } })
    await expect(page.locator('html')).toHaveAttribute('data-taps', '2')
    await expect(page.getByLabel('你的昵称')).toHaveValue('')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await picture.tap({ position: { x: 100, y: 58 } })
    await expect(page.locator('html')).toHaveAttribute('data-taps', '2')
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
    await expect(page.locator('.screening-art')).toBeHidden()
    await page.getByLabel('你的昵称').fill('青山')
    await button(page, '创建并进入').tap()
    await expect(button(page, '粘贴选片')).toBeInViewport()
    await expect(page.locator('.room-header .invite-icon')).toBeInViewport()
    await expect(page.getByLabel('聊天消息')).toBeInViewport()
  } finally {
    await page.close()
  }
})

test('点邀请直接复制纯网址，外部打开进入同场，聊天草稿不变', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('小林')
  const field = page.getByLabel('聊天消息')
  await field.fill('未发草稿')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await button(page, '邀请朋友').click()
  await expect(page.getByText('已复制房间链接')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(field).toHaveValue('未发草稿')
  const clipboard = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    return { types: item!.types, link: await navigator.clipboard.readText() }
  })
  expect(clipboard).toEqual({ types: ['text/plain'], link: url })
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  try {
    await guest.goto(clipboard.link)
    await expect(guest).toHaveURL(url)
    await expect(guest.getByText('你已打开一条放映邀请')).toBeVisible()
    await guest.getByLabel('你的昵称').fill('阿禾')
    await button(guest, '进入房间').click()
    await expect(button(guest, '邀请朋友')).toBeEnabled()
    await field.fill(url + '#token=private')
    await expect(button(page, '发送消息')).toBeDisabled()
    await field.fill(url)
    await button(page, '发送消息').click()
    const log = guest.getByRole('log')
    await expect(log.getByText(url, { exact: true })).toBeVisible()
    await expect(log.locator('a, button')).toHaveCount(0)
    const stale = new URL(url)
    stale.searchParams.set('session', '0'.repeat(20))
    await guest.goto(stale.href)
    await expect(guest.getByText('原场次已结束')).toBeVisible()
    await expect(guest).toHaveURL('/')
  } finally {
    await guest.close()
  }
})

test('剪贴板不可用时，手机在顶栏选中链接，退出后可继续聊天', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const { url } = await new RoomHelper(page).createRoom('小林')
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  )
  const invite = button(page, '邀请朋友')
  await invite.click()
  const field = page.getByRole('textbox', { name: /手动复制房间链接/ })
  await expect(field).toHaveValue(url)
  await expect(field).toBeFocused()
  await expect(field).toHaveJSProperty('selectionEnd', url.length)
  await expect(field).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await field.boundingBox())!.width).toBeGreaterThan(75)
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBe(true)
  await field.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(invite).toBeFocused()
  await page.getByLabel('聊天消息').fill('继续聊')
})

for (const day of [true, false]) {
  test.describe(day ? '电脑' : '触屏', () => {
    test.use({ hasTouch: !day })
    test(
      day
        ? '晴海伙伴飞近后随行，静置停在原处'
        : '手机夜场双星会合后随行，减少动效直接停下',
      async ({ page, browser }) => {
        if (day) await page.clock.install()
        await page.setViewportSize(
          day ? { width: 1440, height: 900 } : { width: 390, height: 844 },
        )
        await page.emulateMedia({
          colorScheme: day ? 'light' : 'dark',
          reducedMotion: 'no-preference',
        })
        const { url } = await new RoomHelper(page).createRoom('小林')
        const art = page.locator('.empty-cinema .screening-art')
        const observation = await art.evaluateHandle(el => {
          const flight = { mid: 0, finished: false }
          const observer = new MutationObserver(() => {
            const companion = el.querySelector('.sky-companion')
            const animation = companion
              ?.getAnimations()
              .find(a => a.id === 'companion-arrival')
            if (!companion || !animation) return
            observer.disconnect()
            const measure = () => {
              if (animation.playState !== 'running') return
              const progress = animation.effect?.getComputedTiming().progress
              if (progress && progress > 0.12 && progress < 0.75) {
                const x = new DOMMatrix(getComputedStyle(companion).transform)
                  .m41
                flight.mid = Math.max(flight.mid, x / el.clientWidth)
              }
              requestAnimationFrame(measure)
            }
            requestAnimationFrame(measure)
            animation.addEventListener('finish', () => {
              flight.finished = true
            })
          })
          observer.observe(el, { childList: true, subtree: true })
          return flight
        })
        const friend = await RoomHelper.open(browser)
        try {
          await friend.joinRoom(url, '小禾', true)
          await expect
            .poll(() => observation.evaluate(f => f.finished))
            .toBe(true)
          expect(await observation.evaluate(f => f.mid)).toBeGreaterThan(0.06)
          const relativePositions = () =>
            art.evaluate(el => {
              const x = (q: string) => {
                const rect = el.querySelector(q)!.getBoundingClientRect()
                return (
                  (rect.left +
                    rect.width / 2 -
                    el.getBoundingClientRect().left) /
                  el.clientWidth
                )
              }
              const lead = x('.sky-flock > .sky-sprite')
              const companion = x('.sky-companion .sky-sprite')
              return { lead, companion, distance: Math.abs(lead - companion) }
            })
          const joined = await relativePositions()
          expect(joined.distance).toBeLessThan(0.15)
          const box = await art.boundingBox()
          if (day) {
            await page.mouse.move(
              box!.x + box!.width * 0.77,
              box!.y + box!.height * 0.25,
            )
            await expect(page.locator('.beacon span')).toHaveAttribute(
              'style',
              /rotate/,
            )
          } else {
            // Click on the empty top edge of the scene away from the selection buttons.
            await page.touchscreen.tap(
              box!.x + box!.width * 0.77,
              box!.y + box!.height * 0.22,
            )
          }
          await expect
            .poll(async () => {
              const next = await relativePositions()
              return (
                next.lead > joined.lead + 0.2 &&
                next.companion > joined.companion + 0.15 &&
                next.distance < 0.15
              )
            })
            .toBe(true)
          if (day) {
            await page.clock.fastForward(17_000)
            await expect
              .poll(() =>
                art.evaluate(el =>
                  el
                    .getAnimations({ subtree: true })
                    .every(a => a.playState === 'paused'),
                ),
              )
              .toBe(true)
          } else {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            await expect(art).toHaveAttribute('data-motion', 'false')
            expect(
              await art.evaluate(
                el => el.getAnimations({ subtree: true }).length,
              ),
            ).toBe(0)
          }
        } finally {
          await friend.page.close()
        }
      },
    )
  })
}
