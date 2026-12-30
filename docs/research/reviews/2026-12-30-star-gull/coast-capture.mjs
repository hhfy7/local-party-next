import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Slow drag at the entrance, then switch back at normal speed in the lobby.
const out = resolve(process.argv[2])
mkdirSync(out + '/frames', { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.clock.install({ time: new Date('2026-12-30T12:00:00Z') })
  await page.clock.pauseAt(new Date('2026-12-30T12:00:05Z'))
  await page.goto(pathToFileURL(out + '/coast.html').href)
  await page.locator('.lobby-still').evaluate(img => img.decode())
  let last = 0
  for (let i = 0; i < 192; i++) {
    const t = Math.round((i * 1000) / 24)
    await page.clock.runFor(t - last)
    last = t
    if (i === 100) {
      await page.locator('a[href="#room"]').click()
      await page.waitForSelector('.empty-cinema')
    }
    await page.evaluate(
      ({ t, i }) => {
        function step(a, b) {
          const n = Math.min(1, Math.max(0, (i - a) / (b - a)))
          return n * n * (3 - 2 * n)
        }
        if (i >= 12 && i < 82)
          window.sky.drag(
            0.49 * step(12, 48) - 0.16 * step(53, 64) + 0.5 * step(64, 82),
          )
        if (i === 82 || i === 116 || i === 164)
          document.querySelector('.eclipse-switch').click()
        for (const a of document.getAnimations()) {
          if (a.playState === 'idle') continue
          a.pause()
          a.begin ??= t
          a.currentTime = t - a.begin
        }
      },
      { t, i },
    )
    await page.screenshot({
      type: 'jpeg',
      quality: 94,
      path: out + '/frames/' + String(i).padStart(4, '0') + '.jpg',
    })
  }
} finally {
  await browser.close()
}
