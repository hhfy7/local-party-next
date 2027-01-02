import { rtcBrowserArgs } from '../fixtures/rtc-browser.ts'
// Production two-member room. Use the same MP4 for all sources, including the
// simulated online source. Transfers use a real, ordered WebRTC DataChannel.
import '../fixtures/bilibili.mts'
import { chromium, expect, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { cpus, platform } from 'node:os'
import { join } from 'node:path'
import { root, startProductionServer } from '../fixtures/production-server.mts'

const file = join(root, 'e2e/test-assets/small-video.mp4')
const bytes = await readFile(file)
const routes = (['local', 'transfer', 'online'] as const).filter(
  route =>
    !process.env.PERF_OPENING_ROUTE || process.env.PERF_OPENING_ROUTE === route,
)
if (!routes.length) throw Error('Invalid PERF_OPENING_ROUTE')
const browser = await chromium.launch({
  args: rtcBrowserArgs,
  channel: 'chromium',
  headless: true,
  ...(process.env.PERF_CHROMIUM
    ? { executablePath: process.env.PERF_CHROMIUM }
    : {}),
})
const server = await startProductionServer()
declare global {
  interface Window {
    mediaEvents: [event: string, readyState: number][]
    enteredAt?: number
    startedAt?: number
    startedFrom?: number
  }
}

interface Run {
  route: (typeof routes)[number]
  iteration: number
  recovery: boolean
  transferRequests: number
  manualStarts: number
  errors: string[]
  entryMs?: number
  readyMs?: number
  mediaAdvanceMs?: number[]
  playingMs?: number
  continuousMs?: number
  devices?: Awaited<ReturnType<typeof diagnose>>[]
  exited?: boolean
  rebuilt?: boolean
}

const runs: Run[] = []
const report = {
  browser: browser.version(),
  node: process.version,
  cpu: cpus()[0]?.model,
  os: platform(),
  bytes: bytes.length,
  runs,
}

function diagnose(page: Page) {
  return page
    .evaluate(() => {
      const video = document.querySelector('video')
      return {
        members: Array.from(
          document.querySelectorAll<HTMLElement>('.member-card'),
          card => card.title,
        ),
        transfers: Array.from(
          document.querySelectorAll<HTMLElement>('.share-card'),
          card => card.dataset.phase,
        ),
        events: window.mediaEvents,
        video: video && {
          readyState: video.readyState,
          time: video.currentTime,
          paused: video.paused,
          seeking: video.seeking,
          error: video.error?.code,
        },
      }
    })
    .catch((diagnostic: unknown) => ({
      error:
        diagnostic instanceof Error ? diagnostic.message : String(diagnostic),
    }))
}

async function setup(page: Page, errors: string[]) {
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.route('https://i0.hdslb.com/**', route =>
    route.fulfill({
      path: join(root, 'docs/assets/stills/afterglow.webp'),
      contentType: 'image/webp',
    }),
  )
  await page.route('https://test.bilivideo.com/**', route => {
    const range = /^bytes=(\d+)-(\d*)/.exec(
      route.request().headers().range ?? '',
    )
    const start = Number(range?.[1] || 0)
    const end = Math.min(
      Number(range?.[2] || bytes.length - 1),
      bytes.length - 1,
    )
    return route.fulfill({
      status: 206,
      contentType: 'video/mp4',
      headers: {
        'accept-ranges': 'bytes',
        'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length,
      },
      body: bytes.subarray(start, end + 1),
    })
  })
  await page.addInitScript(() => {
    window.mediaEvents = []
    for (const event of [
      'loadedmetadata',
      'loadeddata',
      'seeked',
      'canplay',
      'error',
    ])
      document.addEventListener(
        event,
        e => {
          if (e.target instanceof HTMLVideoElement)
            window.mediaEvents.push([event, e.target.readyState])
        },
        true,
      )
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[aria-label="聊天消息"]')) return
      window.enteredAt = Date.now()
      observer.disconnect()
    })
    observer.observe(document, { childList: true, subtree: true })
    for (const event of ['waiting', 'pause', 'ended', 'seeking', 'playing'])
      document.addEventListener(
        event,
        e => {
          if (e.target instanceof HTMLVideoElement) {
            window.startedAt = event === 'playing' ? Date.now() : 0
            window.startedFrom = e.target.currentTime
          }
        },
        true,
      )
  })
}

async function play(pages: [Page, Page], result: Run) {
  const { route, recovery } = result
  const [host, guest] = pages
  const started = Date.now()
  if (recovery) await guest.reload()
  else {
    await guest.goto(host.url())
    await guest.getByLabel('你的昵称').fill('成员')
    await guest.getByRole('button', { name: '进入房间' }).click()
  }
  await guest.getByRole('textbox', { name: '聊天消息' }).waitFor()
  const entered = await guest.evaluate(() => window.enteredAt)
  if (entered === undefined) throw Error('Missing room entry time')
  result.entryMs = entered - started
  await expect(host.getByRole('article')).toHaveCount(2)
  if (!recovery) {
    if (route === 'online') {
      await host.getByRole('button', { name: '粘贴视频链接' }).click()
      await host
        .getByLabel('视频链接')
        .fill('https://www.bilibili.com/video/BV1PnnK61E6r')
      await host.getByRole('button', { name: '选这部' }).click()
    } else {
      await host.locator('#hidden-file-input').setInputFiles(file)
      await host.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
    }
  }
  if (route === 'local') {
    await guest.locator('#hidden-file-input').setInputFiles(file)
  } else if (route === 'transfer') {
    await host.getByRole('button', { name: /^分享给成员 · / }).click()
    await guest
      .getByRole('log')
      .getByRole('button', { name: '接受', exact: true })
      .click()
    result.transferRequests++
  }
  await host
    .getByText(/2\/2 (就绪|已匹配|可播放)/)
    .first()
    .waitFor({ timeout: 60000 })
  await Promise.all(
    pages.map(p =>
      p.waitForFunction(() => {
        const video = document.querySelector('video')
        return video !== null && video.readyState >= 2 && !video.seeking
      }),
    ),
  )
  result.readyMs = Date.now() - entered
  await host.getByRole('button', { name: '播放', exact: true }).click()
  const catchUp = guest.getByRole('button', { name: '点击播放并追赶' })
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (await catchUp.isVisible()) {
      await catchUp.click()
      result.manualStarts++
    }
    const starts = await Promise.all(
      pages.map(page =>
        page.evaluate(() => {
          const video = document.querySelector('video')
          return video &&
            !video.paused &&
            !video.seeking &&
            video.readyState >= 3 &&
            window.startedAt &&
            window.startedFrom !== undefined
            ? {
                at: window.startedAt,
                elapsed: video.currentTime - window.startedFrom,
              }
            : null
        }),
      ),
    )
    if (starts.every(start => start !== null)) {
      const lastStart = Math.max(...starts.map(start => start.at))
      if (Date.now() - lastStart >= 5000) {
        result.mediaAdvanceMs = starts.map(start =>
          Math.round(start.elapsed * 1000),
        )
        if (result.mediaAdvanceMs.some(ms => ms < 4750))
          throw Error('Video clock stalled during the five-second interval')
        result.playingMs = lastStart - entered
        result.continuousMs = result.playingMs + 5000
        await host.getByRole('button', { name: '暂停', exact: true }).click()
        await expect(guest.locator('video')).toHaveJSProperty('paused', true)
        return
      }
    }
    await guest.waitForTimeout(100)
  }
  throw Error('No five-second interval of uninterrupted playback')
}

try {
  for (let i = 0; i < Number(process.env.PERF_REPEATS ?? 3); i++) {
    for (const route of routes) {
      const pages = await Promise.all([browser.newPage(), browser.newPage()])
      const [host, guest] = pages
      const errors: string[] = []
      try {
        await Promise.all(pages.map(page => setup(page, errors)))
        await host.goto(server.base)
        await host.getByLabel('你的昵称').fill('房主')
        await host.getByRole('button', { name: '创建并进入' }).click()
        await host.waitForURL('**/room/*')
        const room = host.url()
        for (const recovery of [false, true]) {
          const result: Run = {
            route,
            iteration: i + 1,
            recovery,
            transferRequests: 0,
            manualStarts: 0,
            errors: [],
          }
          try {
            await play(pages, result)
          } catch (error) {
            errors.push(error instanceof Error ? error.message : String(error))
            // Distinguish signalling, delivery, decode and playback failures.
            // No media URLs, room numbers or member identities in the report.
            result.devices = await Promise.all(pages.map(diagnose))
          }
          result.errors = errors.splice(0)
          result.exited = !guest.url().includes('/room/')
          result.rebuilt = host.url() !== room
          report.runs.push(result)
          console.log(JSON.stringify(result))
          if (process.env.PERF_OPENING_OUTPUT)
            await writeFile(
              process.env.PERF_OPENING_OUTPUT,
              JSON.stringify(report, null, 2),
            )
          if (result.errors.length || result.exited || result.rebuilt) {
            process.exitCode = 1
            break
          }
        }
      } finally {
        await Promise.all(pages.map(p => p.close()))
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}
