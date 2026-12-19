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
      document.documentElement.dataset.opened = String(
        stage
          .getAnimations()
          .some(animation => animation.id === 'scene-handoff'),
      )
      observer.disconnect()
    })
    observer.observe(document.body, { subtree: true, childList: true })
  })
  await button(page, '创建并进入').click()
  await expect(page.locator('html')).toHaveAttribute('data-opened', 'true')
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

test('窄屏和横屏查看完整邀请卡片，复制后提示不遮控件，关闭回到原位', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByLabel('你的昵称').fill('小林')
  await button(page, '房间名和密码 可选').click()
  await page.getByLabel('房间密码', { exact: true }).fill('0123')
  await button(page, '创建并进入').click()
  const invite = button(page, '邀请朋友')
  await expect(invite).toBeEnabled()
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {}
  })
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
    const dialog = page.getByRole('dialog', { name: '邀请朋友' })
    await expect(dialog.getByText('来一起看电影吧')).toBeVisible()
    await expect(
      dialog.getByRole('img', { name: '晴海与灯塔' }),
    ).toHaveJSProperty('naturalWidth', 1200)
    await button(page, '复制链接').click()
    await expect(dialog.getByText('已复制免密邀请链接')).toBeVisible()
    expect(
      await dialog.evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
    for (const name of ['复制链接', '复制卡片', '填入本房聊天', '关闭邀请']) {
      const action = button(page, name)
      await action.scrollIntoViewIfNeeded()
      await expect(action).toBeInViewport()
      await action.click({ trial: true })
    }
    await button(page, '关闭邀请').click()
    await expect(invite).toBeFocused()
    expect(await invite.boundingBox()).toEqual(before)
  }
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

test('图文邀请与纯链接指向同一场，房内填入保留草稿、允许仅发文字，跨房须主动确认', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('小林')
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  try {
    await guest.goto(url)
    await expect(guest.getByText('你已打开一条放映邀请')).toBeVisible()
    await guest.getByLabel('你的昵称').fill('阿禾')
    await button(guest, '进入房间').click()
    await expect(button(guest, '邀请朋友')).toBeEnabled()
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await button(page, '邀请朋友').click()
    await button(page, '复制卡片').click()
    await expect(page.getByText('已复制图文邀请')).toBeVisible()
    const clipboard = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read()
      const html = await (await item!.getType('text/html')).text()
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return {
        text: await (await item!.getType('text/plain')).text(),
        link: doc.querySelector('a')?.href,
        cover: doc.querySelector('img')?.src,
      }
    })
    expect(clipboard).toEqual({
      text: url,
      link: url,
      cover: new URL('/invite.jpg', url).href,
    })
    await button(page, '填入本房聊天').click()
    const field = page.getByLabel('聊天消息')
    await expect(field).toHaveValue(url)
    await expect(field).toBeFocused()
    await expect(page.getByRole('log').getByText('已在这个房间')).toHaveCount(0)
    await button(page, '发送邀请').click()
    await expect(guest.getByRole('log').getByText('已在这个房间')).toBeVisible()
    await field.fill('未发草稿')
    await button(page, '邀请朋友').click()
    await button(page, '填入本房聊天').click()
    await expect(field).toHaveValue('未发草稿')
    await field.fill(url + '#token=private')
    await expect(button(page, '发送消息')).toBeDisabled()
    await field.fill(url)
    await button(page, '仅发文字').click()
    await button(page, '发送消息').click()
    await expect(
      guest.getByRole('log').getByText(url, { exact: true }),
    ).toBeVisible()
    const other = new URL(url)
    other.pathname =
      '/room/' + (other.pathname.endsWith('B2345') ? 'B2346' : 'B2345')
    await field.fill(other.href)
    await button(page, '发送邀请').click()
    await button(guest, '查看邀请').tap()
    const dialog = guest.getByRole('dialog', { name: '放映邀请' })
    await expect(
      dialog.getByRole('link', { name: '打开邀请' }),
    ).toHaveAttribute('href', other.href)
    await dialog.getByRole('button', { name: '取消' }).tap()
    await expect(guest).toHaveURL(url)
    await expect(button(guest, '查看邀请')).toBeFocused()
    other.pathname = new URL(url).pathname
    other.searchParams.set('session', '0'.repeat(20))
    await guest.goto(other.href)
    await expect(guest.getByText('原场次已结束')).toBeVisible()
    await expect(guest).toHaveURL('/')
  } finally {
    await guest.close()
  }
})
