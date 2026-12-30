// No virtual clock or capture here. Measure callbacks on this machine only.
import { chromium } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const browser = await chromium.launch({ args: ['--no-sandbox'] })
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const p = await browser.newPage({ viewport: { width, height } })
    await p.goto(pathToFileURL(resolve(process.argv[2], 'blue-hour.html')).href)
    await p.waitForSelector('body[data-prepare]')
    const stats = await p.evaluate(async () => {
      const tick = () => new Promise(resolve => requestAnimationFrame(resolve))
      const get = async (target, ms) => {
        const intervals = []
        let start = await tick(),
          t = start
        if (target !== null) document.querySelector('[role=switch]').click()
        do {
          const next = await tick()
          intervals.push(next - t)
          t = next
        } while (
          target === null
            ? t - start < ms
            : window.sky.position !== target && t - start < ms * 3
        )
        intervals.sort((a, b) => a - b)
        return {
          ms: Math.round(t - start),
          frames: intervals.length,
          median: +intervals[Math.floor(intervals.length / 2)].toFixed(1),
          p95: +intervals[Math.floor(intervals.length * 0.95)].toFixed(1),
          over34: intervals.filter(i => i > 34).length,
        }
      }
      return {
        decodeMs: document.body.dataset.prepare,
        idle: await get(null, 1000),
        night: await get(1, 760),
        day: await get(0, 1450),
      }
    })
    console.log(width, height, JSON.stringify(stats))
    await p.close()
  }
} finally {
  await browser.close()
}
