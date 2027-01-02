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

test('晴海主流星单独划过，静候后两颗小流星错开，循环时保持分组', async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  const sky = page.locator('.sky-meteor')
  await expect(sky.locator('span')).toHaveCount(3)
  const passes = await sky.evaluate(el => {
    const stars = el.querySelectorAll('span')
    const animations = el.getAnimations({ subtree: true })
    const delay = (i: number) =>
      parseFloat(getComputedStyle(stars.item(i)).animationDelay) * 1000
    const visible = (time: number) => {
      for (const animation of animations) {
        animation.pause()
        animation.currentTime = time
      }
      return Array.from(
        stars,
        star => Number(getComputedStyle(star).opacity) > 0,
      )
    }
    return [0, 20800].map(start => [
      visible(start + delay(0) + 1200),
      visible(start + 5500),
      visible(start + delay(1) + 600),
      visible(start + delay(2) + 400),
      visible(start + 16000),
    ])
  })
  for (const pass of passes) {
    expect(pass).toEqual([
      [true, false, false],
      [false, false, false],
      [false, true, false],
      [false, true, true],
      [false, false, false],
    ])
  }
})

test('晴海入夜待开关余光散去后才掠过一颗流星，减少动效时撤下', async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  const star = page.locator('.night-meteor')
  await expect(star).toHaveCount(1)
  const passes = await star.evaluate(el => {
    const animation = el.getAnimations()[0]!
    animation.pause()
    return [0, 19000].map(start =>
      [3000, 4100, 5200, 15000].map(time => {
        animation.currentTime = start + time
        return Number(getComputedStyle(el).opacity) > 0
      }),
    )
  })
  for (const pass of passes) expect(pass).toEqual([false, true, false, false])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(star).toHaveCount(0)
})

test('旧选图不再覆盖日夜切换，自动跟随和关闭动效保留全部入口', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.addInitScript(() =>
    sessionStorage.setItem('lp_lobby_scene', 'mountains'),
  )
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: '夜场模式' })
  await expect(button(page, '外观')).toHaveCount(0)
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
  await toggle.click()
  await expect(art).toHaveAttribute('data-scene', 'day')
  await toggle.click()
  await expect(art).toHaveAttribute('data-scene', 'night')
  await page.reload()
  await expect(art).toHaveAttribute('data-scene', 'night')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(art).toHaveAttribute('data-scene', 'night')
  await expect(button(page, '粘贴视频链接')).toHaveCount(1)
  await page.getByLabel('你的昵称').fill('阿宁')
  await button(page, '创建并进入').click()
  await expect(page.locator('.empty-cinema .screening-art')).toHaveAttribute(
    'data-scene',
    'night',
  )
  await button(page, '外观').click()
  await expect(page.getByRole('group', { name: '选择候场画面' })).toHaveCount(0)
  await button(page, '跟随系统').click()
  await expect(art).toHaveAttribute('data-scene', 'day')
  await button(page, '场景动效').click()
  await expect(art).toHaveAttribute('data-motion', 'false')
  await toggle.click()
  await expect(art).toHaveAttribute('data-scene', 'night')
  await expect(button(page, '跟随系统')).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await page.keyboard.press('Escape')
  await expect(button(page, '粘贴视频链接')).toBeEnabled()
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

test('日夜两景单人、结伴和离场，只有晴海的近景海鸥随问句增减', async ({
  page,
  browser,
}) => {
  await page.clock.install({ time: new Date('2026-12-21T15:00:00') })
  const { url } = await new RoomHelper(page).createRoom('阿林')
  const art = page.locator('.empty-cinema .screening-art')
  const heading = page.locator('.empty-cinema h2')
  const friend = await RoomHelper.open(browser)
  async function checkScenes(together: boolean) {
    const question = together ? '下午一起看什么？' : '下午看什么？'
    await expect(heading).toHaveText(question)
    for (const id of ['night', 'day']) {
      await button(page, '外观').click()
      await page.getByRole('switch', { name: '夜场模式' }).click()
      await page.keyboard.press('Escape')
      await expect(art).toHaveAttribute('data-scene', id)
      // Count every foreground bird, including any decorative wingmate
      // rendered outside the presence-controlled companion.
      const count = id === 'day' ? (together ? 2 : 1) : 0
      await expect(art.locator('.sky-sprite svg')).toHaveCount(count)
      await expect(art.locator('.sky-companion')).toHaveCount(
        count === 2 ? 1 : 0,
      )
      await expect(heading).toHaveText(question)
    }
  }
  try {
    await checkScenes(false)
    await friend.joinRoom(url, '小禾', true)
    await expect(art.locator('.sky-sprite svg')).toHaveCount(2)
    await checkScenes(true)
    await button(friend.page, '离开房间').click()
    await expect(art.locator('.sky-sprite svg')).toHaveCount(1)
    await checkScenes(false)
  } finally {
    await friend.page.close()
  }
})

test('晴海入夜静置后由朋友进出唤醒，同一画布接着绘制，只有房主问句变化', async ({
  page,
  browser,
}) => {
  await page.clock.install({ time: new Date('2026-12-21T20:00:00') })
  await page.goto('/')
  await page.getByRole('switch', { name: '夜场模式' }).click()
  await button(page, '房间名和密码 可选').click()
  await page.mouse.move(1, 1)
  const weather = page.locator('.scene-weather')
  await expect(weather).toBeVisible()
  await page.getByLabel('你的昵称').fill('小林')
  await expect(page.locator('.sky-lead')).toHaveCount(0)
  const password = page.getByLabel('房间密码', { exact: true })
  await password.fill('0123')
  await button(page, '显示密码').click()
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
  const heading = page.locator('.empty-cinema h2')
  const art = page.locator('.empty-cinema .screening-art')
  await expect(heading).toHaveText('今晚看什么？')
  await page.clock.fastForward(17000)
  await expect(art).toHaveAttribute('data-resting', '')
  const meteor = art.locator('.night-meteor')
  await expect(meteor).toHaveCSS('animation-play-state', 'paused')
  const snapshot = () =>
    weather.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const pick = button(page, '粘贴视频链接')
  const controls = await pick.boundingBox()
  await heading.evaluate(el => {
    el.addEventListener('transitionrun', event => {
      if ((event as TransitionEvent).propertyName === 'translate')
        el.dataset.shifted = 'yes'
    })
  })
  const original = await weather.elementHandle()
  const before = await snapshot()
  const friend = await RoomHelper.open(browser)
  try {
    await friend.joinRoom(page.url(), '小禾', true)
    await expect(page.locator('.sky-companion')).toHaveCount(0)
    await expect(heading).toHaveText('今晚一起看什么？')
    await expect(heading).toHaveAttribute('data-shifted', 'yes')
    expect(await pick.boundingBox()).toEqual(controls)
    await expect(art).not.toHaveAttribute('data-resting', '')
    await expect(meteor).toHaveCSS('animation-play-state', 'running')
    await expect.poll(async () => (await snapshot()) !== before).toBe(true)
    expect(await original!.evaluate(node => node.isConnected)).toBe(true)
    await expect(art).toHaveAttribute('data-viewers', '2')
    await page.clock.fastForward(17000)
    await expect(art).toHaveAttribute('data-resting', '')
    await expect(friend.page.locator('.empty-cinema h2')).toHaveText(
      '等待房主选片',
    )
    await expect(friend.page.locator('.screening-art')).toHaveAttribute(
      'data-scene',
      'day',
    )
    await button(page, '收起房间侧栏').click()
    await page.keyboard.press('Escape')
    await expect(page.getByLabel('聊天消息')).toBeVisible()
    await expect(page.locator('.sky-companion')).toHaveCount(0)
    await expect(heading).toHaveText('今晚一起看什么？')
    await button(friend.page, '离开房间').click()
    await expect(heading).toHaveText('今晚看什么？')
    await expect(art).toHaveAttribute('data-viewers', '1')
    await expect(art).not.toHaveAttribute('data-resting', '')
    await page.clock.fastForward(17000)
    await expect(art).toHaveAttribute('data-resting', '')
  } finally {
    await friend.page.close()
  }
})

test('手机和平板横竖屏完整显示首个操作，键盘焦点不会陷在已关面板', async ({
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
      [1024, 768],
      [1180, 820],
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
      const paste = button(page, '粘贴视频链接')
      await expect(paste).toHaveCount(1)
      await expect(paste).toBeInViewport({ ratio: 1 })
      // A wrapped last character on a landscape tablet can still fit the viewport.
      const lines = await paste.evaluate(el => {
        const range = document.createRange()
        const text = Array.from(el.childNodes).find(
          node =>
            node.nodeType === Node.TEXT_NODE &&
            node.textContent?.includes('粘贴视频链接'),
        )!
        range.selectNodeContents(text)
        return range.getClientRects().length
      })
      expect(lines).toBe(1)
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
    await button(page, '创建并进入').tap()
    const chat = page.getByRole('textbox', { name: '聊天消息' })
    for (const [width, height] of [
      [390, 844],
      [768, 1024],
      [1024, 768],
      [1180, 820],
    ] as const) {
      await page.setViewportSize({ width, height })
      await expect(chat).toBeInViewport({ ratio: 1 })
      const remaining = await chat.evaluate(input => {
        const ctx = document.createElement('canvas').getContext('2d')!
        const style = getComputedStyle(input)
        ctx.font = style.fontSize + ' ' + style.fontFamily
        const hint = input.getAttribute('placeholder')!
        const inset = [
          style.paddingLeft,
          style.paddingRight,
          style.borderLeftWidth,
          style.borderRightWidth,
        ].reduce((n, value) => n + parseFloat(value), 0)
        return (
          input.getBoundingClientRect().width -
          inset -
          ctx.measureText(hint).width
        )
      })
      expect(remaining, width + 'px 聊天输入提示').toBeGreaterThanOrEqual(0)
    }
  } finally {
    await page.close()
  }
})

test('@webkit-core 上下排布的候场打开外观，仍能看见整幅海景和选片入口', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await new RoomHelper(page).createRoom('小林')
  const stage = page.locator('.empty-cinema')
  const panel = page.locator('.appearance-panel')
  const toggle = page.getByRole('switch', { name: '夜场模式' })
  await button(page, '外观').click()
  await expect(panel).toHaveCSS('transform', 'none')
  for (const [width, height] of [
    [390, 844],
    [320, 568],
    [568, 320],
    [768, 1024],
  ] as const) {
    await page.setViewportSize({ width, height })
    const scene = await stage.boundingBox()
    const menu = await panel.boundingBox()
    expect(menu!.y).toBeGreaterThanOrEqual(scene!.y + scene!.height)
    await expect(toggle).toBeInViewport({ ratio: 1 })
  }
  await page.keyboard.press('Escape')
  await expect(button(page, '粘贴视频链接')).toBeEnabled()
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
    const result = page.getByText('免密链接已复制 请私发，限 3 分钟')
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

test('晴海保留最近四次落点，昵称响应跟随长度，光点自行回收', async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  const picture = page.locator('.entry-art')
  const nick = page.getByLabel('你的昵称')
  await nick.focus()
  await expect(picture.locator('.sky-pulse')).toHaveCount(1)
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
  await expect(picture.locator('.sky-burst')).toHaveCount(0)
  await expect(lead).not.toHaveAttribute('style', /translate/)
})

test('晴海入夜绘制在原图上，静置后停帧，昵称、悬停和点按可唤醒，密码不唤醒', async ({
  page,
}) => {
  await page.clock.install()
  await page.emulateMedia({
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  await button(page, '房间名和密码 可选').click()
  const art = page.locator('.screening-art')
  const layer = art.locator('canvas')
  await expect(art.locator('.scene-previous')).toHaveCount(0)
  await expect(layer).toHaveCount(1)
  await expect(art.locator('.sky-lead,.sky-burst,.sky-dust')).toHaveCount(0)
  const sample = () =>
    layer.evaluate((canvas: HTMLCanvasElement) => {
      const still = canvas.parentElement!.querySelector('img')!
      const rect = canvas.getBoundingClientRect()
      const image = still.getBoundingClientRect()
      if (
        canvas.width !== still.naturalWidth ||
        canvas.height !== still.naturalHeight ||
        rect.x !== image.x ||
        rect.y !== image.y ||
        rect.width !== image.width ||
        rect.height !== image.height
      )
        return -1
      const ctx = canvas.getContext('2d')!
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let sum = 0
      for (let i = 3; i < data.length; i += 68) sum += data[i]!
      return sum
    })
  await expect.poll(sample).toBeGreaterThan(0)
  const first = await sample()
  await expect.poll(sample).not.toBe(first)
  await page.clock.fastForward(17000)
  await expect(art).toHaveAttribute('data-resting', '')
  const fixed = await sample()
  await page.getByLabel('房间密码', { exact: true }).fill('0123')
  await page.clock.fastForward(1000)
  expect(await sample()).toBe(fixed)
  await page.getByLabel('你的昵称').fill('晴海入夜')
  await expect(art).not.toHaveAttribute('data-resting', '')
  await expect.poll(sample).not.toBe(fixed)
  await page.clock.fastForward(17000)
  await expect(art).toHaveAttribute('data-resting', '')
  const resting = await sample()
  await page.locator('.entry-art').hover({ position: { x: 80, y: 60 } })
  await expect(art).not.toHaveAttribute('data-resting', '')
  await expect.poll(sample).not.toBe(resting)
  await page.clock.fastForward(17000)
  await expect(art).toHaveAttribute('data-resting', '')
  await page.locator('.entry-art').click({ position: { x: 100, y: 80 } })
  await expect(art).not.toHaveAttribute('data-resting', '')
  await page.emulateMedia({ forcedColors: 'active' })
  await expect(layer).toHaveCount(0)
  await page.emulateMedia({ forcedColors: 'none' })
  await expect(layer).toHaveCount(1)
})

// The tower stays put. A higher contact steers its westward beam upwards.
function beamPointsUp(page: Page) {
  return page
    .locator('.beacon span')
    .evaluate((beam: HTMLElement) => parseFloat(beam.style.rotate) > 0.04)
}

test('晴海入夜灯塔光束接续入房前的方向，影片接管即释放画布', async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  await page.getByLabel('你的昵称').fill('小林')
  await page.locator('.entry-art').click({ position: { x: 110, y: 60 } })
  await expect.poll(() => beamPointsUp(page)).toBe(true)
  await button(page, '创建并进入').click()
  await expect(page.locator('.empty-cinema canvas')).toBeVisible()
  await expect.poll(() => beamPointsUp(page), { timeout: 1500 }).toBe(true)
  await new RoomHelper(page).injectVideoFile('e2e/test-assets/small-video.mp4')
  await expect(page.locator('.scene-weather')).toHaveCount(0)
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
    const layer = picture.locator('canvas')
    await expect(layer).toBeVisible()
    expect(await beamPointsUp(page)).toBe(false)
    await picture.tap({ position: { x: 60, y: 60 } })
    await expect.poll(() => beamPointsUp(page)).toBe(true)
    await expect(
      picture.locator('.sky-pulse,.sky-trail,.sky-lead'),
    ).toHaveCount(0)
    await expect(page.getByLabel('你的昵称')).toHaveValue('')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(layer).toHaveCount(0)
    await picture.tap({ position: { x: 100, y: 58 } })
    await expect(layer).toHaveCount(0)
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
    await expect(page.locator('.screening-art')).toBeHidden()
    await page.getByLabel('你的昵称').fill('青山')
    await button(page, '创建并进入').tap()
    await expect(button(page, '粘贴视频链接')).toBeInViewport()
    await expect(page.locator('.room-header .invite-icon')).toBeInViewport()
    await expect(page.getByLabel('聊天消息')).toBeInViewport()
  } finally {
    await page.close()
  }
})

test('@webkit-core 点邀请直接复制纯网址，外部打开进入同场，聊天草稿不变', async ({
  page,
  browser,
  browserName,
}) => {
  const { url } = await new RoomHelper(page).createRoom('小林')
  const field = page.getByLabel('聊天消息')
  await expect(page.getByText('点右上角「邀请朋友」复制链接')).toBeVisible()
  await field.fill('未发草稿')
  if (browserName === 'chromium')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await button(page, '邀请朋友').click()
  await expect(page.getByText('已复制，请私发')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(
    page.getByText('朋友进房后，名字会出现在「成员」里'),
  ).toBeVisible()
  await expect(field).toHaveValue('未发草稿')
  let link: string
  if (browserName === 'webkit') {
    // WebKit cannot pre-grant clipboard-write. Paste the real result into the draft.
    await field.selectText()
    await field.press('ControlOrMeta+v')
    await expect(field).toHaveValue(url)
    link = await field.inputValue()
    await field.fill('未发草稿')
  } else {
    const clipboard = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read()
      return { types: item!.types, link: await navigator.clipboard.readText() }
    })
    expect(clipboard).toEqual({ types: ['text/plain'], link: url })
    link = clipboard.link
  }
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  try {
    await guest.goto(link)
    await expect(guest).toHaveURL(url)
    await expect(guest.getByText('无需注册，先填个昵称')).toBeVisible()
    await expect(guest.getByLabel('房间密码', { exact: true })).toBeHidden()
    const nickname = guest.getByLabel('你的昵称')
    await button(guest, '进入房间').tap()
    await expect(nickname).toBeFocused()
    await expect(nickname).toHaveAccessibleDescription('请输入昵称')
    await nickname.fill('阿禾')
    await expect(guest.getByRole('alert')).toHaveCount(0)
    await button(guest, '进入房间').tap()
    await expect(button(guest, '邀请朋友')).toBeEnabled()
    await expect(
      guest.getByRole('heading', { name: '等待房主选片' }),
    ).toBeVisible()
    await expect(button(guest, '提前预览本地视频')).toBeVisible()
    await expect(
      page.getByText('朋友进房后，名字会出现在「成员」里'),
    ).toBeHidden()
    await guest.setViewportSize({ width: 320, height: 270 })
    await expect(
      guest.getByRole('heading', { name: '等待房主选片' }),
    ).toBeInViewport({ ratio: 1 })
    await expect(button(guest, '提前预览本地视频')).toBeInViewport({ ratio: 1 })
    await guest.setViewportSize({ width: 390, height: 844 })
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

test('@webkit-core 剪贴板不可用时，手机在顶栏选中链接，退出后可继续聊天', async ({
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

for (const desktop of [true, false]) {
  test.describe(desktop ? '电脑' : '触屏', () => {
    test.use({ hasTouch: !desktop })
    test(
      desktop
        ? '晴海伙伴飞近后随行，静置停在原处'
        : '手机晴海双鸥会合后随行，减少动效直接停下',
      async ({ page, browser }) => {
        if (desktop) await page.clock.install()
        await page.setViewportSize(
          desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 },
        )
        await page.emulateMedia({
          colorScheme: 'light',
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
          if (desktop) {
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
          if (desktop) {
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

// With motion disabled each canvas is deterministic. Compare its contents,
// not just the reported seat count, so missing guests cannot hide behind the title.
test('一到七人候场，切换日夜保留满员构图，非末位先离开也能收回远景', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const { url } = await new RoomHelper(page).createRoom('船长')
  const art = page.locator('.empty-cinema .screening-art')
  const guests: RoomHelper[] = []
  const verifyBirds = async (n: number) => {
    await expect(art).toHaveAttribute('data-viewers', String(n))
    await expect(art.locator('.sky-sprite svg')).toHaveCount(Math.min(2, n))
    await expect(art.locator('.distant-gull svg')).toHaveCount(
      Math.max(0, n - 2),
    )
  }
  const nightImage = async () => {
    await button(page, '外观').click()
    const toggle = page.getByRole('switch', { name: '夜场模式' })
    await toggle.click()
    await page.keyboard.press('Escape')
    const layer = art.locator('canvas.scene-company')
    const sample = () =>
      layer.evaluate((node: HTMLCanvasElement) => {
        const ctx = node.getContext('2d')!
        const data = ctx.getImageData(0, 0, node.width, node.height).data
        let sum = 0
        for (let i = 0; i < data.length; i += 4) sum += data[i]! + data[i + 3]!
        return sum
      })
    await expect.poll(sample).toBeGreaterThan(0)
    const still = await sample()
    await expect(art.locator('.scene-weather')).toHaveCount(0)
    expect(await sample()).toBe(still)
    await button(page, '外观').click()
    await toggle.click()
    await page.keyboard.press('Escape')
    return still
  }
  try {
    await verifyBirds(1)
    const solo = await nightImage()
    for (let i = 1; i <= 6; i++) {
      const guest = new RoomHelper(
        await browser.newPage({ reducedMotion: 'reduce' }),
      )
      guests.push(guest)
      await guest.joinRoom(url, '旅人' + i, true)
      await verifyBirds(i + 1)
    }
    const full = await nightImage()
    await verifyBirds(7)
    await button(guests[0]!.page, '离开房间').click()
    await verifyBirds(6)
    const six = await nightImage()
    expect(full).not.toBe(six)
    expect(six).not.toBe(solo)
    for (let i = 1; i < 6; i++) {
      await button(guests[i]!.page, '离开房间').click()
      await verifyBirds(6 - i)
    }
    expect(await nightImage()).toEqual(solo)
  } finally {
    await Promise.all(guests.map(g => g.page.close()))
  }
})

// Keep the moon clear of the arrival and keep the drag in the painting.
test('手机拖动晴海入夜时朋友到场，提示避开月亮、手指还能反向引导灯光', async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  })
  const friend = await RoomHelper.open(browser)
  try {
    const { url } = await new RoomHelper(page).createRoom('小林')
    const art = page.locator('.empty-cinema .screening-art')
    await expect(art).toHaveAttribute('data-scene', 'night')
    const original = await art.locator('canvas').elementHandle()
    const box = (await art.boundingBox())!
    const touch = await page.context().newCDPSession(page)
    const drag = (type: 'touchStart' | 'touchMove', height: number) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: [
          { x: box.x + box.width * 0.76, y: box.y + box.height * height },
        ],
      })
    await page.locator('.empty-cinema').evaluate(el => {
      el.addEventListener('pointercancel', () =>
        el.setAttribute('data-canceled', ''),
      )
    })
    await drag('touchStart', 0.16)
    await expect.poll(() => beamPointsUp(page)).toBe(true)
    await drag('touchMove', 0.35)
    await drag('touchMove', 0.55)
    await expect.poll(() => beamPointsUp(page)).toBe(false)
    const greeting = page.locator('.panel-arrival')
    const [position] = await Promise.all([
      greeting.evaluate(el => el.getBoundingClientRect().left),
      friend.joinRoom(url, '小满今天也来一起看电影', true),
    ])
    expect(position).toBeGreaterThan(box.x + box.width * 0.45)
    await expect(art).toHaveAttribute('data-viewers', '2')
    // In the 1200 × 800 painting the moon starts at y=129 and the last
    // row of boat lights is at y=538. Both must fit above the host's text.
    const plane = (await art.locator('.scene-plane').boundingBox())!
    const heading = (await page.locator('.empty-cinema h2').boundingBox())!
    expect(plane.y + plane.height * (129 / 800)).toBeGreaterThan(box.y)
    expect(plane.y + plane.height * (538 / 800)).toBeLessThan(heading.y)
    await drag('touchMove', 0.32)
    await drag('touchMove', 0.14)
    await expect.poll(() => beamPointsUp(page)).toBe(true)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await expect(page.locator('.empty-cinema')).not.toHaveAttribute(
      'data-canceled',
      '',
    )
    expect(await original!.evaluate(node => node.isConnected)).toBe(true)
    await expect(button(page, '粘贴视频链接')).toBeEnabled()
  } finally {
    await friend.page.close()
    await page.close()
  }
})
