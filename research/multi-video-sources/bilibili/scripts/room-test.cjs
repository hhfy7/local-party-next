// Run from the repo root with the two Playwright webServer commands running.
// Only the file URL is substituted. The fixture file supplies a shared test identity.
// Output columns per peer: width,height,paused,time,muted,volume,audioBytes,frames,buffered.
const { chromium } = require(process.cwd() + '/node_modules/@playwright/test')
let url
const bs = [],
  ps = [],
  sleep = ms => new Promise(r => setTimeout(r, ms))
async function snap() {
  console.log(
    JSON.stringify(
      await Promise.all(
        ps.map(p =>
          p
            .locator('video')
            .evaluate(v => [
              v.videoWidth,
              v.videoHeight,
              v.paused,
              v.currentTime,
              v.muted,
              v.volume,
              v.webkitAudioDecodedByteCount,
              v.getVideoPlaybackQuality().totalVideoFrames,
              Array.from({ length: v.buffered.length }, (_, j) => [
                v.buffered.start(j),
                v.buffered.end(j),
              ]),
            ]),
        ),
      ),
    ),
  )
}
async function main() {
  for (let i = 0; i < 2; i++) {
    let b = await chromium.launch({
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM ||
        (require('node:fs').existsSync('/usr/bin/chromium')
          ? '/usr/bin/chromium'
          : undefined),
      ignoreDefaultArgs: ['--mute-audio'],
      proxy: process.env.HTTPS_PROXY && {
        server: process.env.HTTPS_PROXY,
        bypass: '127.0.0.1',
      },
    })
    bs.push(b)
    let p = await b.newPage()
    ps.push(p)
    p.setDefaultTimeout(12000)
    p.on('requestfailed', r => {
      if (r.resourceType() === 'media')
        console.log(i, new URL(r.url()).hostname, r.failure())
    })
    p.on('response', async r => {
      if (r.request().resourceType() == 'media') {
        let h = await r.request().allHeaders()
        console.log(
          i,
          r.url() === url,
          h.referer,
          h.range,
          r.status(),
          r.headers()['content-range'],
        )
      }
    })
    await p.addInitScript(u => {
      const old = URL.createObjectURL
      URL.createObjectURL = f => (f.name === 'BV1B7411m7LV.mp4' ? u : old(f))
    }, url)
    await p.goto(i ? ps[0].url() : 'http://127.0.0.1:4311')
    if (!i) await p.getByText('创建房间', { exact: true }).click()
    await p.getByPlaceholder('例如: Jack').fill(i ? 'Guest' : 'HostUser')
    await p.getByRole('button', { name: i ? '进入聚会' : '立即创建' }).click()
    await p.waitForURL(/room\//)
    await p.locator('#hidden-file-input').setInputFiles({
      name: 'BV1B7411m7LV.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('BV1B7411m7LV:168325345'),
    })
  }
  let [h] = ps
  await h.getByText('2/2 就绪').first().waitFor()
  await Promise.all(
    ps.map(p =>
      p.waitForFunction(() => document.querySelector('video')?.readyState >= 3),
    ),
  )
  let click = () => h.locator('.player-picture').click()
  await snap()
  await click()
  await sleep(2700)
  await snap()
  await click()
  await sleep(900)
  await snap()
  await h.locator('.player-picture').hover()
  let s = h.getByRole('slider', { name: '播放进度' }),
    box = await s.boundingBox()
  await h.mouse.click(box.x + box.width * 0.82, box.y + box.height / 2)
  await sleep(3500)
  await snap()
  await click()
  await sleep(2600)
  await snap()
}
import('./resolve.mjs')
  .then(async ({ resolve }) => {
    url = (await resolve('BV1B7411m7LV')).url
    return main()
  })
  .catch(async e => {
    process.exitCode = 1
    console.error(e.name, '房间测试未完成，请核对测试服务、浏览器与媒体响应')
  })
  .finally(() => Promise.all(bs.map(b => b.close())))
