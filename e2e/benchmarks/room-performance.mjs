// Production bundle performance probe. Run after pnpm build; uses only local test data.
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { copyFile, mkdtemp, open, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = fileURLToPath(new URL('../../', import.meta.url))
const require = createRequire(join(root, 'packages/server/package.json'))
const express = require('express')
const { Server } = require('socket.io')
const { registerRoomHandlers } = require(
  join(root, 'packages/server/dist/socket/roomHandler.js'),
)
const { roomStore } = require(
  join(root, 'packages/server/dist/state/roomStore.js'),
)
const dist = join(root, 'packages/client/dist')
const app = express()
app.use('/local-party', express.static(dist))
app.use('/local-party/room', (_request, response) =>
  response.sendFile(join(dist, 'index.html')),
)
const server = createServer(app)
const io = new Server(server)
io.on('connection', socket => registerRoomHandlers(io, socket))
const temporary = await mkdtemp(join(tmpdir(), 'local-party-perf-'))
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PERF_CHROMIUM
    ? { executablePath: process.env.PERF_CHROMIUM }
    : {}),
})
const cpuRate = Number(process.env.PERF_CPU_RATE ?? 4)

try {
  await new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const base = `http://127.0.0.1:${server.address().port}/local-party/`
  const original = join(root, 'e2e/test-assets/small-video.mp4')
  const files = [original]
  const length = (await stat(original)).size
  for (const mib of [256, 512]) {
    const path = join(temporary, `${mib}MiB.mp4`)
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

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  await context.addInitScript(() => {
    const data = { formats: 0, files: [], tasks: [], frames: [] }
    window.measurements = data
    const locale = Date.prototype.toLocaleTimeString
    Date.prototype.toLocaleTimeString = function (...args) {
      data.formats++
      return locale.apply(this, args)
    }
    const descriptor = Object.getOwnPropertyDescriptor(
      Intl.DateTimeFormat.prototype,
      'format',
    )
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
      configurable: true,
      get() {
        const format = descriptor.get.call(this)
        return (...args) => {
          data.formats++
          return format(...args)
        }
      },
    })
    document.addEventListener(
      'change',
      event => {
        if (
          event.target.id === 'hidden-file-input' &&
          event.target.files.length
        ) {
          data.files.push({
            size: event.target.files[0].size,
            start: performance.now(),
          })
        }
      },
      true,
    )
    document.addEventListener(
      'loadedmetadata',
      event => {
        if (!(event.target instanceof HTMLVideoElement)) return
        const file = data.files.at(-1)
        if (file && file.previewMs === undefined)
          file.previewMs = performance.now() - file.start
      },
      true,
    )
    new PerformanceObserver(list => {
      for (const entry of list.getEntries())
        data.tasks.push({ start: entry.startTime, duration: entry.duration })
    }).observe({ type: 'longtask', buffered: true })
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base)
  await page.getByText('创建房间', { exact: true }).click()
  await page.getByPlaceholder('例如: Jack').fill('性能评审')
  await page.getByRole('button', { name: '立即创建' }).click()
  await page.waitForURL('**/room/*')
  const input = page.getByPlaceholder('聊点什么...')
  for (let i = 0; i < 100; i++) {
    await input.fill(`聊天消息 ${i}`)
    await input.press('Enter')
  }
  await page.waitForFunction(
    () => document.querySelectorAll('[data-message-id]').length === 100,
  )
  const dom = await page.evaluate(() => ({
    inputs: document.querySelectorAll('input[placeholder="聊点什么..."]')
      .length,
    messages: document.querySelectorAll('[data-message-id]').length,
    elements: document.querySelectorAll('*').length,
  }))
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate })
  const metrics = async () =>
    Object.fromEntries(
      (await cdp.send('Performance.getMetrics')).metrics.map(metric => [
        metric.name,
        metric.value,
      ]),
    )
  const before = await metrics()
  const start = await page.evaluate(() => {
    window.measurements.formats = 0
    return performance.now()
  })
  await input.pressSequentially('abcdefghij', { delay: 40 })
  await page.waitForTimeout(200)
  const after = await metrics()
  const typing = await page.evaluate(
    start => ({
      formatCalls: window.measurements.formats,
      longTasks: window.measurements.tasks.filter(task => task.start >= start)
        .length,
    }),
    start,
  )
  typing.scriptMs = Math.round(
    (after.ScriptDuration - before.ScriptDuration) * 1000,
  )
  typing.taskMs = Math.round((after.TaskDuration - before.TaskDuration) * 1000)
  await input.fill('')
  const video = []
  for (const path of files) {
    await page.locator('#hidden-file-input').setInputFiles(path)
    await page.waitForFunction(
      () => window.measurements.files.at(-1)?.previewMs !== undefined,
    )
    await page.getByRole('button', { name: '分享当前视频给成员' }).waitFor()
    await page.waitForFunction(
      () =>
        !document.querySelector('button[aria-label="分享当前视频给成员"]')
          ?.disabled,
      null,
      { timeout: 60_000 },
    )
    video.push(
      await page.evaluate(() => {
        const file = window.measurements.files.at(-1)
        return {
          bytes: file.size,
          previewMs: Math.round(file.previewMs),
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
    function frame(now) {
      window.measurements.frames.push(now)
      if (now - start < 550) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await page.getByRole('button', { name: '收起房间侧栏' }).click()
  await page.waitForTimeout(600)
  const layoutAfter = await metrics()
  const sidebar = {
    layouts: layoutAfter.LayoutCount - layoutBefore.LayoutCount,
    styles: layoutAfter.RecalcStyleCount - layoutBefore.RecalcStyleCount,
    longestFrameMs: await page.evaluate(() =>
      Math.round(
        Math.max(
          ...window.measurements.frames
            .slice(1)
            .map((value, index) => value - window.measurements.frames[index]),
        ),
      ),
    ),
  }
  console.log(
    JSON.stringify(
      { cpuRate, dom, typing, video, sidebar, pageErrors: errors },
      null,
      2,
    ),
  )
  if (errors.length) process.exitCode = 1
  await context.close()
} finally {
  await browser.close()
  await new Promise(resolve => io.close(resolve))
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
  await rm(temporary, { recursive: true, force: true })
}
