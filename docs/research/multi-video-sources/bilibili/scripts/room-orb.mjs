// Run from a built, clean checkout. Only the two public links use the network.
// Collect status and MIME with CDP, which is unavailable to the product page.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const { chromium } = createRequire(resolve('package.json'))('@playwright/test')
const { startProductionServer } = await import(
  pathToFileURL(resolve('e2e/fixtures/production-server.mjs'))
)
const app = await startProductionServer()
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM,
  ...(process.env.HTTPS_PROXY && {
    proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1' },
  }),
})
async function observe(link) {
  const page = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  const requests = new Map()
  const extra = new Map()
  const ids = new Map()
  await page.addInitScript(() => {
    window.mediaErrors = []
    document.addEventListener(
      'error',
      event => {
        if (event.target instanceof HTMLVideoElement)
          window.mediaErrors.push(event.target.error?.code)
      },
      true,
    )
  })
  cdp.on('Network.requestWillBeSent', ({ type, requestId, request }) => {
    if (type !== 'Media') return
    const url = new URL(request.url)
    if (!ids.has(url.href)) ids.set(url.href, ids.size + 1)
    requests.set(requestId, {
      host: url.hostname,
      source: ids.get(url.href),
      range: request.headers.Range,
      ttl: url.searchParams.has('deadline')
        ? Math.floor(
            Number(url.searchParams.get('deadline')) - Date.now() / 1000,
          )
        : undefined,
    })
  })
  cdp.on(
    'Network.responseReceivedExtraInfo',
    ({ requestId, statusCode, headers }) => {
      const mime = Object.entries(headers).find(
        ([k]) => k.toLowerCase() === 'content-type',
      )?.[1]
      const server = Object.entries(headers).find(
        ([k]) => k.toLowerCase() === 'server',
      )?.[1]
      extra.set(requestId, { status: statusCode, mime, server })
    },
  )
  cdp.on('Network.loadingFailed', ({ requestId, errorText }) => {
    if (requests.has(requestId)) requests.get(requestId).error = errorText
  })
  const result = {
    at: new Date().toISOString(),
    link,
    browser: browser.version(),
  }
  try {
    await page.goto(app.base)
    const build = await page.evaluate(() => window.getAppVersion())
    result.commit = build.commitHash
    result.dirty = build.dirty
    await page.getByPlaceholder('例如: Jack').fill('观影测试')
    const button = name => page.getByRole('button', { name, exact: true })
    await button('创建并进入').click()
    await page.waitForURL(/room\//)
    await button('粘贴选片').click()
    await page.getByLabel('视频链接').fill(link)
    const choose = page.getByRole('button', { name: /放入房间/ }).first()
    await choose.waitFor({ timeout: 15000 })
    const start = Date.now()
    await choose.click()
    const status = await page.waitForFunction(
      () => {
        const v = document.querySelector('video')
        if (v?.videoWidth && v.readyState >= 2)
          return [v.videoWidth, v.videoHeight]
        if (
          document
            .querySelector('.playback-notice')
            ?.textContent.includes('在线视频加载失败')
        )
          return 'failed'
      },
      undefined,
      { timeout: 70000 },
    )
    result.outcome = await status.jsonValue()
    result.ms = Date.now() - start
    result.mediaErrors = await page.evaluate(() => window.mediaErrors)
  } catch (e) {
    result.error = e.name
    process.exitCode = 1
  } finally {
    result.media = Array.from(requests, ([id, req]) => ({
      ...req,
      ...extra.get(id),
    }))
    console.log(JSON.stringify(result))
    await page.close()
  }
}
try {
  for (const link of ['https://b23.tv/35qnSov', 'https://b23.tv/8MgiIMp'])
    await observe(link)
} finally {
  await browser.close()
  await app.close()
}
