// Production bundle probe. Real browser, local data, reproducible measurements.
import { copyFile, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir, cpus, totalmem, platform } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { root, startProductionServer } from '../fixtures/production-server.mts'

interface Measurements {
  formats: number
  files: {
    size: number
    start: number
    previewMs?: number
    firstFrameMs?: number
  }[]
  tasks: { start: number; duration: number }[]
  frames: number[]
}

declare global {
  interface Window {
    measurements: Measurements
  }
}

const clientDist = process.env.PERF_CLIENT_DIST
const server = await startProductionServer(
  ':memory:',
  clientDist ? resolve(clientDist) : undefined,
)
const temporary = await mkdtemp(join(tmpdir(), 'local-party-perf-'))
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PERF_CHROMIUM
    ? { executablePath: process.env.PERF_CHROMIUM }
    : {}),
})
const reducedMotion = process.env.PERF_REDUCED_MOTION === '1'
const cpuRate = Number(process.env.PERF_CPU_RATE ?? 4)
const repeat = Math.max(1, Number(process.env.PERF_REPEATS ?? 1))

try {
  const original = join(root, 'e2e/test-assets/small-video.mp4')
  const files = [original]
  const length = (await stat(original)).size
  for (const mib of [256, 512, 128, 132]) {
    const path = join(temporary, mib + 'MiB.mp4')
    const size = mib * 1024 ** 2
    await copyFile(original, path)
    const header = Buffer.alloc(8)
    header.writeUInt32BE(size - length)
    header.write('free', 4)
    const handle = await open(path, 'r+')
    await handle.write(header, 0, 8, length)
    await handle.truncate(size)
    await handle.close()
    files.push(path)
  }
  const environment = {
    node: process.version,
    browser: browser.version(),
    os: platform(),
    cpu: cpus()[0]?.model,
    logicalCpus: cpus().length,
    ramGiB: Math.round(totalmem() / 1024 ** 3),
    viewport: '1440x900',
    cpuRate,
    repeat,
    reducedMotion,
  }
  const runs = []
  for (let iteration = 0; iteration < repeat; iteration++) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
    })
    await context.addInitScript(() => {
      const data: Measurements = {
        formats: 0,
        files: [],
        tasks: [],
        frames: [],
      }
      window.measurements = data
      const locale = Date.prototype.toLocaleTimeString
      Date.prototype.toLocaleTimeString = function (
        ...args: Parameters<typeof locale>
      ) {
        data.formats++
        return locale.apply(this, args)
      }
      const getFormat = Object.getOwnPropertyDescriptor(
        Intl.DateTimeFormat.prototype,
        'format',
      )?.get
      if (!getFormat) throw Error('Missing Intl.DateTimeFormat.format getter')
      Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
        configurable: true,
        get() {
          const format: Intl.DateTimeFormat['format'] = getFormat.call(this)
          return (...args: Parameters<typeof format>) => {
            data.formats++
            return format(...args)
          }
        },
      })
      document.addEventListener(
        'change',
        event => {
          if (
            event.target instanceof HTMLInputElement &&
            event.target.id === 'hidden-file-input' &&
            event.target.files?.[0]
          ) {
            data.files.push({
              size: event.target.files[0].size,
              start: performance.now(),
            })
          }
        },
        true,
      )
      for (const [name, field] of [
        ['loadedmetadata', 'previewMs'],
        ['loadeddata', 'firstFrameMs'],
      ] as const) {
        document.addEventListener(
          name,
          event => {
            if (!(event.target instanceof HTMLVideoElement)) return
            const file = data.files.at(-1)
            if (file && file[field] === undefined)
              file[field] = performance.now() - file.start
          },
          true,
        )
      }
      new PerformanceObserver(list => {
        for (const entry of list.getEntries())
          data.tasks.push({ start: entry.startTime, duration: entry.duration })
      }).observe({ type: 'longtask', buffered: true })
    })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(server.base)
    await page.getByLabel('你的昵称').fill('性能评审')
    await page.getByRole('button', { name: '创建并进入' }).click()
    await page.waitForURL('**/room/*')
    const input = page.getByPlaceholder('聊天，或粘贴链接推荐视频')
    // Respect the per-member chat limit while filling the history, before sampling.
    for (let i = 0; i < 100; i++) {
      if (i > 0 && i % 15 === 0) await page.waitForTimeout(10_000)
      await input.fill('聊天消息 ' + i)
      await input.press('Enter')
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLInputElement>(
            'input[aria-label="聊天消息"]',
          )?.value === '',
      )
    }
    await page.waitForFunction(
      () => document.querySelectorAll('[data-message-id]').length === 100,
    )
    const dom = await page.evaluate(() => ({
      inputs: document.querySelectorAll(
        'input[placeholder="聊天，或粘贴链接推荐视频"]',
      ).length,
      messages: document.querySelectorAll('[data-message-id]').length,
      elements: document.querySelectorAll('*').length,
    }))
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate })
    const metrics = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics')
      return (name: string) => {
        const metric = metrics.find(metric => metric.name === name)
        if (!metric) throw Error('Missing Chromium metric ' + name)
        return metric.value
      }
    }
    const before = await metrics()
    const start = await page.evaluate(() => {
      window.measurements.formats = 0
      return performance.now()
    })
    await input.pressSequentially('abcdefghij', { delay: 40 })
    await page.waitForTimeout(200)
    const after = await metrics()
    const typing = {
      ...(await page.evaluate(
        start => ({
          formatCalls: window.measurements.formats,
          longTasks: window.measurements.tasks.filter(
            task => task.start >= start,
          ).length,
        }),
        start,
      )),
      scriptMs: Math.round(
        (after('ScriptDuration') - before('ScriptDuration')) * 1000,
      ),
      taskMs: Math.round(
        (after('TaskDuration') - before('TaskDuration')) * 1000,
      ),
    }
    await input.fill('')
    const video = []
    for (const path of files) {
      await page.locator('#hidden-file-input').setInputFiles(path)
      await page.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
      await page.waitForFunction(
        () => window.measurements.files.at(-1)?.previewMs !== undefined,
      )
      await page.waitForFunction(
        () => window.measurements.files.at(-1)?.firstFrameMs !== undefined,
      )
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>(
            'button[aria-label="上传字幕 (CC)"]',
          )?.disabled === false,
        null,
        { timeout: 60_000 },
      )
      video.push(
        await page.evaluate(() => {
          const file = window.measurements.files.at(-1)
          if (file?.previewMs === undefined || file.firstFrameMs === undefined)
            throw Error('Missing media timings')
          return {
            bytes: file.size,
            previewMs: Math.round(file.previewMs),
            firstFrameMs: Math.round(file.firstFrameMs),
            verifiedMs: Math.round(performance.now() - file.start),
            longTasks: window.measurements.tasks.filter(
              task => task.start >= file.start,
            ).length,
          }
        }),
      )
      console.log('media', video.at(-1))
    }
    await page.waitForTimeout(500)
    const layoutBefore = await metrics()
    await page.evaluate(() => {
      window.measurements.frames = []
      const start = performance.now()
      function frame(now: number) {
        window.measurements.frames.push(now)
        if (now - start < 550) requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    await page.getByRole('button', { name: '收起房间侧栏' }).click()
    await page.waitForTimeout(600)
    const layoutAfter = await metrics()
    const sidebar = {
      layouts: layoutAfter('LayoutCount') - layoutBefore('LayoutCount'),
      styles:
        layoutAfter('RecalcStyleCount') - layoutBefore('RecalcStyleCount'),
      jsHeapMiB: Math.round(layoutAfter('JSHeapUsedSize') / 1024 ** 2),
      ...(await page.evaluate(() => {
        const intervals = window.measurements.frames
          .flatMap((now, i, times) => {
            const previous = times[i - 1]
            return previous === undefined ? [] : [now - previous]
          })
          .sort((a, b) => a - b)
        const percentile = (p: number) =>
          Math.round(
            intervals[Math.max(0, Math.ceil(p * intervals.length) - 1)] ?? NaN,
          )
        return {
          frames: intervals.length,
          longestFrameMs: percentile(1),
          p95FrameMs: percentile(0.95),
          p99FrameMs: percentile(0.99),
          missed60Hz: intervals.filter(v => v > 25).length,
        }
      })),
    }
    const result = { cpuRate, dom, typing, video, sidebar, pageErrors: errors }
    console.log(JSON.stringify(result, null, 2))
    runs.push(result)
    if (
      errors.length ||
      dom.inputs !== 1 ||
      dom.messages !== 100 ||
      typing.formatCalls !== 0
    )
      process.exitCode = 1
    await context.close()
    if (process.env.PERF_OUTPUT)
      await writeFile(
        process.env.PERF_OUTPUT,
        JSON.stringify({ environment, runs }, null, 2),
      )
  }
  console.log('environment', JSON.stringify(environment))
} finally {
  await browser.close()
  await server.close()
  await rm(temporary, { recursive: true, force: true })
}
