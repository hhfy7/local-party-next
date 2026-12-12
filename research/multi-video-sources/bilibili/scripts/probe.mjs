// Node 24.5+   In a project with @playwright/test installed:
// node --use-env-proxy /path/to/probe.mjs > results.jsonl
// No media proxy, custom media headers or signed URLs in the output.
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { existsSync } from 'node:fs'
import { resolve } from './resolve.mjs'

const { chromium } = createRequire(process.cwd() + '/package.json')(
  '@playwright/test',
)
const offsets = (process.env.TIMES || '0,60,180,300').split(',').map(Number)
if (
  offsets.length > 10 ||
  offsets[0] !== 0 ||
  offsets.some(
    (v, i) =>
      !Number.isInteger(v) || v > 3600 || (i && v - offsets[i - 1] < 30),
  )
)
  throw Error(
    'TIMES must start at 0 with gaps >= 30 seconds, at most 10 samples within 1 h',
  )
const video = 'BV1B7411m7LV'
const hash = x => createHash('sha256').update(x).digest('hex').slice(0, 16)
const stamp = () => new Date().toISOString()
const log = data => console.log(JSON.stringify({ at: stamp(), ...data }))
const server = createServer((req, res) => {
  if (req.url === '/test-403.mp4') {
    res.writeHead(403, { 'Content-Type': 'video/mp4' })
    res.end('Test only')
    return
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(
    '<video controls preload="metadata"></video><button>Play</button><script>const v=document.querySelector("video");document.querySelector("button").onclick=()=>v.play().catch(()=>{})</script>',
  )
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = 'http://127.0.0.1:' + server.address().port
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM ||
  (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const browsers = []
const info = src => ({
  id: hash(src.url),
  host: new URL(src.url).hostname,
  ageS: Math.round((Date.now() - src.since) / 1000),
  ttlS: src.deadline ? src.deadline - Math.floor(Date.now() / 1000) : null,
})

async function open(browser, peer) {
  const page = await browser.newPage()
  const cdp = await page.context().newCDPSession(page)
  const requests = new Map()
  let network = []
  await cdp.send('Network.enable')
  cdp.on('Network.requestWillBeSent', ({ requestId, request, type }) => {
    if (type !== 'Media') return
    const entry = {
      id: hash(request.url),
      range: request.headers.Range ?? request.headers.range,
      ref: request.headers.Referer ?? request.headers.referer,
      t: stamp(),
    }
    requests.set(requestId, entry)
    network.push(entry)
  })
  cdp.on(
    'Network.responseReceivedExtraInfo',
    ({ requestId, statusCode, headers }) => {
      const entry = requests.get(requestId)
      if (!entry) return
      const h = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
      )
      Object.assign(entry, {
        status: statusCode,
        mime: h['content-type'],
        bytes: h['content-range'],
        cache: h['eo-cache-status'],
      })
    },
  )
  cdp.on('Network.responseReceived', ({ requestId, response: r }) => {
    const entry = requests.get(requestId)
    if (entry) {
      entry.status ??= r.status
      entry.diskCache = r.fromDiskCache
    }
  })
  cdp.on('Network.loadingFailed', ({ requestId, errorText }) => {
    const entry = requests.get(requestId)
    if (entry) entry.failure = errorText
  })
  await page.goto(origin)
  return {
    page,
    peer,
    take() {
      const out = network
      network = []
      return out
    },
  }
}
async function attempt(client, src, phase, seek = 0, changeSource = true) {
  const { page, peer } = client
  const atStart = info(src)
  const before = await page.evaluate(() => {
    const v = document.querySelector('video')
    return Array.from({ length: v.buffered.length }, (_, j) => [
      v.buffered.start(j),
      v.buffered.end(j),
    ])
  })
  if (changeSource)
    await page.evaluate(u => {
      document.querySelector('video').src = u
    }, src.url)
  if (seek)
    await page.evaluate(s => {
      document.querySelector('video').currentTime = s
    }, seek)
  await page.click('button', { timeout: 4000 })
  await page
    .waitForFunction(
      s => {
        const v = document.querySelector('video')
        return (
          v.error ||
          (!v.seeking &&
            !v.paused &&
            v.readyState >= 2 &&
            v.currentTime >= s + 0.65)
        )
      },
      seek,
      { timeout: 11000 },
    )
    .catch(() => {})
  const state = await page.evaluate(() => {
    const v = document.querySelector('video')
    const result = {
      mediaError: v.error?.code ?? null,
      width: v.videoWidth,
      height: v.videoHeight,
      pos: v.currentTime,
      audioBytes: v.webkitAudioDecodedByteCount,
      frames: v.getVideoPlaybackQuality().totalVideoFrames,
      seeking: v.seeking,
      playing: !v.paused && v.readyState >= 2,
    }
    v.pause()
    return result
  })
  const ok =
    !state.mediaError &&
    !state.seeking &&
    state.playing &&
    state.pos >= seek + 0.6 &&
    state.width > 0 &&
    state.frames > 0 &&
    state.audioBytes > 0
  log({
    phase,
    peer,
    ...atStart,
    seek,
    before,
    ...state,
    ok,
    network: client.take(),
  })
  return ok
}
async function pair() {
  return Promise.all(browsers.map((b, i) => open(b, i + 1)))
}
async function close(group) {
  await Promise.all(group.map(c => c.page.close()))
}
async function test(group, src, phase, seek = 0, change = true) {
  return Promise.all(group.map(c => attempt(c, src, phase, seek, change)))
}
async function getSource() {
  const src = await resolve(video)
  if (src.cid !== 168325345 || src.p !== 1) throw Error('unexpected part')
  src.since = Date.now()
  log({
    phase: 'resolved',
    ...info(src),
    quality: src.quality,
    file: new URL(src.url).pathname.split('/').pop(),
  })
  return src
}
// Simulate two members joining at 465 s. A single initial click per player.
// Chromium's own media error is the only automatic trigger. One refresh maximum.
async function recovery(initial) {
  const group = await pair()
  let renewal,
    count = 0
  function sharedRefresh() {
    if (!renewal) {
      count++
      renewal = getSource()
    }
    return renewal
  }
  log({ phase: 'join', ...info(initial), target: 465 })
  await Promise.all(
    group.map(async c => {
      const { page, peer } = c
      await page.exposeFunction('retrySource', async code => {
        log({
          phase: 'failed',
          peer,
          ...info(initial),
          mediaError: code,
          network: c.take(),
        })
        try {
          return (await sharedRefresh()).url
        } catch {
          return null
        }
      })
      await page.evaluate(u => {
        const v = document.querySelector('video')
        const btn = document.querySelector('button')
        let retried = false
        window.stats = { clicks: 0 }
        function load(url) {
          v.src = url
          v.onloadedmetadata = () => {
            v.currentTime = 465
          }
          v.play().catch(e => {
            if (e.name === 'NotAllowedError') window.stats.failure = e.name
          })
        }
        v.onerror = async () => {
          const code = v.error?.code
          if (retried || ![2, 4].includes(code)) {
            window.stats.failure = 'media-' + code
            return
          }
          retried = true
          const replacement = await window.retrySource(code)
          if (!replacement || replacement === u) {
            window.stats.failure = 'no-new-url'
            return
          }
          window.stats.replaced = true
          load(replacement)
        }
        btn.onclick = () => {
          window.stats.clicks++
          load(u)
        }
      }, initial.url)
      await page.click('button')
      await page
        .waitForFunction(
          () => {
            const v = document.querySelector('video')
            return (
              window.stats.failure ||
              (!v.seeking &&
                v.readyState >= 2 &&
                !v.paused &&
                v.currentTime > 465.8)
            )
          },
          null,
          { timeout: 25000 },
        )
        .catch(() => {})
      const result = await page.evaluate(() => {
        const v = document.querySelector('video')
        const r = {
          ...window.stats,
          mediaError: v.error?.code ?? null,
          width: v.videoWidth,
          height: v.videoHeight,
          pos: v.currentTime,
          audioBytes: v.webkitAudioDecodedByteCount,
          frames: v.getVideoPlaybackQuality().totalVideoFrames,
          playing: !v.paused && !v.seeking && v.readyState >= 2,
        }
        v.pause()
        return r
      })
      const finalSrc = result.replaced ? await renewal : initial
      const ok = !!(
        result.playing &&
        result.pos > 465.75 &&
        result.frames &&
        result.audioBytes &&
        !result.failure
      )
      log({
        phase: 'join-result',
        peer,
        ...info(finalSrc),
        ...result,
        ok,
        network: c.take(),
      })
    }),
  )
  log({ phase: 'done', refreshes: count })
  await close(group)
}

try {
  for (let i = 0; i < 2; i++)
    browsers.push(
      await chromium.launch({
        executablePath,
        proxy: proxy ? { server: proxy, bypass: '127.0.0.1' } : undefined,
      }),
    )
  log({
    phase: 'setup',
    browser: browsers[0].version(),
    video,
    origin,
    offsets,
    proxy: !!proxy,
  })
  if (process.argv.includes('--simulate')) {
    await recovery({ url: origin + '/test-403.mp4', since: Date.now() })
  } else if (process.argv.includes('--recover')) {
    await recovery(await getSource())
  } else {
    const start = Date.now()
    let base, held
    for (const offset of offsets) {
      await sleep(Math.max(0, start + offset * 1000 - Date.now()))
      log({ phase: 'round', offset })
      let failed
      if (base) {
        const cold = await pair()
        const results = await test(cold, base, 'reopen')
        if (results.every(Boolean)) await close(cold)
        else failed = cold
        if (held && (offset >= 180 || offset === offsets.at(-1))) {
          await test(held, base, 'held-seek', 465, false)
          await close(held)
          held = null
        }
      }
      let fresh
      try {
        fresh = await getSource()
      } catch (e) {
        log({
          phase: 'resolve-error',
          error: e.name,
          reason: e.message.replace(/https?:\S+/g, '[redacted]').slice(0, 100),
        })
        if (failed) await close(failed)
        continue
      }
      const peers = failed || (await pair())
      const ok = await test(peers, fresh, failed ? 'replace' : 'fresh')
      if (ok.every(Boolean)) {
        const moved = await test(peers, fresh, 'seek', 240, false)
        if (!base && moved.every(Boolean)) {
          base = fresh
          held = peers
          log({ phase: 'baseline', ...info(base) })
          continue
        }
      }
      await close(peers)
    }
  }
} finally {
  await Promise.all(browsers.map(b => b.close()))
  server.close()
}
