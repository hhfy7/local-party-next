// The clock controls the demonstration only. This is not a frame rate test.
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = resolve(process.argv[2])
mkdirSync(out + '/frames', { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 812 },
    hasTouch: true,
  })
  await page.clock.install({ time: 0 })
  await page.clock.pauseAt(5000)
  await page.goto(pathToFileURL(out + '/star-gull.html').href)
  await page.waitForSelector('canvas.wings')
  await page.locator('.lobby-still').evaluate(img => img.decode())
  let last = 0
  for (let i = 0; i < 360; i++) {
    const now = Math.round((i * 1000) / 30)
    await page.clock.runFor(now - last)
    last = now
    if (i === 18 || i === 158) await page.getByRole('switch').tap()
    if (i === 96) await page.touchscreen.tap(624, 235)
    await page.evaluate(
      ({ i, now }) => {
        const click = selector => document.querySelector(selector).click()
        // Mark the three taps in the film only.
        const dt = i - (i < 96 ? 18 : i < 158 ? 96 : 158)
        if (dt >= 0 && dt < 14) {
          const ring =
            document.getElementById('tap') || document.createElement('div')
          ring.id = 'tap'
          const target = document
            .querySelector('.eclipse-switch')
            .getBoundingClientRect()
          const [x, y] =
            i < 96 || i >= 158
              ? [target.x + target.width / 2, target.y + target.height / 2]
              : [624, 235]
          ring.style.cssText =
            'pointer-events:none;position:fixed;z-index:10;border:2px solid white;box-shadow:0 0 0 1px #112d5080;border-radius:50%;translate:-50% -50%;aspect-ratio:1;left:' +
            x +
            'px;top:' +
            y +
            'px;width:' +
            (14 + dt * 4) +
            'px;opacity:' +
            (1 - dt / 14)
          document.body.append(ring)
        } else document.getElementById('tap')?.remove()
        const move = (start, end) => {
          const f = Math.max(0, Math.min(1, (i - start) / (end - start)))
          return f * f * (3 - 2 * f)
        }
        if (i >= 218 && i < 329) {
          const p =
            0.76 * move(218, 275) -
            0.39 * move(287, 311) +
            0.47 * move(311, 329)
          window.sky.drag(p)
        }
        if (i === 329) click('footer > button:nth-of-type(2)')
        for (const a of document.getAnimations()) {
          if (a.playState === 'idle') continue
          a.pause()
          a.begin ??= now
          a.currentTime = now - a.begin
        }
      },
      { i, now },
    )
    await page.screenshot({
      type: 'jpeg',
      quality: 94,
      path: out + '/frames/' + String(i).padStart(4, '0') + '.jpg',
    })
    if (i % 60 === 0) console.log('Frame', i)
  }
} finally {
  await browser.close()
}
