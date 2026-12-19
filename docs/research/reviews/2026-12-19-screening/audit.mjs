// Run after pnpm build. Uses local fixtures and an in-memory database only.
import { chromium, expect } from '@playwright/test'
import {
  startProductionServer,
  root,
} from '../../../../e2e/fixtures/production-server.mjs'
import { mkdir } from 'node:fs/promises'
const dir = process.env.SCREENING_SHOTS
const hasTouch = process.env.SCREENING_TOUCH === '1'
if (dir) await mkdir(dir, { recursive: true })
const sizes = [
  [1920, 1080],
  [1440, 900],
  [1366, 768],
  [1280, 720],
  [1024, 768],
  [820, 1180],
  [768, 1024],
  [600, 960],
  [599, 900],
  [430, 932],
  [390, 844],
  [375, 667],
  [360, 800],
  [320, 568],
  [844, 390],
  [667, 375],
  [568, 320],
  [390, 420],
  [320, 270],
]
const server = await startProductionServer()
const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
    : {}),
})
try {
  const host = await browser.newPage({ colorScheme: 'light', hasTouch })
  host.setDefaultTimeout(12000)
  const click = name => host.getByRole('button', { name, exact: true }).click()
  const measure = async (page, mode, width, height) => {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(85)
    const data = await page.evaluate(() => {
      const el = s => document.querySelector(s)
      const rect = s => el(s)?.getBoundingClientRect()
      const size = s =>
        [rect(s)?.width, rect(s)?.height].map(n => Math.round(n || 0)).join('×')
      const visible = s => !!rect(s)?.width
      const tap = [...document.querySelectorAll('button,input')].filter(
        b =>
          b.offsetWidth > 0 &&
          !b.disabled &&
          (b.getBoundingClientRect().height < 43.5 ||
            b.getBoundingClientRect().width < 43.5),
      )
      const label = b =>
        b.getAttribute('aria-label') || b.textContent.trim().slice(0, 12)
      const counts = Object.fromEntries(
        [
          '.entry-art',
          '.empty-cinema',
          '.cinema-player',
          '.panel-users',
          '[role=log]',
          '.chat-composer',
        ]
          .filter(visible)
          .map(s => [s, size(s)]),
      )
      const controls = [
        ...document.querySelectorAll(
          '.room-header button,.lobby-content button,.chat-composer input,.chat-field button,.panel-tabs button,.media-tool,.share-tool',
        ),
      ].filter(b => b.offsetWidth && !b.closest('[inert]'))
      const outside = controls.filter(b => {
        const r = b.getBoundingClientRect()
        return (
          r.top < -0.5 ||
          r.left < -0.5 ||
          r.bottom > innerHeight + 0.5 ||
          r.right > innerWidth + 0.5
        )
      })
      const obscured = controls.filter(b => {
        if (b.disabled || outside.includes(b)) return false
        const r = b.getBoundingClientRect()
        const hit = document.elementFromPoint(
          r.x + r.width / 2,
          r.y + r.height / 2,
        )
        return !b.contains(hit)
      })
      const columns = visible('.panel-tabs')
        ? 'tabs'
        : rect('.panel-users')?.x < innerWidth * 0.5
          ? 'below'
          : 'beside'
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        scroll: Math.max(
          0,
          document.documentElement.scrollHeight - innerHeight,
        ),
        counts,
        columns,
        memberText: size('.member-card:nth-of-type(2)>div:first-of-type'),
        small: tap.map(
          b => label(b) + ':' + b.offsetWidth + '×' + b.offsetHeight,
        ),
        outside: outside.map(label),
        obscured: obscured.map(label),
      }
    })
    console.log(JSON.stringify({ mode, width, height, hasTouch, ...data }))
    if (dir)
      await page.screenshot({
        path: dir + '/' + mode + '-' + width + 'x' + height + '.png',
      })
  }
  await host.goto(server.base)
  await host.getByPlaceholder('例如: Jack').fill('小林')
  for (const size of sizes) await measure(host, 'home', ...size)
  await host.setViewportSize({ width: 1440, height: 900 })
  await click('创建并进入')
  await host.waitForURL('**/room/*')
  const guests = []
  for (const name of ['阿禾', '小宁', '苏苏', '小麦', '海风', '小雨']) {
    const page = await browser.newPage()
    guests.push(page)
    await page.goto(host.url())
    await page.getByPlaceholder('例如: Jack').fill(name)
    await page.getByRole('button', { name: '进入房间' }).click()
    await expect(page.getByLabel('聊天消息')).toBeVisible()
    if (guests.length === 1) {
      await expect(host.getByRole('article')).toHaveCount(2)
      for (const size of sizes) await measure(host, 'pair', ...size)
    }
  }
  await expect(host.locator('.member-card')).toHaveCount(7)
  for (const size of sizes) await measure(host, 'seven', ...size)
  for (const [width, height] of [
    [600, 960],
    [720, 1024],
    [768, 1024],
    [820, 1180],
    [1440, 900],
  ]) {
    await host.setViewportSize({ width, height })
    await host.getByRole('button', { name: /^修改昵称/ }).click()
    const input = host.getByRole('textbox', { name: '昵称', exact: true })
    await input.fill('这是一个十二个字的长昵称')
    console.log(
      JSON.stringify({
        modeDetail: 'rename',
        width,
        editor: Math.round((await input.boundingBox()).width),
        other: Math.round(
          (
            await host
              .locator('.member-card:nth-of-type(2)>div:first-of-type')
              .boundingBox()
          ).width,
        ),
      }),
    )
    if (dir && width === 600) {
      const bounds = await host.locator('.panel-users').boundingBox()
      await host.screenshot({
        path: dir + '/rename-600.png',
        clip: { ...bounds, height: 255 },
      })
    }
    await input.press('Escape')
  }
  const msg = host.getByLabel('聊天消息')
  await msg.fill('等你开播')
  await msg.press('Enter')
  await expect(host.getByText('等你开播', { exact: true })).toBeVisible()
  await host.waitForTimeout(450)
  await host.evaluate(() => {
    window.starts = []
    // The pre-redesign rows used CSS. The current client uses the Web
    // Animations API so that re-displaying a tab cannot restart a keyframe.
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      if (this.matches('.member-card, [data-message-id]'))
        window.starts.push(animation.id || this.className)
      return animation
    }
    document.addEventListener('animationstart', e => {
      if (e.target.matches('.member-card, [data-message-id]'))
        window.starts.push(e.animationName)
    })
  })
  await click('收起房间侧栏')
  await click('展开房间侧栏')
  await host.waitForTimeout(430)
  console.log(
    JSON.stringify({
      motion: 'reopen',
      events: await host.evaluate(() => window.starts.splice(0)),
    }),
  )
  await host.setViewportSize({ width: 390, height: 844 })
  await host.locator('.panel-tabs button').filter({ hasText: '聊天' }).click()
  await host.waitForTimeout(450)
  await host.evaluate(() => window.starts.splice(0))
  for (let n = 0; n < 2; n++) {
    await click('成员 · 7')
    await host.waitForTimeout(420)
    console.log(
      JSON.stringify({
        motion: 'members-' + n,
        events: await host.evaluate(() => window.starts.splice(0)),
      }),
    )
    await host.locator('.panel-tabs button').filter({ hasText: '聊天' }).click()
    await host.waitForTimeout(350)
    console.log(
      JSON.stringify({
        motion: 'chat-' + n,
        events: await host.evaluate(() => window.starts.splice(0)),
      }),
    )
  }
  await host.setViewportSize({ width: 1440, height: 900 })
  await host
    .locator('#hidden-file-input')
    .setInputFiles(root + 'e2e/test-assets/small-video.mp4')
  await host.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
  await expect(host.locator('[data-frame-ready=true]')).toBeVisible()
  await expect(host.getByText('1/7 可播放').first()).toBeVisible()
  for (const size of sizes) await measure(host, 'film', ...size)
} finally {
  await browser.close()
  await server.close()
}
