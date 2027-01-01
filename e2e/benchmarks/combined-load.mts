import { rtcBrowserArgs } from '../fixtures/rtc-browser.ts'
// CPU/HTTP-network + real DataChannel + full resolution decode, using generated local test clips.
// Run after pnpm build; FFmpeg with libx264 and the project Playwright Chromium are required.
import { spawnSync } from 'node:child_process'
import { mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir, cpus } from 'node:os'
import { chromium, expect, type Page } from '@playwright/test'
import { startProductionServer } from '../fixtures/production-server.mts'

interface Load {
  cpu: number
  latency: number
  receivers?: number
}

interface Scenario extends Load {
  scenario?: string
  width: number
  height: number
  mib: number
}

declare global {
  interface Window {
    loadProbe: {
      frames: number[]
      longTasks: number[]
      start: number
      active: boolean
    }
  }
}

const work = await mkdtemp(join(tmpdir(), 'local-party-combined-'))
const server = await startProductionServer(join(work, 'local-party.sqlite'))
const browser = await chromium.launch({
  args: rtcBrowserArgs,
  ...(process.env.PLAYWRIGHT_CHROMIUM && {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  }),
  channel: 'chromium',
  headless: true,
})
const matrix: Record<string, Load> = {
  normal: { cpu: 1, latency: 0 },
  cpu: { cpu: 4, latency: 0 },
  network: { cpu: 1, latency: 80 },
  dual: { cpu: 1, latency: 0, receivers: 2 },
}
const scenarios = process.env.PERF_TRANSFER_MATRIX
const cases: Scenario[] = scenarios
  ? (scenarios === '1' ? Object.keys(matrix) : scenarios.split(',')).map(
      scenario => {
        const load = Object.hasOwn(matrix, scenario)
          ? matrix[scenario]
          : undefined
        if (!load) throw Error('Unknown transfer scenario ' + scenario)
        return {
          width: 1920,
          height: 1080,
          mib: 132,
          scenario,
          ...load,
        }
      },
    )
  : [
      { width: 1920, height: 1080, mib: 132, cpu: 1, latency: 0 },
      { width: 3840, height: 2160, mib: 516, cpu: 1, latency: 0 },
      { width: 3840, height: 2160, mib: 132, cpu: 4, latency: 80 },
      ...(process.env.PERF_STRESS_ALL === '1'
        ? [{ width: 3840, height: 2160, mib: 516, cpu: 4, latency: 80 }]
        : []),
    ]
const results = []
function percentile(samples: number[], p: number) {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0
}
try {
  for (const config of cases) {
    console.log('Scenario', config)
    const path = join(work, `${config.height}p.mp4`)
    const encode = spawnSync(
      process.env.FFMPEG ?? 'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=size=${config.width}x${config.height}:rate=30`,
        '-t',
        '12',
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-preset',
        'ultrafast',
        '-crf',
        '30',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        path,
      ],
      { stdio: 'inherit' },
    )
    if (encode.status !== 0)
      throw new Error('FFmpeg test clip generation failed')
    const original = (await stat(path)).size,
      size = config.mib * 1024 ** 2
    if (original >= size - 8)
      throw new Error('Test clip exceeds target file size')
    const header = Buffer.alloc(8)
    header.writeUInt32BE(size - original)
    header.write('free', 4)
    const file = await open(path, 'r+')
    try {
      await file.write(header, 0, 8, original)
      await file.truncate(size)
    } finally {
      await file.close()
    }
    const hostContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    })
    const guestContexts = await Promise.all(
      Array.from({ length: config.receivers ?? 1 }, () =>
        browser.newContext({ viewport: { width: 390, height: 844 } }),
      ),
    )
    let sampling = true
    const progress: { elapsedMs: number; receivers: string[] }[] = []
    try {
      const host = await hostContext.newPage(),
        guests = await Promise.all(
          guestContexts.map(context => context.newPage()),
        )
      const errors: string[] = []
      const traffic = {
        events: 0,
        bytes: 0,
        diagnostics: 0,
        diagnosticBytes: 0,
      }
      for (const page of [host, ...guests]) {
        page.on('pageerror', e => errors.push(e.message))
        page.on('websocket', ws => {
          ws.on('framesent', ({ payload }) => {
            if (typeof payload !== 'string' || !payload.startsWith('42')) return
            traffic.events++
            traffic.bytes += Buffer.byteLength(payload)
            if (/^42\d*\["diagnostic",/.test(payload)) {
              traffic.diagnostics++
              traffic.diagnosticBytes += Buffer.byteLength(payload)
            }
          })
        })
      }
      await host.goto(server.base)
      await host.getByLabel('你的昵称').fill('性能房主')
      await host.getByRole('button', { name: '创建并进入' }).click()
      await host.waitForURL('**/room/*')
      for (const [i, page] of guests.entries()) {
        await page.goto(host.url())
        await page.getByLabel('你的昵称').fill('性能成员' + (i + 1))
        await page.getByRole('button', { name: '进入房间' }).click()
      }
      await expect(host.getByRole('article')).toHaveCount(1 + guests.length)
      const sessions = await Promise.all(
        [host, ...guests].map(page => page.context().newCDPSession(page)),
      )
      for (const cdp of sessions) {
        await cdp.send('Performance.enable')
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: config.cpu })
        if (config.latency) {
          await cdp.send('Network.enable')
          await cdp.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: config.latency,
            downloadThroughput: 5 * 1024 ** 2,
            uploadThroughput: 2 * 1024 ** 2,
            connectionType: 'wifi',
          })
        }
      }
      const selected = performance.now()
      await host.locator('#hidden-file-input').setInputFiles(path)
      await host.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
      const hv = host.locator('video')
      await expect(host.locator('[data-frame-ready="true"]')).toBeVisible({
        timeout: 60_000,
      })
      const firstFrameMs = Math.round(performance.now() - selected)
      const share = host.getByRole('button', {
        name: guests.length === 1 ? /^分享给性能成员1 · / : '分享影片给成员',
      })
      await expect(share).toBeEnabled({ timeout: 60_000 })
      const verifiedMs = Math.round(performance.now() - selected)
      const dimensions = await hv.evaluate((v: HTMLVideoElement) => ({
        width: v.videoWidth,
        height: v.videoHeight,
      }))
      if (
        dimensions.width !== config.width ||
        dimensions.height !== config.height
      )
        throw new Error('Unexpected decoded dimensions')
      await hv.evaluate(async (v: HTMLVideoElement) => {
        v.muted = true
        v.loop = true
        await v.play()
      })
      await host.evaluate(() => {
        window.loadProbe = {
          frames: [],
          longTasks: [],
          start: performance.now(),
          active: true,
        }
        const loop = (now: number) => {
          if (!window.loadProbe.active) return
          window.loadProbe.frames.push(now)
          requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
        new PerformanceObserver(list => {
          for (const task of list.getEntries())
            window.loadProbe.longTasks.push(task.duration)
        }).observe({ type: 'longtask' })
      })
      const decodeStart = await hv.evaluate(
        (v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames,
      )
      await share.click()
      if (guests.length > 1) {
        for (const i of guests.keys())
          await host.getByLabel('邀请 性能成员' + (i + 1)).check()
        await host
          .getByRole('button', { name: '邀请 ' + guests.length + ' 位成员' })
          .click()
      }
      const invite = (page: Page, i: number) => {
        const cards = page
          .getByRole('log')
          .getByRole('region', { name: '文件传输' })
        return guests.length === 1
          ? cards
          : cards.filter({ hasText: '性能成员' + (i + 1) })
      }
      const exerciseRoom = async () => {
        await Promise.all(
          guests.map((page, i) =>
            invite(page, i)
              .getByRole('button', { name: '接受', exact: true })
              .click(),
          ),
        )
        const chat = []
        for (let i = 0; i < 10; i++) {
          const message = '负载测试 ' + i,
            start = performance.now()
          await host.getByRole('textbox', { name: '聊天消息' }).fill(message)
          await host.getByRole('button', { name: '发送消息' }).click()
          await Promise.all(
            guests.map(page =>
              expect(page.getByText(message, { exact: true })).toBeVisible({
                timeout: 15_000,
              }),
            ),
          )
          chat.push(Math.round(performance.now() - start))
          if (i === 2 || i === 6) {
            await host.getByRole('button', { name: '外观' }).click()
            await host.getByRole('switch', { name: '夜场模式' }).click()
            await host.keyboard.press('Escape')
            await host.getByRole('button', { name: '收起房间侧栏' }).click()
            await host.keyboard.press('Escape')
          }
        }
        return chat
      }
      const waitForDelivery = async () => {
        await Promise.all(
          guests.map((page, i) =>
            expect(invite(page, i).getByRole('status')).toHaveText(
              '视频传输完成',
              { timeout: 420_000 },
            ),
          ),
        )
        return Math.round(performance.now() - transferStart)
      }

      console.log('verified', verifiedMs, 'ms; awaiting transfer')
      const transferStart = performance.now()
      const heaps: number[][] = []
      let progressLoggedAt = performance.now()
      const sample = (async () => {
        while (sampling) {
          try {
            const metrics = await Promise.all(
              sessions.map(cdp => cdp.send('Performance.getMetrics')),
            )
            if (performance.now() - progressLoggedAt > 30000) {
              const snapshot = {
                elapsedMs: Math.round(performance.now() - transferStart),
                receivers: await Promise.all(
                  guests.map((page, i) => invite(page, i).innerText()),
                ),
              }
              progress.push(snapshot)
              console.log('progress', snapshot)
              progressLoggedAt = performance.now()
            }
            heaps.push(
              metrics.map(r =>
                Math.round(
                  (r.metrics.find(x => x.name === 'JSHeapUsedSize')?.value ??
                    0) /
                    1024 ** 2,
                ),
              ),
            )
          } catch (error) {
            if (sampling)
              errors.push(
                'Sampling failed: ' +
                  (error instanceof Error ? error.message : String(error)),
              )
            break
          }
          await new Promise(resolve => setTimeout(resolve, 1000))
        }
      })()
      // Start the deadline before accepting. Slow chat or theme changes
      // must not extend the deadline or inflate the measured transfer time.
      const [transferMs, chat] = await Promise.all([
        waitForDelivery(),
        exerciseRoom(),
      ])
      sampling = false
      await sample
      const storage = (page: Page) =>
        page.evaluate(async () => {
          const root = await navigator.storage.getDirectory()
          try {
            const dir = await root.getDirectoryHandle('local-party-transfers')
            const sizes = []
            for await (const handle of dir.values())
              if (handle.kind === 'file')
                sizes.push((await handle.getFile()).size)
            return sizes
          } catch (error) {
            if (error instanceof DOMException && error.name === 'NotFoundError')
              return []
            throw error
          }
        })
      const guestVideos = []
      for (const page of guests) {
        const video = page.locator('video')
        guestVideos.push(video)
        const stored = await storage(page)
        if (stored.length !== 1 || stored[0] !== size)
          throw Error('OPFS byte count mismatch')
        await expect(video).toHaveJSProperty('videoWidth', config.width, {
          timeout: 30_000,
        })
        await expect(video).toHaveJSProperty('paused', false, {
          timeout: 30_000,
        })
      }
      await host.waitForTimeout(2000)
      const [hostDecode, guestDecode, otherDecode] = await Promise.all(
        [hv, ...guestVideos].map(v =>
          v.evaluate((v: HTMLVideoElement) => {
            const q = v.getVideoPlaybackQuality()
            return { total: q.totalVideoFrames, dropped: q.droppedVideoFrames }
          }),
        ),
      )
      const probe = await host.evaluate(() => {
        window.loadProbe.active = false
        return window.loadProbe
      })
      const frames = probe.frames.flatMap((now, i, times) => {
        const previous = times[i - 1]
        return previous === undefined ? [] : [now - previous]
      })
      for (const page of guests) {
        await page.locator('#hidden-file-input').setInputFiles(path)
        await expect.poll(() => storage(page), { timeout: 30_000 }).toEqual([])
      }
      const result = {
        ...config,
        encodedBytes: original,
        bytes: size,
        firstFrameMs,
        verifiedMs,
        transferMs,
        mibPerSecond:
          Math.round(
            ((guests.length * config.mib) / (transferMs / 1000)) * 10,
          ) / 10,
        chat,
        chatAckP95Ms: percentile(chat, 0.95),
        frameP95Ms: Math.round(percentile(frames, 0.95)),
        frameP99Ms: Math.round(percentile(frames, 0.99)),
        framesOver25ms: frames.filter(n => n > 25).length,
        longTasks: probe.longTasks.length,
        peakSampledJSHeapMiB: {
          host: Math.max(0, ...heaps.map(h => h[0] ?? 0)),
          guest: Math.max(0, ...heaps.map(h => h[1] ?? 0)),
          ...(otherDecode && {
            guest2: Math.max(0, ...heaps.map(h => h[2] ?? 0)),
          }),
        },
        hostDecode,
        guestDecode,
        otherDecode,
        traffic,
        decodeStart,
        opfsReleased: true,
        pageErrors: errors,
      }
      if (errors.length) throw Error(errors.join('; '))
      results.push(result)
      console.log(JSON.stringify(result, null, 2))
    } catch (error) {
      results.push({
        ...config,
        failure: error instanceof Error ? error.message : String(error),
        progress,
      })
      console.error(error)
      process.exitCode = 1
    } finally {
      sampling = false
      await Promise.all(
        [hostContext, ...guestContexts].map(context => context.close()),
      )
    }
    const report = {
      environment: {
        node: process.version,
        browser: browser.version(),
        cpu: cpus()[0]?.model,
        note: 'CDP CPU and network simulation. No independent UDP traffic shaper. Throughput is measured end to end.',
      },
      results,
    }
    if (process.env.PERF_COMBINED_OUTPUT)
      await writeFile(
        process.env.PERF_COMBINED_OUTPUT,
        JSON.stringify(report, null, 2),
      )
  }
} finally {
  await browser.close()
  await server.close()
  await rm(work, { recursive: true, force: true })
}
