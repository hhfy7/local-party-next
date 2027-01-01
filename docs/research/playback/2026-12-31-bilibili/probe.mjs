// Production client + public video, two isolated contexts. No CDN URLs in output.
import { chromium } from '@playwright/test'
import { startProductionServer } from '../../../../e2e/fixtures/production-server.mts'
import { setTimeout as sleep } from 'node:timers/promises'

const [mode, kb = '130', seconds = '70', pre = '0'] = process.argv.slice(2)
const adaptive = pre === 'until5'
if (!['base', 'host', 'member', 'free', 'delay', 'guard'].includes(mode))
  throw Error('pick base | host | member | free | delay | guard')
if (
  ![kb, seconds, adaptive ? 0 : pre].every(
    n => Number.isFinite(+n) && +n >= 0,
  ) ||
  +seconds === 0 ||
  (['host', 'member', 'free'].includes(mode) && +kb === 0)
)
  throw Error('invalid kB/s, duration or preload')
const url = 'https://b23.tv/Y6Launv'
const server = await startProductionServer()
const browser = await chromium.launch({
  channel: 'chromium',
  executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  proxy: process.env.HTTPS_PROXY && {
    server: process.env.HTTPS_PROXY,
    bypass: '127.0.0.1',
  },
})
const results = {
  mode,
  kBps: +kb,
  seconds: +seconds,
  pre: adaptive ? 0 : +pre,
  browser: browser.version(),
  network: [],
  messages: [],
}
const [host, member] = await Promise.all([browser.newPage(), browser.newPage()])
const timers = new Set()
let start
function observe() {
  const v = document.querySelector('video')
  const samples = []
  const gaps = []
  let previous,
    first,
    count = 0
  function frame(_now, { mediaTime }) {
    const at = Date.now()
    first ??= at
    if (previous && at - previous.at >= 500)
      gaps.push([previous.at, at, previous.time, mediaTime])
    previous = { at, time: mediaTime }
    count++
    v.requestVideoFrameCallback(frame)
  }
  function aheadSeconds() {
    const b = v.buffered,
      t = v.currentTime
    let ahead = 0
    for (let i = 0; i < b.length; i++)
      if (b.start(i) <= t && t <= b.end(i)) ahead = b.end(i) - t
    return ahead
  }
  window.aheadSeconds = aheadSeconds
  function sample(type) {
    const t = v.currentTime
    const ahead = aheadSeconds()
    const q = v.getVideoPlaybackQuality()
    samples.push([
      Date.now(),
      type,
      +t.toFixed(3),
      +ahead.toFixed(3),
      v.readyState,
      +v.paused,
      +v.seeking,
      +v.playbackRate.toFixed(3),
      count,
      q.droppedVideoFrames,
    ])
  }
  v.requestVideoFrameCallback(frame)
  for (const kind of [
    'play',
    'playing',
    'waiting',
    'pause',
    'seeking',
    'seeked',
    'ratechange',
    'error',
    'stalled',
    'emptied',
  ])
    v.addEventListener(kind, () => sample(kind))
  sample('ready')
  setInterval(() => sample('tick'), 500)
  window.endProbe = () => {
    sample('end')
    return {
      size: [v.videoWidth, v.videoHeight],
      duration: v.duration,
      samples,
      gaps,
      first,
      previous,
    }
  }
}
try {
  for (const page of [host, member]) {
    const role = page === host ? 'host' : 'member'
    const limit = role === mode || (role === 'member' && mode === 'free')
    if (limit) {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Network.enable')
      const { ruleIds } = await cdp.send(
        'Network.emulateNetworkConditionsByRule',
        {
          offline: false,
          matchedNetworkConditions: ['bilivideo.com', 'akamaized.net'].map(
            domain => ({
              urlPattern: 'https://*.' + domain + '/*',
              latency: 0,
              downloadThroughput: +kb * 1000,
              uploadThroughput: -1,
            }),
          ),
        },
      )
      cdp.on('Network.requestWillBeSentExtraInfo', e => {
        if (ruleIds.includes(e.appliedNetworkConditionsId))
          results.network.push([Date.now(), role, 'limited'])
      })
    }
    page.on('response', r => {
      if (r.request().resourceType() === 'media')
        results.network.push([
          Date.now(),
          role,
          r.status(),
          r.headers()['content-range'],
        ])
    })
    page.on('requestfailed', r => {
      if (r.resourceType() === 'media')
        results.network.push([Date.now(), role, r.failure()?.errorText])
    })
    if (role === 'member')
      await page.routeWebSocket(/\/socket\.io\//, client => {
        const upstream = client.connectToServer()
        let lastDue = 0
        upstream.onMessage(raw => {
          let action,
            lag = 0
          if (
            typeof raw === 'string' &&
            raw.startsWith('42["playback_updated"')
          ) {
            const { kind, state, timestamp, sequence } = JSON.parse(
              raw.slice(2),
            )[1]
            action = [kind, state, +timestamp.toFixed(3), sequence]
            if (kind === 'heartbeat' && state === 'playing' && start) {
              if (mode === 'free') {
                results.messages.push([Date.now(), ...action, 'dropped'])
                return
              }
              if (
                (mode === 'delay' || mode === 'guard') &&
                Date.now() - start > 3000 &&
                sequence % 2 === 0
              )
                lag = 1800
            }
          }
          const now = Date.now()
          lastDue = Math.max(now + lag, lastDue)
          function deliver() {
            // Test-only counterfactual. The proxy knows which periodic packets
            // it delayed. Production would have to estimate freshness.
            if (mode === 'guard' && lag > 1000) {
              results.messages.push([
                Date.now(),
                ...action,
                'dropped',
                Date.now() - now,
              ])
              return
            }
            if (action)
              results.messages.push([Date.now(), ...action, Date.now() - now])
            client.send(raw)
          }
          if (lastDue === now) deliver()
          else timers.add(setTimeout(deliver, lastDue - now))
        })
      })
    page.setDefaultTimeout(22000)
    await page.goto(page === host ? server.base : host.url())
    await page.getByLabel('你的昵称').fill(role)
    await page
      .getByRole('button', { name: page === host ? '创建并进入' : '进入房间' })
      .click()
    await page.waitForURL(/room\//)
  }
  await host.getByRole('button', { name: '粘贴选片' }).click()
  await host.getByLabel('视频链接').fill(url)
  await host.getByRole('button', { name: '放入房间' }).click()
  await host.getByText('2/2 可播放').waitFor({ timeout: 60000 })
  await Promise.all([host, member].map(p => p.evaluate(observe)))
  if (adaptive) {
    // Lab-only: both elements are observable here. This is not a room lock.
    const ready = performance.now()
    results.prePolicy = 'until5'
    for (;;) {
      const ahead = await Promise.all(
        [host, member].map(p => p.evaluate(() => window.aheadSeconds())),
      )
      const elapsed = performance.now() - ready
      if (Math.min(...ahead) >= 5 || elapsed >= 6000) {
        results.pre = elapsed / 1000
        results.atDecision = ahead
        break
      }
      await sleep(Math.min(100, 6000 - elapsed))
    }
  } else await sleep(+pre * 1000)
  start = results.start = Date.now()
  await host.locator('.player-picture').click()
  await sleep(+seconds * 1000 - (Date.now() - start))
  const capture = await Promise.all(
    [host, member].map(p => p.evaluate(() => window.endProbe())),
  )
  results.host = capture[0]
  results.member = capture[1]
  if (
    ['host', 'member', 'free'].includes(mode) &&
    !results.network.some(row => row[2] === 'limited')
  )
    throw Error('CDN rule not applied')
  if (
    !capture.every(r => r.samples.some(s => s[1] === 'playing')) ||
    !results.messages.some(m => m[1] === 'heartbeat')
  )
    throw Error('Incomplete playback or socket trace')
} catch (error) {
  results.error = error.name
  console.error(error.message.split('\n')[0].replace(/https?:\S+/g, '[url]'))
  process.exitCode = 1
} finally {
  for (const timer of timers) clearTimeout(timer)
  await browser.close()
  await server.close()
  console.log('RESULT', JSON.stringify(results))
}
