import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const out = resolve(process.argv[2])
mkdirSync(out + '/frames', { recursive: true })
const browser = await chromium.launch({ args: ['--no-sandbox'] })
const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
p.on('pageerror', e => console.error(e))
await p.clock.install({ time: 0 })
await p.clock.pauseAt(6000)
await p.goto(pathToFileURL(out + '/blue-hour.html').href)
await p.waitForSelector('body[data-prepare]', { timeout: 30000 })
let frameTime = 0
for (let frame = 0; frame < 390; frame++) {
  const t = Math.round((1000 * frame) / 30)
  if (frame === 30 || frame === 111)
    await p.evaluate(() => document.querySelector('[role=switch]').click())
  if (frame === 174)
    await p.evaluate(() => document.querySelectorAll('nav button')[2].click())
  await p.clock.runFor(t - frameTime)
  frameTime = t
  const v = (t - 6000) / 1000
  const step = (from, to) => {
    const f = Math.max(0, Math.min(1, (v - from) / (to - from)))
    return f * f * (3 - 2 * f)
  }
  const pos =
    0.5 * step(0.13, 2.1) - 0.21 * step(2.9, 3.8) + 0.71 * step(3.8, 6.02)
  await p.evaluate(
    ({ t, pos }) => {
      if (t >= 6000) window.sky.drag(pos)
      for (const a of document.getAnimations()) {
        if (a.startTime === null && a.playState === 'idle') continue
        a.pause()
        if (a.begin == null) a.begin = t < 300 ? 0 : t
        a.currentTime = t - a.begin
      }
    },
    { t, pos },
  )
  const img = await p.screenshot({
    type: 'jpeg',
    quality: 95,
    path: out + '/frames/' + String(frame).padStart(4, '0') + '.jpg',
  })
  if (frame % 30 === 0)
    console.log(
      t,
      await p.evaluate(() => [
        window.sky.position,
        document.querySelector('main').dataset.skyTheme,
        document.querySelector('#midnight').style.opacity,
      ]),
      img.length,
    )
}
await browser.close()
