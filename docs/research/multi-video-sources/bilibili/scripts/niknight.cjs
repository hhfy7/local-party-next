const fs = require('fs'),
  http = require('http'),
  { chromium } = require(
    require.resolve('@playwright/test', { paths: [process.cwd()] }),
  )
const source = 'https://www.bilibili.com/video/BV1B7411m7LV/'
const clip = fs.readFileSync(__dirname + '/fixture/long.mp4')
function log(s, ...args) {
  console.log(new Date().toISOString(), s, ...args)
}
const server = http
  .createServer((req, res) => {
    const key = req.url.slice(1).split('.')[0],
      range = req.headers.range || 'bytes=0-'
    const start = Number(range.slice(6).split('-')[0])
    if (key === 'seek' && start === 0) {
      log(key, range, 206)
      res.writeHead(206, {
        'Content-Range': 'bytes 0-' + (clip.length - 1) + '/' + clip.length,
        'Content-Type': 'video/mp4',
        'Content-Length': clip.length,
        'Accept-Ranges': 'bytes',
      })
      res.write(clip.subarray(0, 1_000_000))
      return
    }
    log(key, range, 403)
    res.writeHead(403, { 'Content-Type': 'video/mp4' })
    res.end('Denied')
  })
  .listen(0, '127.0.0.1')
async function simulate(b, key) {
  const p = await b.newPage()
  const mp4 = 'http://127.0.0.1:' + server.address().port + '/' + key + '.mp4'
  const host = key !== 'follower'
  const calls = []
  let ws
  p.setDefaultTimeout(5500)
  p.on('pageerror', e => log(key, 'js error', e.message))
  p.on('console', m => {
    if (/链接有效性|不可播放|恢复播放|请求失败/.test(m.text()))
      log(key, m.text().slice(0, 80))
  })
  await p.routeWebSocket('**/*', s => {
    ws = s
    ws.onMessage(raw => {
      const msg = JSON.parse(raw)
      if (msg.type === 'hello')
        ws.send(
          JSON.stringify({
            type: 'master',
            userId: host ? msg.userId : 'fakehost',
          }),
        )
    })
  })
  await p.route('**/*', async r => {
    const u = new URL(r.request().url())
    if (u.href === mp4) return r.continue()
    if (u.hostname === 'api.niknight.cn') {
      calls.push(u.pathname)
      log(key, 'mock', u.pathname)
      const json =
        u.pathname === '/check_room'
          ? { exists: !host }
          : u.pathname === '/resolve'
            ? { success: true, real_url: mp4, version: 1 }
            : { success: false }
      return r.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        json,
      })
    }
    if (u.hostname === '127.0.0.1') {
      const path = u.pathname === '/' ? 'site' : u.pathname.split('/').pop()
      if (
        [
          'site',
          'index.js',
          'bili-danmaku.js',
          'sync.js',
          'player.js',
          'config.js',
          'player_checked.js',
          'hls.js',
          'browser@4.js',
        ].includes(path)
      )
        return r.fulfill({
          path: __dirname + '/fixture/' + path,
          contentType:
            path === 'site'
              ? 'text/html; charset=utf-8'
              : 'text/javascript; charset=utf-8',
        })
    }
    return r.abort()
  })
  try {
    await p.goto('http://127.0.0.1:' + server.address().port + '/')
    await p.locator('#acceptTOS').click()
    await p.fill('#nickname', 'Tester')
    await p.fill('#room', 'offline')
    await p.click(host ? '#createRoom' : '#joinRoom')
    await p.waitForFunction(h => window.__isMaster === h, host)
    if (host) {
      await p.click('#togglePlaylistManagerBtn')
      await p.fill('#addLinkInput', source)
      await p.click('#addLinkToPlaylistBtn')
      await p.click('.playlist-play-btn')
    } else {
      ws.send(
        JSON.stringify({
          type: 'source_ready',
          video_data: mp4,
          source_url: source,
          version: 1,
          resumeTime: 123,
        }),
      )
    }
    if (key === 'seek') {
      await p.waitForFunction(
        () => document.querySelector('video').currentTime > 0.5,
      )
      log(
        key,
        'before seek',
        await p.evaluate(() => {
          let v = document.querySelector('video'),
            end = v.buffered.end(0)
          v.currentTime = 385
          return end
        }),
      )
    }
    await p
      .waitForFunction(
        () => document.querySelector('video').error !== null,
        null,
        { timeout: 8500 },
      )
      .catch(() => {})
    await p.waitForTimeout(15500)
    log(
      key,
      'post-failure',
      calls,
      await p.evaluate(() => {
        const v = document.querySelector('video')
        return {
          error: v.error?.code,
          paused: v.paused,
          pos: v.currentTime,
          monitor: !!v._validityTimer,
          retry: !!v._invalidRetryTimer,
          isMaster: window.__isMaster,
        }
      }),
    )
    if (host && key === 'first') {
      await p.evaluate(() => window.__requestStreamRefresh({ resumeTime: 114 }))
      log(key, 'manually invoked positive control', calls)
    }
  } catch (e) {
    process.exitCode = 1
    log(key, e.message.slice(0, 350))
  } finally {
    await p.close()
  }
}
;(async () => {
  const b = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM ||
      (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  try {
    await Promise.all(['first', 'seek', 'follower'].map(s => simulate(b, s)))
  } finally {
    await b.close()
    server.closeAllConnections()
    server.close()
  }
})()
