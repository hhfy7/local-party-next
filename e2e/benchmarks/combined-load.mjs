// CPU/HTTP-network + real DataChannel + full resolution decode, using generated local test clips.
// Run after pnpm build; FFmpeg with libx264 and the project Playwright Chromium are required.
import { spawnSync } from 'node:child_process'
import { mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir, cpus } from 'node:os'
import { chromium, expect } from '@playwright/test'
import { startProductionServer } from '../fixtures/production-server.mjs'

const work = await mkdtemp(join(tmpdir(), 'local-party-combined-'))
const server = await startProductionServer()
const browser = await chromium.launch({ channel: 'chromium', headless: true })
const cases = [
  { width: 1920, height: 1080, mib: 132, cpu: 1, latency: 0 },
  { width: 3840, height: 2160, mib: 516, cpu: 1, latency: 0 },
  { width: 3840, height: 2160, mib: 132, cpu: 4, latency: 80 },
  ...(process.env.PERF_STRESS_ALL === '1'
    ? [{ width: 3840, height: 2160, mib: 516, cpu: 4, latency: 80 }]
    : []),
]
const results = []
function percentile(samples, p) {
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
    const guestContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
    })
    try {
      const host = await hostContext.newPage(),
        guest = await guestContext.newPage()
      const traffic = {
        events: 0,
        bytes: 0,
        diagnostics: 0,
        diagnosticBytes: 0,
      }
      for (const page of [host, guest])
        page.on('websocket', ws => {
          ws.on('framesent', ({ payload }) => {
            if (typeof payload !== 'string' || !payload.startsWith('42')) return
            traffic.events++
            traffic.bytes += Buffer.byteLength(payload)
            if (payload.includes('"diagnostic"')) {
              traffic.diagnostics++
              traffic.diagnosticBytes += Buffer.byteLength(payload)
            }
          })
        })
      const errors = []
      for (const page of [host, guest])
        page.on('pageerror', e => errors.push(e.message))
      await host.goto(server.base)
      await host.getByPlaceholder('例如: Jack').fill('性能房主')
      await host.getByRole('button', { name: '创建并进入' }).click()
      await host.waitForURL('**/room/*')
      await guest.goto(host.url())
      await guest.getByPlaceholder('例如: Jack').fill('性能成员')
      await guest.getByRole('button', { name: '进入房间' }).click()
      await expect(host.getByRole('article')).toHaveCount(2)
      const hc = await hostContext.newCDPSession(host),
        gc = await guestContext.newCDPSession(guest)
      for (const cdp of [hc, gc]) {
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
      const hv = host.locator('video')
      await expect(host.locator('[data-frame-ready="true"]')).toBeVisible({
        timeout: 60_000,
      })
      const firstFrameMs = Math.round(performance.now() - selected)
      await expect(
        host.getByRole('button', { name: '分享当前视频给成员' }),
      ).toBeEnabled({ timeout: 60_000 })
      const verifiedMs = Math.round(performance.now() - selected)
      const dimensions = await hv.evaluate(v => ({
        width: v.videoWidth,
        height: v.videoHeight,
      }))
      if (
        dimensions.width !== config.width ||
        dimensions.height !== config.height
      )
        throw new Error('Unexpected decoded dimensions')
      await hv.evaluate(async v => {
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
        const loop = now => {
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
        v => v.getVideoPlaybackQuality().totalVideoFrames,
      )
      await host.getByRole('button', { name: '分享当前视频给成员' }).click()
      await host.getByRole('button', { name: '邀请 1 位成员' }).click()
      const invite = guest
        .getByRole('log')
        .getByRole('region', { name: '文件传输' })
      const transferStart = performance.now()
      console.log('verified', verifiedMs, 'ms; awaiting transfer')
      await guest.getByRole('button', { name: /查看影片邀请/ }).click()
      await invite.getByRole('button', { name: '接受', exact: true }).click()
      const heaps = []
      let progressLoggedAt = performance.now()
      let sampling = true
      const sample = (async () => {
        while (sampling) {
          try {
            const [a, b] = await Promise.all([
              hc.send('Performance.getMetrics'),
              gc.send('Performance.getMetrics'),
            ])
            if (performance.now() - progressLoggedAt > 30000) {
              console.log(
                'progress',
                await guest
                  .getByRole('region', { name: '文件传输' })
                  .innerText(),
              )
              progressLoggedAt = performance.now()
            }
            heaps.push(
              [a, b].map(r =>
                Math.round(
                  (r.metrics.find(x => x.name === 'JSHeapUsedSize')?.value ??
                    0) /
                    1024 ** 2,
                ),
              ),
            )
          } catch {
            break
          }
          await new Promise(resolve => setTimeout(resolve, 1000))
        }
      })()
      const chat = []
      for (let i = 0; i < 10; i++) {
        const message = '负载测试 ' + i,
          start = performance.now()
        await host.getByRole('textbox', { name: '聊天消息' }).fill(message)
        await host.getByRole('button', { name: '发送消息' }).click()
        await expect(guest.getByText(message, { exact: true })).toBeVisible({
          timeout: 15_000,
        })
        chat.push(Math.round(performance.now() - start))
        if (i === 2 || i === 6) {
          await host.getByRole('button', { name: '外观' }).click()
          await host
            .getByRole('button', { name: i === 2 ? '夜场' : '日场' })
            .click()
          await host.keyboard.press('Escape')
          await host.getByRole('button', { name: '收起房间侧栏' }).click()
          await host.keyboard.press('Escape')
        }
      }
      await expect(
        guest.getByRole('region', { name: '文件传输' }).getByRole('status'),
      ).toHaveText('视频传输完成', { timeout: 420_000 })
      const transferMs = Math.round(performance.now() - transferStart)
      sampling = false
      await sample
      const storage = () =>
        guest.evaluate(async () => {
          const root = await navigator.storage.getDirectory()
          try {
            const dir = await root.getDirectoryHandle('local-party-transfers')
            const sizes = []
            for await (const handle of dir.values())
              if (handle.kind === 'file')
                sizes.push((await handle.getFile()).size)
            return sizes
          } catch {
            return []
          }
        })
      const stored = await storage()
      if (stored.length !== 1 || stored[0] !== size)
        throw Error('OPFS byte count mismatch')
      const gv = guest.locator('video')
      await expect(gv).toHaveJSProperty('videoWidth', config.width, {
        timeout: 30_000,
      })
      await expect(gv).toHaveJSProperty('paused', false, { timeout: 30_000 })
      const drift = []
      for (let i = 0; i < 8; i++) {
        await host.waitForTimeout(250)
        const [a, b] = await Promise.all(
          [hv, gv].map(v => v.evaluate(el => el.currentTime)),
        )
        drift.push(Math.round(Math.abs(a - b) * 1000))
      }
      const [hostDecode, guestDecode] = await Promise.all(
        [hv, gv].map(v =>
          v.evaluate(v => {
            const q = v.getVideoPlaybackQuality()
            return { total: q.totalVideoFrames, dropped: q.droppedVideoFrames }
          }),
        ),
      )
      const probe = await host.evaluate(() => {
        window.loadProbe.active = false
        return window.loadProbe
      })
      const frames = probe.frames
        .slice(1)
        .map((now, i) => now - probe.frames[i])
      await guest.locator('#hidden-file-input').setInputFiles(path)
      await expect.poll(storage, { timeout: 30_000 }).toEqual([])
      const result = {
        ...config,
        traffic,
        driftP95Ms: percentile(drift, 0.95),
        encodedBytes: original,
        bytes: size,
        firstFrameMs,
        verifiedMs,
        transferMs,
        mibPerSecond: Math.round((config.mib / (transferMs / 1000)) * 10) / 10,
        chatAckP95Ms: percentile(chat, 0.95),
        frameP95Ms: Math.round(percentile(frames, 0.95)),
        frameP99Ms: Math.round(percentile(frames, 0.99)),
        framesOver25ms: frames.filter(n => n > 25).length,
        longTasks: probe.longTasks.length,
        peakSampledJSHeapMiB: {
          host: Math.max(0, ...heaps.map(h => h[0])),
          guest: Math.max(0, ...heaps.map(h => h[1])),
        },
        hostDecode,
        guestDecode,
        decodeStart,
        opfsReleased: true,
        pageErrors: errors,
      }
      if (errors.length) throw Error(errors.join('; '))
      results.push(result)
      console.log(JSON.stringify(result, null, 2))
    } finally {
      await Promise.all([hostContext.close(), guestContext.close()])
    }
  }
  const report = {
    environment: {
      node: process.version,
      browser: browser.version(),
      cpu: cpus()[0]?.model,
      note: 'CPU throttle and HTTP/WebSocket network simulation via CDP; local WebRTC UDP path is not shaped by CDP.',
    },
    results,
  }
  if (process.env.PERF_COMBINED_OUTPUT)
    await writeFile(
      process.env.PERF_COMBINED_OUTPUT,
      JSON.stringify(report, null, 2),
    )
} finally {
  await browser.close()
  await server.close()
  await rm(work, { recursive: true, force: true })
}
