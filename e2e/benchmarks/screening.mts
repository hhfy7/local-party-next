// Measure the entry and reveal on a cold client. Both ends use the production build.
import { chromium } from '@playwright/test'
import { cpus, platform } from 'node:os'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { root, startProductionServer } from '../fixtures/production-server.mts'

const repeats = Number(process.env.PERF_REPEATS ?? 7)
if (!Number.isSafeInteger(repeats) || repeats < 1)
  throw new Error('PERF_REPEATS must be a positive integer')
const dist = process.env.PERF_CLIENT_DIST
const server = await startProductionServer(
  ':memory:',
  dist ? resolve(dist) : undefined,
)
const browser = await chromium.launch({
  ...(process.env.PERF_CHROMIUM && {
    executablePath: process.env.PERF_CHROMIUM,
  }),
})
const reducedMotion = process.env.PERF_REDUCED_MOTION === '1'
const columns = [
  'width',
  'fcp',
  'lcp',
  'lobby',
  'maxGap',
  'lobbyGap',
  'decoded',
  'reveal',
] as const
type Run = Record<(typeof columns)[number], number>

declare global {
  interface Window {
    marks: Partial<Omit<Run, 'width'>> & { settled?: boolean }
  }
}

const runs: Run[] = []
const results = {
  browser: browser.version(),
  platform: platform(),
  cpu: cpus()[0]?.model,
  reducedMotion,
  repeats,
  runs,
}

function collect() {
  const marks: Window['marks'] = {}
  window.marks = marks
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) marks.lcp = entry.startTime
  }).observe({ type: 'largest-contentful-paint', buffered: true })

  document.addEventListener(
    'submit',
    () => {
      const start = performance.now()
      const [paint] = performance.getEntriesByName('first-contentful-paint')
      if (paint) marks.fcp = paint.startTime
      let last = start
      marks.maxGap = 0
      marks.lobbyGap = 0
      const frame = () => {
        const now = performance.now()
        marks.maxGap = Math.max(marks.maxGap ?? 0, now - last)
        if (marks.lobby)
          marks.lobbyGap = Math.max(marks.lobbyGap ?? 0, now - last)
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
  let confirm: number | undefined
  document.addEventListener(
    'click',
    event => {
      if (
        event.target instanceof Element &&
        event.target.closest('dialog button')?.textContent.includes('确认打开')
      )
        confirm = performance.now()
    },
    true,
  )
  document.addEventListener(
    'loadeddata',
    event => {
      const started = confirm
      if (event.target instanceof HTMLVideoElement && started) {
        marks.decoded = performance.now() - started
        const frame = () => {
          if (document.querySelector('[data-frame-ready="true"]'))
            marks.reveal = performance.now() - started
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
  ] as const) {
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
          document.querySelector<HTMLImageElement>('.lobby-still')
            ?.naturalWidth,
      )
      await page.waitForTimeout(300)
      await page.getByLabel('你的昵称').fill('小林')
      await page.getByRole('button', { name: '创建并进入' }).click()
      await page.waitForFunction(() => window.marks.settled)
      await page
        .locator('#hidden-file-input')
        .setInputFiles(join(root, 'e2e/test-assets/small-video.mp4'))
      await page.getByRole('button', { name: '确认打开', exact: true }).click()
      await page.waitForFunction(() => window.marks.reveal)
      const { fcp, lcp, lobby, maxGap, lobbyGap, decoded, reveal } =
        await page.evaluate(() => window.marks)
      if (
        fcp === undefined ||
        lcp === undefined ||
        lobby === undefined ||
        maxGap === undefined ||
        lobbyGap === undefined ||
        decoded === undefined ||
        reveal === undefined
      )
        throw new Error('Incomplete screening measurements')
      runs.push({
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
    const samples = runs.filter(r => r.width === width)
    const median = (key: keyof Run) => {
      const values = samples.map(row => row[key]).sort((a, b) => a - b)
      const lower = values[Math.floor((repeats - 1) / 2)]
      const upper = values[Math.floor(repeats / 2)]
      if (lower === undefined || upper === undefined)
        throw Error('Missing sample for ' + key)
      return Math.round((lower + upper) / 2)
    }
    console.table(Object.fromEntries(columns.map(key => [key, median(key)])))
  }
  if (process.env.PERF_OUTPUT)
    await writeFile(process.env.PERF_OUTPUT, JSON.stringify(results, null, 2))
} finally {
  await browser.close()
  await server.close()
}
