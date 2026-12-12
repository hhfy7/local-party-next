// Standalone, opt-in observation of public embeds. No app, accounts or media relay.
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'

const long = '7122698345268743431'
const short = '6961737553342991651'
const log = data => console.log(JSON.stringify(data))
const origin = 'https://open.douyin.com'

async function identify(id) {
  const url = new URL('/api/douyin/v1/video/get_iframe_by_video', origin)
  url.searchParams.set('video_id', id)
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  const { data, err_no } = await response.json()
  log({
    probe: 'metadata',
    id,
    http: response.status,
    err_no,
    fields: Object.keys(data ?? {}).sort(),
    width: data?.video_width,
    height: data?.video_height,
    matches: data?.iframe_code?.includes(
      origin + '/player/video?vid=' + id + '&autoplay=0"',
    ),
  })
}

// Only these values come from the parent page. No inspection of message payloads
// beyond recognizing the analytics library's startup string.
function embed(id) {
  return `<!doctype html><body style="margin:0">
<script>
  window.obs = {loads: 0, messages: []}
  addEventListener('message', e => {
    if (e.source === document.querySelector('iframe')?.contentWindow &&
        e.origin === '${origin}') {
      obs.messages.push(e.data === '[tea-sdk]ready' ? e.data : typeof e.data)
    }
  })
</script>
<iframe width="405" height="720" style="border:0"
 src="${origin}/player/video?vid=${id}&autoplay=0"
 referrerpolicy="strict-origin-when-cross-origin"
 allowfullscreen onload="obs.loads++"></iframe>`
}

const yt = `<!doctype html><div id="player"></div>
<script>
  window.events = []
  function onYouTubeIframeAPIReady() {
    events.push('api')
    new YT.Player('player', {
      width: 640, height: 360, videoId: 'M7lc1UVf-VE',
      playerVars: {origin: location.origin, playsinline: 1, autoplay: 0},
      events: {
        onReady: () => events.push('ready'),
        onError: e => events.push('error ' + e.data),
        onStateChange: e => events.push('state ' + e.data)
      }
    })
  }
</script><script src="https://www.youtube.com/iframe_api"
 onerror="events.push('script failed')"></script>`

const server = createServer((req, res) => {
  const id = req.url.slice(1)
  if (![long, short, 'youtube'].includes(id)) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(id === 'youtube' ? yt : embed(id))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + '/'
let browser
async function openPage(id, side) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
  page.setDefaultTimeout(25000)
  const network = []
  function record(request, status, range) {
    const url = new URL(request.url())
    const kind = request.resourceType()
    if (
      kind === 'media' ||
      url.pathname === '/iframe_api' ||
      (kind === 'document' && url.origin === origin)
    ) {
      network.push({ kind, host: url.hostname, status, range })
    }
  }
  page.on('response', r =>
    record(r.request(), r.status(), r.headers()['content-range']),
  )
  page.on('requestfailed', r =>
    record(r, r.failure()?.errorText?.match(/net::\w+/)?.[0] ?? 'failed'),
  )
  await page.goto(base + id, { waitUntil: 'domcontentloaded' })
  return { page, id, side, network }
}

async function youtube() {
  const { page, network } = await openPage('youtube')
  await page
    .waitForFunction(
      () => events.some(e => /^(ready|error|script failed)/.test(e)),
      null,
      { timeout: 15000 },
    )
    .catch(() => {})
  log({
    probe: 'youtube',
    id: 'M7lc1UVf-VE',
    network,
    events: await page.evaluate(() => events),
  })
  await page.close()
}

async function sample({ page, id, side, network }, step) {
  const parent = await page.evaluate(() => {
    let access
    try {
      access = document.querySelector('iframe').contentWindow.document
        ? 'readable'
        : 'missing'
    } catch (error) {
      access = error.name
    }
    return { ...window.obs, access }
  })
  // Diagnostic-only frame access by the test runner. The parent cannot do this.
  const frame = page.frames().find(f => f.url().startsWith(origin + '/'))
  const diagnostic = await frame?.evaluate(() => {
    const v = document.querySelector('video')
    if (!v) return null
    return {
      duration: v.duration,
      time: v.currentTime,
      paused: v.paused,
      ready: v.readyState,
      frames: v.getVideoPlaybackQuality().totalVideoFrames,
      audioBytes: v.webkitAudioDecodedByteCount,
      buffered: Array.from({ length: v.buffered.length }, (_, i) => [
        v.buffered.start(i),
        v.buffered.end(i),
      ]),
    }
  })
  log({
    probe: 'douyin',
    id,
    side,
    step,
    parent,
    diagnostic,
    network: network.splice(0),
  })
}

async function douyin(id) {
  const sides = await Promise.all(
    (id === long ? ['A', 'B'] : ['A']).map(side => openPage(id, side)),
  )
  const snapshot = step => Promise.all(sides.map(s => sample(s, step)))
  const { page } = sides[0]
  try {
    await Promise.all(
      sides.map(async s => {
        const video = s.page.frameLocator('iframe').locator('video').first()
        await video.waitFor({ state: 'attached' })
        const frame = s.page
          .frames()
          .find(f => f.url().startsWith(origin + '/'))
        await frame.waitForFunction(
          () => document.querySelector('video')?.readyState >= 2,
        )
      }),
    )
    await snapshot('initial')
    // Only A gets clicks. B is a passive control, without any synchronization code.
    await page.mouse.click(202, 360)
    await page.waitForTimeout(2500)
    await snapshot('play-click')
    await page.mouse.click(202, 360)
    await page.waitForTimeout(550)
    await snapshot('pause-click')
    if (id === long) {
      await page.mouse.move(165, 630)
      const bar = await page
        .frameLocator('iframe')
        .locator('xg-progress')
        .boundingBox()
      if (!bar) throw new Error('missing progress bar')
      await page.mouse.click(bar.x + bar.width * 0.82, bar.y + bar.height / 2)
      await page.waitForTimeout(3500)
      await snapshot('seek-click')
    }
  } catch (error) {
    await snapshot('incomplete')
    throw error
  } finally {
    await Promise.all(sides.map(s => s.page.close()))
  }
}

async function run(label, fn) {
  try {
    await fn()
  } catch (error) {
    log({ probe: label, incomplete: error.name, code: error.cause?.code })
    process.exitCode = 1
  }
}

try {
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath: process.env.PLAYWRIGHT_CHROMIUM,
    proxy: process.env.HTTPS_PROXY && {
      server: process.env.HTTPS_PROXY,
      bypass: '127.0.0.1',
    },
  })
  log({
    utc: new Date().toISOString(),
    chromium: browser.version(),
    node: process.version,
  })
  await run('youtube', youtube)
  for (const id of [long, short, '1'])
    await run('metadata/' + id, () => identify(id))
  for (const id of [long, short]) await run('douyin/' + id, () => douyin(id))
} finally {
  server.close()
  await browser?.close()
}
