// Measure the entry and reveal on a cold client. Both ends use the production build.
import { chromium } from '@playwright/test'
import { cpus, platform } from 'node:os'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { root, startProductionServer } from '../fixtures/production-server.mjs'

const repeats = Number(process.env.PERF_REPEATS ?? 7)
if (!Number.isSafeInteger(repeats) || repeats < 1)
  throw new Error('PERF_REPEATS must be a positive integer')
const dist = process.env.PERF_CLIENT_DIST
const server = await startProductionServer(
  ':memory:',
  dist ? resolve(dist) : undefined,
)
const browser = await chromium.launch({
  executablePath: process.env.PERF_CHROMIUM,
})
const reducedMotion = process.env.PERF_REDUCED_MOTION === '1'
const results = {
  browser: browser.version(),
  platform: platform(),
  cpu: cpus()[0]?.model,
  reducedMotion,
  repeats,
  runs: [],
}

function collect() {
  const marks = (window.marks = {})
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) marks.lcp = entry.startTime
  }).observe({ type: 'largest-contentful-paint', buffered: true })

  document.addEventListener(
    'submit',
    () => {
      const start = performance.now()
      marks.fcp = performance.getEntriesByName(
        'first-contentful-paint',
      )[0].startTime
      let last = start
      marks.maxGap = 0
      marks.lobbyGap = 0
      const frame = () => {
        const now = performance.now()
        marks.maxGap = Math.max(marks.maxGap, now - last)
        if (marks.lobby) marks.lobbyGap = Math.max(marks.lobbyGap, now - last)
        last = now
        if (!marks.lobby && document.querySelector('.empty-cinema'))
          marks.lobby = now - start
        if (!marks.lobby || now - start < marks.lobby + 500)
          requestAnimationFrame(frame)
        else marks.settled = true
      }
      requestAnimationFrame(frame)
    },
    { once: true, capture: true },
  )
  let confirm
  document.addEventListener(
    'click',
    event => {
      if (
        event.target.closest('dialog button')?.textContent.includes('确认打开')
      )
        confirm = performance.now()
    },
    true,
  )
  document.addEventListener(
    'loadeddata',
    event => {
      if (event.target instanceof HTMLVideoElement && confirm) {
        marks.decoded = performance.now() - confirm
        const frame = () => {
          if (document.querySelector('[data-frame-ready="true"]'))
            marks.reveal = performance.now() - confirm
          else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }
    },
    true,
  )
}

try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    for (let i = 0; i < repeats; i++) {
      const page = await browser.newPage({
        viewport: { width, height },
        hasTouch: width < 600,
        colorScheme: 'light',
        reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
      })
      page.setDefaultTimeout(10000)
      await page.addInitScript(collect)
      await page.goto(server.base)
      await page.waitForFunction(
        () =>
          window.marks.lcp &&
          document.querySelector('.lobby-still')?.naturalWidth,
      )
      await page.waitForTimeout(300)
      await page.getByPlaceholder('例如: Jack').fill('小林')
      await page.getByRole('button', { name: '创建并进入' }).click()
      await page.waitForFunction(() => window.marks.settled)
      await page
        .locator('#hidden-file-input')
        .setInputFiles(join(root, 'e2e/test-assets/small-video.mp4'))
      await page.getByRole('button', { name: '确认打开', exact: true }).click()
      await page.waitForFunction(() => window.marks.reveal)
      const { fcp, lcp, lobby, maxGap, lobbyGap, decoded, reveal } =
        await page.evaluate(() => window.marks)
      results.runs.push({
        width,
        fcp,
        lcp,
        lobby,
        maxGap,
        lobbyGap,
        decoded,
        reveal,
      })
      await page.close()
    }
    const samples = results.runs.filter(r => r.width === width)
    const median = key => {
      const values = samples.map(row => row[key]).sort((a, b) => a - b)
      return Math.round(
        (values[Math.floor((repeats - 1) / 2)] +
          values[Math.floor(repeats / 2)]) /
          2,
      )
    }
    console.table(
      Object.fromEntries(
        Object.keys(samples[0]).map(key => [key, median(key)]),
      ),
    )
  }
  if (process.env.PERF_OUTPUT)
    await writeFile(process.env.PERF_OUTPUT, JSON.stringify(results, null, 2))
} finally {
  await browser.close()
  await server.close()
}
