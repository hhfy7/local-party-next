import { chromium, devices } from 'playwright'
import { build, preview } from 'vite'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const { startProductionServer } = await import(
  resolve(process.argv[2], 'e2e/fixtures/production-server.mts')
)
const app = await startProductionServer()
await build({ logLevel: 'error' })
const server = await preview({
  preview: { host: '127.0.0.1', port: 4618, strictPort: true },
})
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM,
})
async function test(kind, phone, portrait) {
  const page = await browser.newPage(
    phone
      ? {
          ...devices['Pixel 5'],
          viewport: { width: 390, height: 844 },
          screen: { width: 390, height: 844 },
        }
      : { viewport: { width: 1024, height: 700 } },
  )
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => console.error(e.message))
  await page.addInitScript(() => {
    window.locks = []
    const lock = screen.orientation.lock
    screen.orientation.lock = function (dir) {
      window.locks.push(dir)
      return lock.call(this, dir)
    }
  })
  try {
    if (kind === 'room') {
      await page.goto(app.base)
      await page.getByPlaceholder('例如: Jack').fill('test')
      await page.getByRole('button', { name: '创建并进入' }).click()
      await page
        .locator('#hidden-file-input')
        .setInputFiles(
          portrait ? 'public/portrait.mp4' : 'public/small-video.mp4',
        )
      await page.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
    } else
      await page.goto(
        'http://127.0.0.1:4618/?' + kind + (portrait ? '&portrait' : ''),
      )
    await page.waitForFunction(
      () => document.querySelector('video')?.readyState >= 2,
    )
    const video = page.locator('video')
    await video.evaluate(async (v) => {
      await v.play()
      window.events = []
      for (const name of ['pause', 'play', 'seeking', 'seeked'])
        v.addEventListener(name, () => events.push(name))
    })
    await page.waitForTimeout(350)
    const result = { kind, phone, portrait }
    if (!portrait) {
      const bar =
        kind === 'room'
          ? page.getByRole('slider', { name: '播放进度' })
          : page
              .locator(kind === 'art' ? '.art-progress' : '.vds-time-slider')
              .first()
      const box = await bar.boundingBox()
      assert.ok(box?.width > 40)
      const y = box.y + box.height / 2
      const cdp = await page.context().newCDPSession(page)
      async function drag(cancel) {
        await page.evaluate(() => {
          events.length = 0
        })
        for (let i = 0; i <= 12; i++) {
          const x = box.x + box.width * (0.31 + (i * 0.37) / 12)
          if (phone)
            await cdp.send('Input.dispatchTouchEvent', {
              type: i ? 'touchMove' : 'touchStart',
              touchPoints: [{ x, y }],
            })
          else {
            await page.mouse.move(x, y)
            if (i === 0) await page.mouse.down()
          }
          await page.waitForTimeout(36)
        }
        await page.waitForTimeout(180)
        const during = await page.evaluate(
          () => events.filter((x) => x === 'seeking').length,
        )
        if (cancel) await page.keyboard.press('Escape')
        if (phone)
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchEnd',
            touchPoints: [],
          })
        else await page.mouse.up()
        await page.waitForTimeout(350)
        return video.evaluate(
          (v, during) => ({
            during,
            total: events.filter((x) => x === 'seeking').length,
            toggles: events.filter((x) => x === 'play' || x === 'pause').length,
            end: +v.currentTime.toFixed(1),
          }),
          during,
        )
      }
      result.drag = await drag(false)
      if (!phone) {
        await video.evaluate((v) => {
          v.currentTime = 2
        })
        await page.waitForTimeout(350)
        result.escape = await drag(true)
      }
    }
    if (phone) {
      if (!portrait) {
        await video.evaluate((v) => v.pause())
        await page.waitForTimeout(650)
        const player = page.locator(
          kind === 'room' ? '.cinema-player' : '#root',
        )
        await player.screenshot({ path: kind + '-paused.png', scale: 'css' })
      }
      const button =
        kind === 'room'
          ? page.getByRole('button', { name: '全屏', exact: true })
          : page
              .locator(
                kind === 'art'
                  ? '.art-control-fullscreen'
                  : '.vds-fullscreen-button',
              )
              .first()
      await button.tap()
      await page.waitForTimeout(500)
      Object.assign(
        result,
        await page.evaluate(() => ({
          fullscreen: !!document.fullscreenElement,
          pageFullscreen: !!document.querySelector(
            '[data-page-fullscreen="true"]',
          ),
          locks,
        })),
      )
    }
    if (!portrait)
      assert.ok(result.drag.total > 0, 'drag did not reach the video')
    if (phone)
      assert.ok(
        result.fullscreen || result.pageFullscreen,
        'fullscreen did not open',
      )
    console.log(JSON.stringify(result))
  } finally {
    await page.close()
  }
}
try {
  console.log(JSON.stringify({ browser: browser.version() }))
  for (const kind of ['room', 'vid', 'art'])
    for (const [phone, portrait] of [
      [false, false],
      [true, false],
      [true, true],
    ])
      await test(kind, phone, portrait)
} finally {
  await browser.close()
  await server.close()
  await app.close()
}
