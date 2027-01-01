// P1-10. Run against a production build. Keep every run, including failed starts.
// The measured path forwards packets unchanged. Controls replace only the
// host clock estimate, at the boundary of this same-process test server.
import { chromium, type Page, type WebSocketRoute } from '@playwright/test'
import type { PlaybackCommand } from '../../packages/shared/src/types.ts'
import { writeFile } from 'node:fs/promises'
import { cpus, platform } from 'node:os'
import { join } from 'node:path'
import { root, startProductionServer } from '../fixtures/production-server.mts'

const mode = process.env.SYNC_MODE ?? 'measured'
if (!['measured', 'none', 'rtt'].includes(mode))
  throw Error('Invalid SYNC_MODE')
const repeats = Number(process.env.SYNC_REPEATS ?? 10)
const cases = ['normal', 'hostUp', 'guestDown', 'symmetric', 'jitter'] as const

declare global {
  interface Window {
    seeks: number[]
    started?: number
  }
}

type Scenario = (typeof cases)[number]
type Sample = [elapsedMs: number, hostMs: number, guestMs: number]
interface Run {
  scenario: Scenario
  rate: number
  errors: string[]
  rtts: number[]
  estimates: {
    kind: PlaybackCommand['kind']
    injectedMs: number
    estimatedMs: number
  }[]
  startMs?: number
  driftMs?: number[]
  timeline?: Sample[]
  median?: number
  p95?: number
  seeks?: number[]
  seekStableMs?: number | null
}

function percentile(values: number[], p: number) {
  const value = [...values].sort((a, b) => a - b)[
    Math.ceil(values.length * p) - 1
  ]
  if (value === undefined) throw Error('Missing drift samples')
  return value
}
const server = await startProductionServer()
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PERF_CHROMIUM
    ? { executablePath: process.env.PERF_CHROMIUM }
    : {}),
})
const runs: Run[] = []
const report = {
  mode,
  node: process.version,
  os: platform(),
  cpu: cpus()[0]?.model,
  browser: browser.version(),
  steadySamples: [5, 16],
  runs,
}

async function run(scenario: Scenario, rate: number) {
  const pages = await Promise.all([browser.newPage(), browser.newPage()])
  const [host, guest] = pages
  const timers = new Set<NodeJS.Timeout>()
  const rtts: number[] = []
  const estimates: Run['estimates'] = []
  const errors: string[] = []
  let playingAt: number | undefined
  function delay(hostSide: boolean, outbound: boolean) {
    if (scenario === 'symmetric') return 75
    if (scenario === 'hostUp' && hostSide && outbound) return 150
    if (scenario === 'guestDown' && !hostSide && !outbound) return 150
    if (scenario === 'jitter' && hostSide && outbound && playingAt) {
      const elapsed = Date.now() - playingAt
      if (elapsed < 1000) return 180
      if (elapsed < 3000) return 40
    }
    return 0
  }
  const result: Run = { scenario, rate, errors, rtts, estimates }
  try {
    for (const page of pages) {
      const isHost = page === host
      page.setDefaultTimeout(8000)
      page.on('pageerror', error => errors.push(error.message))
      await page.routeWebSocket(/\/socket\.io\//, client => {
        const upstream = client.connectToServer()
        const probes = new Map<string, number>()
        function forward(
          from: WebSocketRoute,
          to: WebSocketRoute,
          outbound: boolean,
        ) {
          let lastDue = 0
          from.onMessage(message => {
            const now = Date.now()
            const latency = delay(isHost, outbound)
            // Preserve wire order during transitions between jitter levels.
            lastDue = Math.max(lastDue, now + latency)
            const probe =
              isHost &&
              typeof message === 'string' &&
              message.match(/^42(\d+)\["measure_latency"/)
            if (probe && probe[1]) probes.set(probe[1], now)
            const timer = setTimeout(() => {
              timers.delete(timer)
              const ack =
                !outbound &&
                typeof message === 'string' &&
                message.match(/^43(\d+)\[/)
              if (ack && ack[1]) {
                const sent = probes.get(ack[1])
                if (sent !== undefined) rtts.push(Date.now() - sent)
                probes.delete(ack[1])
              }
              if (
                isHost &&
                outbound &&
                typeof message === 'string' &&
                message.startsWith('42["playback_command"')
              ) {
                const packet: ['playback_command', PlaybackCommand] =
                  JSON.parse(message.slice(2))
                const command = packet[1]
                if (command.state === 'playing') {
                  const received = Date.now()
                  if (mode === 'none') delete command.capturedAt
                  if (mode === 'rtt')
                    command.capturedAt = received - (rtts.at(-1) ?? 0) / 2
                  estimates.push({
                    kind: command.kind,
                    injectedMs: received - now,
                    estimatedMs:
                      command.capturedAt == null
                        ? 0
                        : received - command.capturedAt,
                  })
                  if (mode !== 'measured')
                    message = '42' + JSON.stringify(packet)
                }
              }
              to.send(message)
            }, lastDue - now)
            timers.add(timer)
          })
        }
        forward(client, upstream, true)
        forward(upstream, client, false)
      })
    }
    await host.goto(server.base)
    await host.getByLabel('你的昵称').fill('同步房主')
    await host.getByRole('button', { name: '创建并进入' }).click()
    await host.waitForURL('**/room/*')
    await guest.goto(host.url())
    await guest.getByLabel('你的昵称').fill('跟随成员')
    await guest.getByRole('button', { name: '进入房间' }).click()
    await guest.getByRole('textbox', { name: '聊天消息' }).waitFor()
    for (const page of pages) {
      await page
        .locator('#hidden-file-input')
        .setInputFiles(join(root, 'e2e/test-assets/small-video.mp4'))
      if (page === host)
        await host.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
    }
    await host
      .getByText(/2\/2 (就绪|已匹配|可播放)/)
      .first()
      .waitFor()
    await host.locator('video').evaluate((video: HTMLVideoElement, rate) => {
      video.currentTime = 2
      video.playbackRate = rate
    }, rate)
    await guest.waitForFunction(rate => {
      const video = document.querySelector('video')
      return (
        video !== null &&
        video.readyState >= 3 &&
        !video.seeking &&
        video.paused &&
        video.playbackRate === rate &&
        Math.abs(video.currentTime - 2) < 0.05
      )
    }, rate)
    await guest.locator('video').evaluate((video: HTMLVideoElement) => {
      window.seeks = []
      video.onseeking = () => window.seeks.push(video.currentTime)
      video.onplaying = () => {
        window.started ??= Date.now()
      }
    })
    playingAt = Date.now()
    const issued = await host
      .locator('video')
      .evaluate((video: HTMLVideoElement) => {
        const issued = Date.now()
        void video.play()
        return issued
      })
    await guest.waitForFunction(() => !!window.started)
    const started = await guest.evaluate(() => window.started)
    if (!started) throw Error('Missing guest start time')
    result.startMs = started - issued
    const read = (page: Page) =>
      page.evaluate(() => {
        const video = document.querySelector('video')
        if (!video || video.paused) throw Error('unexpected pause')
        return { time: video.currentTime, seeking: video.seeking }
      })
    const sample = async () => {
      const [a, b] = await Promise.all([read(host), read(guest)])
      return {
        host: a.time,
        guest: b.time,
        drift: Math.round((a.time - b.time) * 1000),
        ready: !a.seeking && !b.seeking,
      }
    }
    const samples: number[] = []
    const timeline: Sample[] = []
    result.driftMs = samples
    result.timeline = timeline
    for (let i = 0; i < 16; i++) {
      if (i) await guest.waitForTimeout(400)
      const { host: hostTime, guest: guestTime, drift } = await sample()
      samples.push(drift)
      timeline.push([
        Date.now() - issued,
        Math.round(hostTime * 1000),
        Math.round(guestTime * 1000),
      ])
    }
    // A sleeping machine can leave paused=false on two frozen video clocks.
    // Keep the samples, and report the run as failed instead of a perfect match.
    const first = timeline[0],
      last = timeline.at(-1)
    if (!first || !last) throw Error('Missing playback samples')
    const expected = (last[0] - first[0]) * rate
    if (([1, 2] as const).some(side => last[side] - first[side] < expected / 2))
      throw Error('media clock did not advance for the sampling interval')
    const steady = samples.slice(4).map(Math.abs)
    result.median = percentile(steady, 0.5)
    result.p95 = percentile(steady, 0.95)
    result.seeks = await guest.evaluate(() => window.seeks)
    const seekAt = await host.evaluate(() => {
      const video = document.querySelector('video')
      if (!video) throw Error('Missing host video')
      video.currentTime = 5
      return Date.now()
    })
    let stable = 0
    result.seekStableMs = null
    for (let i = 0; i < 20; i++) {
      await guest.waitForTimeout(100)
      const { drift, ready } = await sample()
      const elapsed = Date.now() - seekAt
      if (elapsed > 2000) break
      stable = ready && Math.abs(drift) <= 250 ? stable + 1 : 0
      if (stable === 2) {
        result.seekStableMs = elapsed
        break
      }
    }
    if (!estimates.length) throw Error('no WebSocket playback packets observed')
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  } finally {
    for (const timer of timers) clearTimeout(timer)
    await Promise.all(pages.map(page => page.close()))
  }
  return result
}

try {
  for (const scenario of cases) {
    if (process.env.SYNC_CASE && process.env.SYNC_CASE !== scenario) continue
    for (const rate of [1, 2]) {
      if (process.env.SYNC_RATE && Number(process.env.SYNC_RATE) !== rate)
        continue
      const count = scenario === 'hostUp' && rate === 2 ? repeats : 1
      for (let i = 0; i < count; i++) {
        const result = await run(scenario, rate)
        report.runs.push(result)
        console.log(JSON.stringify(result))
        if (result.errors.length) process.exitCode = 1
        if (process.env.SYNC_OUTPUT)
          await writeFile(
            process.env.SYNC_OUTPUT,
            JSON.stringify(report, null, 2),
          )
      }
    }
  }
  if (!report.runs.length) throw Error('No matching scenario or rate')
} finally {
  await browser.close()
  await server.close()
}
