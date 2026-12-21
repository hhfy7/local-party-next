import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const browser = await chromium.launch({ channel: 'chromium' })
try {
  console.log(browser.version())
  for (const [width, height] of [
    [1280, 925],
    [390, 844],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: 'no-preference',
    })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(new URL('./sea.html', import.meta.url).href)
    for (let i = 0; i < 5; i++) {
      await page.locator('#themes button').nth(i).click()
      await page.waitForFunction(
        index => scene === index && !document.querySelector('.outgoing'),
        i,
      )
      const data = await page.evaluate(async () => {
        const intervals = []
        const next = () =>
          new Promise(resolve => requestAnimationFrame(resolve))
        let previous = await next()
        const start = previous
        let event = 0
        while (previous - start < 2300) {
          if (previous - start >= event * 360 && event < 4) {
            if (event === 2) document.querySelector('#join').click()
            else tap(454 + event * 66, scene === 0 ? 565 : 495)
            event++
          }
          const now = await next()
          intervals.push(now - previous)
          previous = now
        }
        intervals.sort((a, b) => a - b)
        return {
          name: scenes[scene].title,
          count: intervals.length,
          p95: intervals[Math.ceil(intervals.length * 0.95) - 1].toFixed(1),
          over25: intervals.filter(n => n > 25).length,
          max: intervals.at(-1).toFixed(1),
          paired: buddy,
        }
      })
      console.log(width, data)
      assert(data.paired)
      await page.click('#join')
      if (i > 0) {
        // Freeze time within one task. A presence change must leave the
        // landscape untouched, including when no frame is scheduled.
        const stable = await page.evaluate(() => {
          const before = canvas.toDataURL()
          const join = document.querySelector('#join')
          const pair = document.querySelector('#pair')
          join.click()
          const entered =
            pair.textContent === '一起' && before === canvas.toDataURL()
          join.click()
          return entered && !pair.textContent && before === canvas.toDataURL()
        })
        assert(stable)
      }
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
