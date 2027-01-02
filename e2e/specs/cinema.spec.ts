import { expectMinPx, nearBox } from '../fixtures/layout'
import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { fileURLToPath } from 'node:url'

const videoPath = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)

async function roomTheme(
  page: import('@playwright/test').Page,
  mode: 'light' | 'dark' | 'system',
) {
  await page.getByRole('button', { name: '外观' }).click()
  if (mode === 'system') {
    await page.getByRole('button', { name: '跟随系统' }).click()
  } else {
    await page.getByRole('switch', { name: '夜场模式' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', mode)
  }
  await page.keyboard.press('Escape')
}

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`主题和沉浸切换不重建视频或丢失输入（${reducedMotion}）`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion })
    const helper = new RoomHelper(page)
    await helper.createRoom('放映员')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await helper.injectVideoFile(videoPath)
    const video = page.locator('video')
    await expect(page.locator('[data-frame-ready="true"]')).toBeVisible()
    await video.evaluate((element: HTMLVideoElement) => {
      element.dataset.mount = 'original'
      element.currentTime = 7
    })
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeCloseTo(7, 1)
    await page.getByRole('button', { name: '播放速度' }).click()
    await page.getByRole('option', { name: '1.75×', exact: true }).click()
    await expect(video).toHaveJSProperty('playbackRate', 1.75)
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('不会丢失的草稿')
    for (let i = 0; i < 3; i++) {
      await roomTheme(page, i % 2 ? 'dark' : 'light')
      await page.getByRole('button', { name: '收起房间侧栏' }).click()
      await expect(
        page.getByRole('button', { name: '展开房间侧栏' }),
      ).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(draft).toBeVisible()
    }
    await expect(video).toHaveAttribute('data-mount', 'original')
    await expect(video).toHaveJSProperty('playbackRate', 1.75)
    await expect(draft).toHaveValue('不会丢失的草稿')
    await roomTheme(page, 'system')
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 270 },
      { width: 820, height: 1180 },
      { width: 844, height: 390 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport)
      await expect(draft).toBeInViewport({ ratio: 1 })
      await expect(
        page.getByRole('button', { name: '离开房间' }),
      ).toBeInViewport()
      await expect(video).toHaveAttribute('data-mount', 'original')
      await expect(draft).toHaveValue('不会丢失的草稿')
    }
  })
}

test('日场夜场文字与交互语义色通过 AA 对比度', async ({ page }) => {
  await page.goto('/')
  for (const mode of ['light', 'dark']) {
    const toggle = page.getByRole('switch', { name: '夜场模式' })
    if ((await toggle.isChecked()) !== (mode === 'dark')) await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', mode)
    const scores = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement)
      const luminance = (color: string) => {
        const hex = color.trim().slice(1)
        const rgb = hex.length === 3 ? [...hex].map(v => v + v).join('') : hex
        const channel = (offset: number) => {
          const v = parseInt(rgb.slice(offset, offset + 2), 16) / 255
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
        }
        return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
      }
      const pairs = [
        ['body', 'page'],
        ['muted', 'page'],
        ['body', 'panel'],
        ['muted', 'raised'],
        ['on-accent', 'accent'],
        ['accent', 'accent-soft'],
        ['ready', 'ready-soft'],
        ['attention', 'attention-soft'],
        ['danger', 'danger-soft'],
      ] as const
      return pairs.map(([fg, bg]) => {
        const a = luminance(css.getPropertyValue('--' + fg))
        const b = luminance(css.getPropertyValue('--' + bg))
        return {
          fg,
          bg,
          ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        }
      })
    })
    for (const score of scores)
      expect(
        score.ratio,
        `${mode} ${score.fg}/${score.bg}`,
      ).toBeGreaterThanOrEqual(4.5)
  }
})

test('中文输入法组合时 Enter 不提交，完成输入后只发送一次', async ({
  page,
}) => {
  await new RoomHelper(page).createRoom('输入测试')
  const draft = page.getByRole('textbox', { name: '聊天消息' })
  await draft.focus()
  await draft.evaluate((input: HTMLInputElement) => {
    const form = input.form!
    form.dataset.submissions = '0'
    form.addEventListener('submit', () => {
      form.dataset.submissions = String(Number(form.dataset.submissions) + 1)
    })
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', {
    text: '今晚',
    selectionStart: 2,
    selectionEnd: 2,
  })
  await page.keyboard.press('Enter')
  await expect(draft.locator('..').locator('..')).toHaveAttribute(
    'data-submissions',
    '0',
  )
  await cdp.send('Input.imeSetComposition', {
    text: '',
    selectionStart: 0,
    selectionEnd: 0,
  })
  await draft.fill('今晚')
  await draft.press('Enter')
  await expect(page.getByText('今晚', { exact: true })).toBeVisible()
  await expect(page.locator('[data-message-id]')).toHaveCount(1)
})

test('首页切到夜场后携晴海夜景进入放映室，选片后交还舞台', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await page.getByRole('switch', { name: '夜场模式' }).press('Enter')
  await expect(page.locator('.screening-art')).toHaveAttribute(
    'data-scene',
    'night',
  )
  const image = await page.locator('.lobby-still').getAttribute('src')
  const helper = new RoomHelper(page)
  await helper.createRoom('观众')
  await expect(page.locator('.lobby-still')).toHaveAttribute('src', image!)
  await helper.injectVideoFile(videoPath)
  await expect(page.locator('.lobby-still')).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: '换片', exact: true }),
  ).toHaveCount(1)
  await expect(
    page.getByRole('button', { name: /^分享(影片给成员|给)/ }),
  ).toHaveCount(0)
  await expect(
    page.locator('.cinema-main').getByRole('button', { name: '换片' }),
  ).toHaveCount(1)
})

test('竖屏平板在画面下并排显示成员和聊天，横屏恢复侧栏并保留播放与草稿', async ({
  page,
}) => {
  const helper = new RoomHelper(page)
  await helper.createRoom('房主')
  await helper.injectVideoFile(videoPath)
  const video = page.locator('video')
  const draft = page.getByRole('textbox', { name: '聊天消息' })
  const panel = page.getByRole('complementary', { name: '房间面板' })
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 5
  })
  await draft.fill('等等我')
  for (const [width, height] of [
    [768, 1024],
    [1024, 1366],
    [1366, 1024],
    [667, 375],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(draft).toBeInViewport({ ratio: 1 })
    await expect(video).toHaveJSProperty('currentTime', 5)
    await expect(draft).toHaveValue('等等我')
    const screen = (await video.boundingBox())!
    const side = (await panel.boundingBox())!
    if (width < height) {
      expectMinPx(side.y, screen.y + screen.height)
      const member = (await page
        .getByRole('article', { name: '房主' })
        .boundingBox())!
      expect(member.x + member.width).toBeLessThan(
        (await draft.boundingBox())!.x,
      )
    } else {
      expectMinPx(side.x, screen.x + screen.width)
      expect(screen.height).toBeGreaterThan(height / 2)
    }
  }
})

test('编辑昵称时改变布局，草稿与保存操作仍可用', async ({ page }) => {
  await new RoomHelper(page).createRoom('原昵称')
  await page.getByRole('button', { name: '修改昵称' }).click()
  const field = page.getByRole('textbox', { name: '昵称', exact: true })
  await field.fill('新昵称')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(field).toHaveValue('新昵称')
  await page.getByRole('button', { name: '保存昵称' }).click()
  await page.getByRole('button', { name: /^成员 · \d+$/ }).click()
  await expect(page.getByRole('article', { name: '新昵称' })).toBeVisible()
})

test('日月开关记住手动选择，双击后仍可用空格切换', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: '夜场模式' })
  await expect(toggle).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: '外观' })).toHaveCount(0)
  await toggle.click()
  await expect(toggle).toBeChecked()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0)
  await page.reload()
  await expect(toggle).toBeChecked()
  await toggle.dblclick()
  await expect(toggle).toBeChecked()
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(toggle).toBeChecked()
  await toggle.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('日月开关可中途拖回，松手越过中点才保存选择', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: '夜场模式' })
  const moon = toggle.locator('.eclipse-moon')
  await expect(moon).toBeVisible()
  const { x, y, width } = (await moon.boundingBox())!
  const start = x + width / 2
  const middle = y + width / 2
  await page.mouse.move(start, middle)
  await page.mouse.down()
  await page.mouse.move(start + width, middle)
  await expect
    .poll(async () => (await moon.boundingBox())!.x)
    .toBeGreaterThan(x + width / 2)
  await page.mouse.move(start + width / 3, middle)
  await page.mouse.up()
  await expect(toggle).not.toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('lp_theme'))).toBeNull()

  await page.mouse.move(start, middle)
  await page.mouse.down()
  await page.mouse.move(start + width * 2, middle)
  await page.mouse.up()
  await expect(toggle).toBeChecked()
  await page.reload()
  await expect(toggle).toBeChecked()
  await page.mouse.move(start + width, middle)
  await page.mouse.down()
  await page.mouse.move(start, middle)
  await page.mouse.up()
  await expect(toggle).not.toBeChecked()
})

test('拖动日月开关时星轨跟随遮挡率，取消后不残留', async ({ page }) => {
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: '夜场模式' })
  const track = toggle.locator('.eclipse-track')
  await expect(track).toBeVisible()
  const { x, y, width, height } = (await track.boundingBox())!
  const left = x + height / 2
  const center = y + height / 2
  const hasSparks = () =>
    toggle.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
      const ctx = canvas.getContext('2d')!
      return ctx
        .getImageData(0, 0, canvas.width, canvas.height)
        .data.some(v => v > 0)
    })
  await page.mouse.move(left, center)
  await page.mouse.down()
  await page.mouse.move(left + (width - height) * 0.83, center)
  await expect.poll(hasSparks, { timeout: 1200 }).toBe(true)
  await expect(toggle).not.toBeChecked()
  await page.mouse.move(left, center)
  await page.mouse.up()
  await expect.poll(hasSparks).toBe(false)
  await expect(toggle).not.toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('lp_theme'))).toBeNull()
})

test.describe('触屏日月开关', () => {
  test.use({
    hasTouch: true,
    viewport: { width: 375, height: 730 },
    colorScheme: 'light',
  })
  test('夜景延迟时保留晴海，图片到达后只留下夜景', async ({ page }) => {
    let release!: () => void
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    await page.route(/\/night(?:-[^/]+)?\.webp$/, async route => {
      await gate
      await route.continue()
    })
    await page.goto('/')
    const art = page.locator('.screening-art')
    const toggle = page.getByRole('switch', { name: '夜场模式' })
    await art
      .locator('.lobby-still')
      .evaluate((img: HTMLImageElement) => img.decode())
    try {
      await toggle.tap()
      await expect(toggle).toBeChecked()
      await expect(art).not.toHaveAttribute('data-blending', 'true')
      await expect(art).toHaveAttribute('data-exposure', 'day')
      await expect(art.locator('.scene-previous')).toHaveAttribute(
        'data-scene',
        'day',
      )
      await expect(art.locator('.lobby-still')).toHaveCSS('opacity', '0')
    } finally {
      release()
    }
    await expect(art).toHaveAttribute('data-exposure', 'night')
    await expect(art.locator('.lobby-still')).toHaveCSS('opacity', '1')
    await expect(art.locator('.scene-previous, .scene-dusk')).toHaveCount(0)
  })
  test('手势取消后立即从左端短拖，不沿用上一次的偏移', async ({ page }) => {
    await page.goto('/')
    const toggle = page.getByRole('switch', { name: '夜场模式' })
    const track = toggle.locator('.eclipse-track')
    await expect(track).toBeVisible()
    const { x, y, height, width } = (await track.boundingBox())!
    const cdp = await page.context().newCDPSession(page)
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
      fraction?: number,
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints:
          fraction === undefined
            ? []
            : [
                {
                  x: x + height / 2 + fraction * (width - height),
                  y: y + height / 2,
                },
              ],
      })
    await touch('touchStart', 0)
    await touch('touchMove', 0.8)
    await expect(page.locator('.scene-dusk')).toHaveCSS('opacity', '1')
    await touch('touchCancel')
    await touch('touchStart', 0)
    await touch('touchMove', 0.25)
    await touch('touchEnd')
    expect(
      await page.evaluate(() => localStorage.getItem('lp_theme')),
    ).toBeNull()
    await expect(toggle).not.toBeChecked()
  })
})

test('拖动日月开关时天空同步预览，拖回还原，夜场只留一颗流星', async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  await page.goto('/')
  const art = page.locator('.screening-art')
  const toggle = page.getByRole('switch', { name: '夜场模式' })
  const track = toggle.locator('.eclipse-track')
  await expect(track).toBeVisible()
  const { x, y, width, height } = (await track.boundingBox())!
  const move = (p: number) =>
    page.mouse.move(x + height / 2 + p * (width - height), y + height / 2)
  const sky = art.locator('.scene-previous')
  await move(0)
  await page.mouse.down()
  await move(0.52)
  await expect(sky).toHaveAttribute('data-scene', 'night', { timeout: 2000 })
  await sky.evaluate((el: HTMLImageElement) => el.decode())
  const opacity = () => sky.evaluate(el => Number(getComputedStyle(el).opacity))
  const home = page.locator('.cinema-home')
  await expect(home).toHaveAttribute('data-sky-theme', 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  const dusk = art.locator('.scene-dusk')
  await dusk.evaluate((img: HTMLImageElement) => img.decode())
  await expect(dusk).toHaveCSS('opacity', '1')
  const skyBox = nearBox(await sky.boundingBox())
  expect(await dusk.boundingBox()).toEqual(skyBox)
  expect(await art.locator('.lobby-still').boundingBox()).toEqual(skyBox)
  const lamp = await art.locator('.beacon').boundingBox()
  // Sample the gesture, independently of the gulls' ambient drift and wingbeats.
  const flock = art.locator('.sky-flock')
  const flight = () =>
    flock.evaluate(el => {
      const { scale, translate } = getComputedStyle(el)
      return { scale: Number(scale), translate }
    })
  const midway = await flight()
  expect(midway.scale).toBeGreaterThan(0.4)
  expect(midway.scale).toBeLessThan(0.6)
  expect(parseFloat(midway.translate)).toBeGreaterThan(0)
  const half = await opacity()
  expect(half).toBeGreaterThan(0)
  expect(half).toBeLessThan(0.2)
  await move(0.8)
  await expect.poll(opacity).toBeGreaterThan(half)
  await expect(art.locator('.sky-lead')).toHaveCSS('opacity', '0')
  await move(0.52)
  expect(await opacity()).toBeCloseTo(half)
  expect(await flight()).toEqual(midway)
  expect(await art.locator('.beacon').boundingBox()).toEqual(nearBox(lamp))
  await expect(toggle).not.toBeChecked()
  await move(0)
  await page.mouse.up()
  await expect(sky).toHaveCount(0)
  await expect(art).toHaveAttribute('data-scene', 'day')
  await expect(flock).toHaveCSS('scale', 'none')
  await expect(flock).toHaveCSS('translate', 'none')
  await expect(home).not.toHaveAttribute('data-sky-theme', /.+/)
  await toggle.click()
  await expect(art).toHaveAttribute('data-scene', 'night')
  await expect(art.locator('.night-meteor')).toHaveCount(1)
  await expect(sky).toHaveCount(0)
  await expect(flock).toHaveCount(0)
  await move(1)
  await page.mouse.down()
  await move(0.44)
  await expect(sky).toHaveAttribute('data-scene', 'day')
  await expect
    .poll(() => dusk.evaluate(el => Number(getComputedStyle(el).opacity)))
    .toBeGreaterThan(0.9)
  expect(await art.locator('.beacon').boundingBox()).toEqual(nearBox(lamp))
  await expect(home).toHaveAttribute('data-sky-theme', 'light')
  await page.mouse.up()
  await expect(toggle).not.toBeChecked()
  await expect(sky).toHaveCount(0)
  await expect(art.locator('.sky-meteor span')).toHaveCount(3)
  await expect(art.locator('.night-meteor')).toHaveCount(0)
  await expect(home).not.toHaveAttribute('data-sky-theme', /.+/)
})
