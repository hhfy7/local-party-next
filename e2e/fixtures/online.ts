import { readFileSync } from 'node:fs'
import { expect, type Browser, type Page, type Route } from '@playwright/test'

export const file = 'e2e/test-assets/small-video.mp4'
export const cdn = 'https://test.bilivideo.com/**'
export const link = 'https://www.bilibili.com/video/BV1PnnK61E6r'
export const seriesLink = 'https://www.bilibili.com/video/BV1LPdemo002/'

// Register first so specific fixtures take precedence. An unmocked platform
// or CDN request must fail locally, even from a second browser context.
export async function offline(page: Page) {
  await page.route(
    url => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1',
    async route => {
      await route.abort()
      expect
        .soft(
          new URL(route.request().url()).hostname,
          '在线点播测试漏配了外部请求样本',
        )
        .toBe('127.0.0.1')
    },
  )
  await page.route('https://{i0.hdslb.com,i.ytimg.com}/**', route =>
    route.fulfill({
      path: 'packages/client/src/assets/stills/afterglow.webp',
      contentType: 'image/webp',
    }),
  )
}

export async function peerPage(
  browser: Browser,
  options?: Parameters<Browser['newPage']>[0],
) {
  const page = await browser.newPage(options)
  await offline(page)
  return page
}

export async function identify(page: Page, input = link) {
  const field = page.getByRole('textbox', { name: '视频链接' })
  if (!(await field.isVisible()))
    await page.getByRole('button', { name: '粘贴选片' }).click()
  await field.fill(input)
  await expect(
    page
      .getByRole('region', { name: '选片' })
      .getByRole('heading', { name: '放映室测试短片', level: 3 }),
  ).toBeVisible()
}

export const bytes = readFileSync(file)

export function serveRange(route: Route, media = bytes) {
  const match = /^bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '')
  const start = Number(match?.[1] || 0)
  const end = Math.min(Number(match?.[2] || media.length - 1), media.length - 1)
  return route.fulfill({
    status: 206,
    headers: {
      'accept-ranges': 'bytes',
      'content-range': 'bytes ' + start + '-' + end + '/' + media.length,
    },
    contentType: 'video/mp4',
    body: media.subarray(start, end + 1),
  })
}

export async function serveVideo(page: Page) {
  await page.route(cdn, route => serveRange(route))
}

export function trackIdentifications(page: Page) {
  const requests: string[] = []
  const capture = (payload: string | Buffer | null) => {
    if (typeof payload === 'string' && payload.includes('identify_video'))
      requests.push(payload)
  }
  page.on('websocket', ws =>
    ws.on('framesent', ({ payload }) => capture(payload)),
  )
  page.on('request', req => {
    if (req.url().includes('/socket.io/')) capture(req.postData())
  })
  return requests
}

export const ytApi = 'https://www.youtube.com/iframe_api'
export const ytLink = 'https://youtu.be/M7lc1UVf-VE?si=discard&t=3'

export async function youtube(page: Page, media = bytes) {
  await page.route(ytApi, route =>
    route.fulfill({
      path: 'e2e/fixtures/youtube-player.js',
      contentType: 'application/javascript',
    }),
  )
  await page.route('**/youtube-fixture.mp4', route => serveRange(route, media))
  return page.frameLocator('.youtube-viewport iframe').locator('video')
}

export const shares = [
  {
    text: '【【狼人杀】觉醒守卫大战狼巫加四狼，力挽狂澜-哔哩哔哩】 https://bili2233.cn/sample1?share=test',
    title: '觉醒守卫',
    duration: '19:43',
  },
  {
    text: '【【你听狼人杀】裸点四狼还要操心女巫，这个家没预言家真得散！-哔哩哔哩】 https://bili2233.cn/sample2',
    title: '裸点四狼',
    duration: '14:04',
  },
  {
    text: 'https://youtu.be/m1TNr-eqEyY?si=discard',
    title: '同步测试 m1TNr-eqEyY',
    duration: '00:30',
  },
] as const

export const cards = (page: Page) =>
  page.getByRole('article', { name: '影片推荐' })

export async function recommend(page: Page, text: string) {
  const input = page.getByRole('textbox', { name: '聊天消息' })
  await input.fill(text)
  await page.getByRole('button', { name: '发送推荐' }).click()
  await expect(input).toHaveValue('')
}

export function deferVideoPreload(page: Page, blockFirstLoad: boolean) {
  return page.addInitScript(block => {
    // Simulate a browser ignoring preload="auto". Keep real playback and
    // decoding, but require a second, explicit load on one of the phones.
    const proto = HTMLVideoElement.prototype
    const setAttribute = proto.setAttribute
    proto.setAttribute = function (key, value) {
      setAttribute.call(this, key, key === 'preload' ? 'none' : value)
    }
    const load = proto.load
    proto.load = function () {
      if (block) {
        block = false
        return
      }
      load.call(this)
    }
    document.addEventListener(
      'play',
      () => {
        document.body.dataset.played = 'true'
      },
      true,
    )
  }, blockFirstLoad)
}
