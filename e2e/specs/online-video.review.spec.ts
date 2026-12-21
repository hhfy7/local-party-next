import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  expect,
  test as base,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test'
import { cards, offline, recommend, serveRange } from '../fixtures/online'
import {
  observeHostPlayback,
  publicMediaFixture,
  stablePlaybackGap,
} from '../fixtures/public-video'
import { RoomHelper } from '../fixtures/room-helper'

const red = readFileSync('e2e/test-assets/version-red.mp4')
const blue = readFileSync('e2e/test-assets/version-blue.mp4')
const mp4 = 'https://media.w3.org/2010/05/sintel/trailer.mp4'

type Catalogue = (
  site: 'archive' | 'commons',
  state: 'preferred' | 'multiple' | 'missing-duration' | 'card-layout',
) => Promise<string>

const test = base.extend<{ catalogue: Catalogue }>({
  catalogue: async ({ page }, provide) => {
    await offline(page)
    const id = 'LPVersion-' + randomUUID()
    const path = join(tmpdir(), id)
    try {
      await provide(async (site, state) => {
        await writeFile(path, state)
        return site === 'archive'
          ? 'https://archive.org/details/' + id
          : 'https://commons.wikimedia.org/wiki/File:' + id
      })
    } finally {
      await rm(path, { force: true })
    }
  },
})

async function previewInRoom(page: Page, link: string) {
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接').fill(link)
  const picker = page.getByRole('region', { name: '选片' })
  await expect(picker.getByRole('button', { name: '放入房间' })).toBeEnabled()
  return picker
}

for (const site of ['archive', 'commons'] as const) {
  test(
    site + ' 首选转码失效时自动选中同作可播放文件，成员沿用已选文件',
    async ({ page, browser, catalogue }) => {
      const link = await catalogue(site, 'preferred')
      const peer = await browser.newPage()
      try {
        await offline(peer)
        const broken =
          site === 'archive' ? 'feature_512kb.mp4' : 'preferred.mp4'
        const requests: string[][] = [[], []]
        for (const [i, player] of [page, peer].entries()) {
          await player.route(
            'https://{archive.org,upload.wikimedia.org}/**/*.mp4',
            route => {
              const name = new URL(route.request().url()).pathname
                .split('/')
                .pop()!
              requests[i]!.push(name)
              return name === broken
                ? route.fulfill({ status: 404, body: '' })
                : serveRange(route, red)
            },
          )
        }
        const { url } = await new RoomHelper(page).createRoom('房主')
        await new RoomHelper(peer).joinRoom(url, '成员', true)
        const picker = await previewInRoom(page, link)
        expect(requests).toEqual([[], []])
        await picker.getByRole('button', { name: '放入房间' }).click()
        await expect(page.getByText('2/2 可播放')).toBeVisible({
          timeout: 12000,
        })
        for (const player of [page, peer]) {
          await expect(player.locator('video')).toHaveJSProperty(
            'videoWidth',
            192,
          )
          await expect(player.locator('video')).toHaveAttribute(
            'src',
            /\/feature\.mp4$/,
          )
        }
        expect(requests[0]).toContain('feature.mp4')
        expect(requests[0]![0]).toBe(broken)
        expect(requests[1]).toContain('feature.mp4')
        expect(requests[1]).not.toContain(broken)
      } finally {
        await peer.close()
      }
    },
  )
}

test('手机延迟预载时房主确认仍能定位并发布，预览不请求媒体', async ({
  page,
}) => {
  await offline(page)
  await page.setViewportSize({ width: 390, height: 844 })
  // The private probe sets the IDL property on a detached video. Leave the
  // native load(), media events, seeks and mounted room player intact.
  await page.addInitScript(() => {
    const proto = HTMLMediaElement.prototype
    const preload = Object.getOwnPropertyDescriptor(proto, 'preload')!
    Object.defineProperty(proto, 'preload', {
      ...preload,
      set(this: HTMLMediaElement, value: string) {
        const probe = this instanceof HTMLVideoElement && !this.isConnected
        if (probe)
          this.addEventListener('seeked', () => {
            if (this.currentTime > 0)
              document.body.dataset.probeSeek = String(this.currentTime)
          })
        preload.set!.call(this, probe ? 'none' : value)
      },
    })
  })
  let loads = 0
  await page.route(mp4, route => {
    loads++
    return serveRange(route, red)
  })
  await new RoomHelper(page).createRoom('房主')
  const picker = await previewInRoom(page, mp4)
  expect(loads).toBe(0)
  await picker.getByRole('button', { name: '放入房间' }).click()
  await expect(page.locator('video')).toHaveJSProperty('videoWidth', 192, {
    timeout: 10000,
  })
  await expect(page.locator('video')).toHaveJSProperty('paused', true)
  await expect
    .poll(() =>
      page.locator('body').getAttribute('data-probe-seek').then(Number),
    )
    .toBeGreaterThan(1)
})

test('首页在建房前显示已确定的多影片错误，仍允许建房', async ({
  page,
  context,
  catalogue,
}) => {
  const link = await catalogue('archive', 'multiple')
  await context.grantPermissions(['clipboard-write', 'clipboard-read'])
  await page.goto('/')
  await page.getByPlaceholder('例如: Jack').fill('房主')
  await page.getByRole('heading', { name: /和朋友一起看/ }).click()
  await page.evaluate(text => navigator.clipboard.writeText(text), link)
  await page.keyboard.press('ControlOrMeta+v')
  await expect(
    page.getByText('这个页面有多个视频，请粘贴其中一个视频的直链'),
  ).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: /创建并/ })).toBeEnabled()
})

test('Archive 派生件缺时长时，选片与待播保留原件已知时长', async ({
  page,
  catalogue,
}) => {
  const link = await catalogue('archive', 'missing-duration')
  await new RoomHelper(page).createRoom('房主')
  const picker = await previewInRoom(page, link)
  await expect(picker).toContainText('00:08')
  await picker.getByRole('button', { name: '加入待播' }).click()
  await page.getByRole('button', { name: '待播 1' }).click()
  await expect(page.getByRole('dialog')).toContainText('00:08')
})

test('390 像素窄屏的首页、推荐、选片与待播在坏图后收起空列并保留长标题和时长', async ({
  page,
  context,
  catalogue,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await context.grantPermissions(['clipboard-write', 'clipboard-read'])
  const link = await catalogue('archive', 'card-layout')
  const title = '海岸线上的电影放映与摄影笔记'.repeat(12)
  let failedImages = 0
  await page.route('https://archive.org/download/**/__ia_thumb.jpg', route => {
    failedImages++
    return route.fulfill({
      status: 404,
      headers: { 'cache-control': 'no-store' },
    })
  })

  async function checkCard(scope: Locator, before: number, expandable = false) {
    const heading = scope.getByText(title, { exact: true })
    await expect(heading).toBeVisible()
    await scope.scrollIntoViewIfNeeded()
    await expect.poll(() => failedImages).toBeGreaterThan(before)
    await expect(
      scope.locator('img,.source-cover,.recommend-cover'),
    ).toHaveCount(0)
    await expect(scope.getByText(/Internet Archive.*00:08/)).toBeVisible()
    const card = await scope.boundingBox()
    const text = await heading.boundingBox()
    expect(card).not.toBeNull()
    expect(text).not.toBeNull()
    // Losing the image node must also release its grid column. All four
    // designs have at most 12px leading padding at this viewport.
    expect(text!.x - card!.x).toBeLessThanOrEqual(13)
    expect(text!.x).toBeGreaterThanOrEqual(0)
    expect(text!.x + text!.width).toBeLessThanOrEqual(391)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(391)
    const expand = scope.getByRole('button', { name: '展开影片详情' })
    if (expandable) {
      await expect(expand).toBeVisible()
      await expand.click()
      await expect(
        scope.getByRole('button', { name: '收起影片详情' }),
      ).toHaveAttribute('aria-expanded', 'true')
      await expect
        .poll(() => heading.evaluate(el => el.scrollHeight - el.clientHeight))
        .toBeLessThanOrEqual(1)
      await scope.getByRole('button', { name: '收起影片详情' }).click()
    }
  }

  await page.goto('/')
  await page.getByPlaceholder('例如: Jack').fill('房主')
  await page.evaluate(url => navigator.clipboard.writeText(url), link)
  await page.getByRole('button', { name: '粘贴链接' }).click()
  const home = page.getByRole('group', { name: '影片预览' })
  await checkCard(home, 0, true)
  await home.getByRole('button', { name: '移除' }).click()
  await page.getByRole('button', { name: '创建并进入' }).click()
  await expect(page.getByRole('button', { name: '邀请朋友' })).toBeVisible()

  const beforeChat = failedImages
  await recommend(page, link)
  await checkCard(cards(page).locator('.source-summary'), beforeChat)
  const beforePicker = failedImages
  await page.getByRole('button', { name: '粘贴选片' }).click()
  const picker = page.getByRole('region', { name: '选片' })
  await checkCard(picker.locator('.source-summary'), beforePicker, true)
  await picker.getByRole('button', { name: '加入待播' }).click()
  const beforeQueue = failedImages
  await page.getByRole('button', { name: '待播 1' }).click()
  const queue = page.getByRole('dialog')
  await checkCard(queue.getByRole('listitem'), beforeQueue)
  await expect(queue.getByRole('button', { name: '放入房间' })).toBeEnabled()
  await expect(page.locator('video')).toHaveCount(0)
})

test('普通资料页的筛选参数和锚点可以作为文字发给房间', async ({
  page,
  browser,
}) => {
  await offline(page)
  const peer = await browser.newPage()
  try {
    await offline(peer)
    const { url } = await new RoomHelper(page).createRoom('房主')
    await new RoomHelper(peer).joinRoom(url, '成员', true)
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    for (const text of [
      '看看目录 https://archive.org/search?query=cinema',
      '文档小节 https://media.w3.org/guide.html#captions',
    ]) {
      await draft.fill(text)
      await page.getByRole('button', { name: '发送消息' }).click()
      await expect(peer.getByRole('log')).toContainText(text)
    }
    await expect(cards(peer)).toHaveCount(0)
    await expect(peer.locator('video')).toHaveCount(0)
  } finally {
    await peer.close()
  }
})

// Expose a strong validator so the unchanged-file case is independently
// verifiable. Both responses have the same duration, dimensions and URL.
function serveVersion(
  route: Route,
  bytes: Buffer,
  version: string | undefined,
  contentType = 'video/mp4',
) {
  const request = route.request()
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? '')
  const start = Number(range?.[1] || 0)
  const end = Math.min(Number(range?.[2] || bytes.length - 1), bytes.length - 1)
  return route.fulfill({
    status: range ? 206 : 200,
    contentType,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'ETag, Content-Range',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-length': String(end - start + 1),
      ...(version && { etag: '"' + version + '"' }),
      ...(range && {
        'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length,
      }),
    },
    body:
      request.method() === 'HEAD'
        ? Buffer.alloc(0)
        : bytes.subarray(start, end + 1),
  })
}

const webm = readFileSync('e2e/test-assets/sample.webm')
for (const [name, link, file, type] of [
  [
    '通用 MP4',
    'https://cinema.oss-cn-hangzhou.aliyuncs.com/film.mp4',
    readFileSync('e2e/test-assets/small-video.mp4'),
    'video/mp4',
  ],
  ['通用 WebM', 'https://cinema.example.net/film.webm', webm, 'video/webm'],
  [
    'Bunny CDN',
    'https://cinema.b-cdn.net/trailer.mp4',
    readFileSync('e2e/test-assets/small-video.mp4'),
    'video/mp4',
  ],
  [
    'Cloudflare R2',
    'https://pub-0123456789abcdef.r2.dev/trailer.webm',
    webm,
    'video/webm',
  ],
] as const) {
  test(
    name + ' 租户直链在原房无版本头也可核对，晚加入跟上当前画面',
    async ({ page, browser }) => {
      const peer = await browser.newPage()
      try {
        for (const p of [page, peer]) {
          await offline(p)
          await p
            .context()
            .route(link, route => serveVersion(route, file, undefined, type))
          await p.route(link, route =>
            serveVersion(route, file, undefined, type),
          )
        }
        const { url } = await new RoomHelper(page).createRoom('房主')
        const picker = await previewInRoom(page, link)
        await picker.getByRole('button', { name: '放入房间' }).click()
        await expect(page.getByText('1/1 可播放')).toBeVisible()
        const hostVideo = page.locator('video')
        await hostVideo.evaluate((v: HTMLVideoElement) => {
          v.currentTime = 2
        })
        await expect
          .poll(() =>
            hostVideo.evaluate(
              (v: HTMLVideoElement) => !v.seeking && v.currentTime >= 2,
            ),
          )
          .toBe(true)
        await page.getByRole('button', { name: '播放', exact: true }).click()
        await new RoomHelper(peer).joinRoom(url, '成员', true)
        await stablePlaybackGap(page, peer, 2)
      } finally {
        await peer.close()
      }
    },
  )
}
test('通用 HLS 在同一公网来源验证清单与分片，成员跟随播放', async ({
  page,
  browser,
}) => {
  const root = 'https://media.example.net/film/main.m3u8'
  const peer = await browser.newPage()
  const segments = readFileSync('e2e/test-assets/segments.bin')
  try {
    for (const p of [page, peer]) {
      await offline(p)
      for (const target of [p.context(), p]) {
        await target.route(root, r =>
          r.fulfill({
            headers: { 'access-control-allow-origin': '*' },
            contentType: 'application/vnd.apple.mpegurl',
            path: 'e2e/test-assets/sample.m3u8',
          }),
        )
        await target.route('https://media.example.net/film/segments.bin', r =>
          serveVersion(r, segments, 'edition-one', 'video/mp2t'),
        )
      }
    }
    const room = await new RoomHelper(page).createRoom('房主')
    const picker = await previewInRoom(page, root)
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible()
    await page.locator('video').evaluate((video: HTMLVideoElement) => {
      video.currentTime = 2
    })
    await new RoomHelper(peer).joinRoom(room.url, '成员', true)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect
      .poll(() =>
        peer
          .locator('video')
          .evaluate(
            (v: HTMLVideoElement) =>
              !v.seeking && Math.abs(v.currentTime - 2) < 0.5,
          ),
      )
      .toBe(true)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await stablePlaybackGap(page, peer, 2.25)
  } finally {
    await peer.close()
  }
})

// A Matroska Void element changes the resource while retaining playable tracks.
const updatedWebm = Buffer.concat([webm, Buffer.from([0xec, 0x81, 0x00])])
for (const [name, link, contentType, first, next] of [
  ['MP4', mp4, 'video/mp4', red, blue],
  ['WebM', mp4.replace(/mp4$/, 'webm'), 'video/webm', webm, updatedWebm],
] as const) {
  test(
    name + ' 强 ETag 同址晚加入核对原版，刷新不加载新文件',
    async ({ page, browser }) => {
      await offline(page)
      const peer = await browser.newPage()
      try {
        await offline(peer)
        let original = true
        let replacedMediaLoads = 0
        await page.route(link, route =>
          serveVersion(route, first, 'original', contentType),
        )
        await peer.route(link, route => {
          if (original)
            return serveVersion(route, first, 'original', contentType)
          if (route.request().resourceType() === 'media') replacedMediaLoads++
          return serveVersion(route, next, 'replaced', contentType)
        })
        const { url } = await new RoomHelper(page).createRoom('房主')
        const picker = await previewInRoom(page, link)
        await picker.getByRole('button', { name: '放入房间' }).click()
        await expect(page.getByText('1/1 可播放')).toBeVisible()
        await new RoomHelper(peer).joinRoom(url, '成员', true)
        await expect(page.getByText('2/2 可播放')).toBeVisible()
        original = false
        await peer.reload()
        await expect(
          peer.getByText('原视频已不可用，请联系房主重新选片'),
        ).toBeVisible()
        await expect(page.getByText('1/2 可播放')).toBeVisible()
        expect(replacedMediaLoads).toBe(0)
        await expect
          .poll(() =>
            page
              .locator('video')
              .evaluate((v: HTMLVideoElement) => v.videoWidth),
          )
          .toBeGreaterThan(0)
      } finally {
        await peer.close()
      }
    },
  )
}

test('直链无版本证据时拒绝晚加入，房主在原房重选后双方可播', async ({
  page,
  browser,
}) => {
  const peer = await browser.newPage()
  let peerMediaLoads = 0
  try {
    for (const player of [page, peer]) {
      await offline(player)
      await player.route(mp4, route => {
        if (player === peer && route.request().resourceType() === 'media')
          peerMediaLoads++
        // This source permits native video decoding and omits CORS headers.
        return serveRange(route, red)
      })
    }
    const { url } = await new RoomHelper(page).createRoom('房主')
    const picker = await previewInRoom(page, mp4)
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible()
    await expect(page.locator('video')).toHaveJSProperty('videoWidth', 192)
    await new RoomHelper(peer).joinRoom(url, '成员', true)
    await expect(
      peer.getByText('无法确认原视频版本，请联系房主重新选片'),
    ).toBeVisible()
    await expect(page.getByText('1/2 可播放')).toBeVisible()
    expect(peerMediaLoads).toBe(0)
    await page.getByRole('button', { name: '换片', exact: true }).click()
    await page.getByRole('button', { name: '粘贴选片' }).click()
    await page.getByLabel('视频链接').fill(mp4)
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(peer.locator('video')).toHaveJSProperty('videoWidth', 192)
    await expect(peer.locator('video')).toHaveJSProperty('paused', true)
    expect(peerMediaLoads).toBeGreaterThan(0)
  } finally {
    await peer.close()
  }
})

test('HLS 清单未变但分片文件被替换，新成员在解码前得到换版提示', async ({
  page,
  browser,
}) => {
  const peer = await browser.newPage()
  const late = await browser.newPage()
  const link = 'https://test-streams.mux.dev/review/film.m3u8'
  const file = readFileSync('e2e/test-assets/segments.bin')
  // Two complete, equal-length transport stream segments exchange positions.
  // The playlist, its byte ranges and total duration remain unchanged.
  const replaced = Buffer.from(file)
  file.copy(replaced, 9212, 25380, 33652)
  file.copy(replaced, 25380, 9212, 17484)
  expect(replaced.equals(file)).toBe(false)
  let changedPlaybackRanges = 0
  try {
    for (const player of [page, peer, late]) {
      await offline(player)
      await publicMediaFixture(player)
      await player.route(
        'https://test-streams.mux.dev/review/segments.bin',
        route => {
          if (player === late) {
            if (route.request().headers().range) changedPlaybackRanges++
            return serveVersion(
              route,
              replaced,
              'changed-segments',
              'video/mp2t',
            )
          }
          return serveVersion(route, file, 'original-segments', 'video/mp2t')
        },
      )
    }
    const { url } = await new RoomHelper(page).createRoom('房主')
    const picker = await previewInRoom(page, link)
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible({ timeout: 15000 })
    await new RoomHelper(peer).joinRoom(url, '成员', true)
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 15000 })
    await new RoomHelper(late).joinRoom(url, '晚到成员', true)
    await expect(
      late.getByText('原视频已不可用，请联系房主重新选片'),
    ).toBeVisible()
    await expect(page.getByText('2/3 可播放')).toBeVisible()
    expect(changedPlaybackRanges).toBe(0)
  } finally {
    await Promise.all([peer.close(), late.close()])
  }
})

test('Google Cloud 晚加入只播已核对版本，源站换版时不打断房主', async ({
  page,
  browser,
}) => {
  const member = await browser.newPage()
  const late = await browser.newPage()
  const root = 'https://storage.googleapis.com/party-test/film/main.m3u8'
  const playlist = readFileSync('e2e/test-assets/sample.m3u8')
  const bytes = readFileSync('e2e/test-assets/segments.bin')
  const unpinned: string[] = []
  const media: string[][] = [[], [], []]
  try {
    for (const [index, client] of [page, member, late].entries()) {
      await offline(client)
      let generation = index === 2 ? '102' : '101'
      await client.route('https://storage.googleapis.com/**', route => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith('/storage/v1/')) {
          const name = decodeURIComponent(url.pathname.split('/o/')[1]!)
          const reply = {
            bucket: 'party-test',
            name,
            generation: name.endsWith('.m3u8') ? '100' : generation,
          }
          // Replace the default object immediately after the new member
          // checked it. The specific generation that was checked stays valid.
          if (index === 1 && name.endsWith('.bin')) generation = '102'
          return route.fulfill({
            json: reply,
            headers: { 'access-control-allow-origin': '*' },
          })
        }
        const pin = url.searchParams.get('generation')
        if (!pin) unpinned.push(url.pathname)
        if (url.pathname.endsWith('main.m3u8'))
          return route.fulfill({
            contentType: 'application/vnd.apple.mpegurl',
            body: playlist,
            headers: { 'access-control-allow-origin': '*' },
          })
        media[index]!.push(pin ?? generation)
        return serveVersion(route, bytes, pin ?? generation, 'video/mp2t')
      })
    }
    const room = await new RoomHelper(page).createRoom('房主')
    const picker = await previewInRoom(page, root)
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible()
    await page.locator('video').evaluate((v: HTMLVideoElement) => {
      v.currentTime = 2
    })
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await new RoomHelper(member).joinRoom(room.url, '成员', true)
    await stablePlaybackGap(page, member, 2)
    expect(media[1]).toContain('101')
    expect(media[1]).not.toContain('102')
    const checkHost = await observeHostPlayback(page)
    await new RoomHelper(late).joinRoom(room.url, '后来的人', true)
    await expect(
      late.getByText('原视频已不可用，请联系房主重新选片'),
    ).toBeVisible()
    expect(media[2]).toEqual([])
    expect(unpinned).toEqual([])
    await checkHost()
  } finally {
    await Promise.all([member.close(), late.close()])
  }
})

test('晚加入核对后同址换片只显示已核对的画面', async ({ page, browser }) => {
  const peer = await browser.newPage()
  try {
    for (const p of [page, peer]) await offline(p)
    await page.route(mp4, r => serveVersion(r, red, undefined))
    let checked = false
    let wrongLoads = 0
    await peer.route(mp4, async r => {
      if (checked) {
        wrongLoads++
        await serveVersion(r, blue, undefined)
      } else {
        checked = true
        await serveVersion(r, red, undefined)
      }
    })
    const room = await new RoomHelper(page).createRoom('房主')
    const picker = await previewInRoom(page, mp4)
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible()
    await new RoomHelper(peer).joinRoom(room.url, '成员', true)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    expect(checked).toBe(true)
    expect(wrongLoads).toBe(0)
    const pixel = await peer
      .locator('video')
      .evaluate((v: HTMLVideoElement) => {
        const ctx = document.createElement('canvas').getContext('2d')!
        ctx.drawImage(v, 0, 0, 1, 1)
        return Array.from(ctx.getImageData(0, 0, 1, 1).data)
      })
    expect(pixel[0]!).toBeGreaterThan(pixel[2]! + 100)
  } finally {
    await peer.close()
  }
})

test('首选转码没有响应时为可用备选保留确认时间', async ({
  page,
  catalogue,
}) => {
  test.setTimeout(40000)
  const link = await catalogue('archive', 'preferred')
  let second = 0
  await page.route('https://archive.org/**/*.mp4', async r => {
    if (r.request().url().endsWith('feature_512kb.mp4')) return
    second++
    await serveRange(r, red)
  })
  await new RoomHelper(page).createRoom('房主')
  const picker = await previewInRoom(page, link)
  await picker.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByText('1/1 可播放')).toBeVisible({ timeout: 28000 })
  expect(second).toBeGreaterThan(0)
})

test('大文件核对完成后 Range 返回新版时只拒绝新成员', async ({
  page,
  browser,
}) => {
  const peer = await browser.newPage()
  const large = Buffer.concat([red, Buffer.alloc(4 * 1024 * 1024)])
  const replacement = Buffer.concat([blue, Buffer.alloc(4 * 1024 * 1024)])
  let changed = false,
    rejectedReads = 0
  try {
    for (const p of [page, peer]) {
      await offline(p)
      const serve = async (r: Route) => {
        const range = !!r.request().headers().range
        if (p === peer && changed) {
          if (range) rejectedReads++
          return serveVersion(r, replacement, 'new')
        }
        if (p === peer && !range) changed = true
        return serveVersion(r, large, 'original')
      }
      await p.context().route(mp4, serve)
      await p.route(mp4, serve)
    }
    const room = await new RoomHelper(page).createRoom('房主')
    const picker = await previewInRoom(page, mp4)
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible()
    await page.getByRole('button', { name: '播放', exact: true }).click()
    const checkHost = await observeHostPlayback(page)
    await new RoomHelper(peer).joinRoom(room.url, '成员', true)
    await expect(
      peer.getByText('原视频已不可用，请联系房主重新选片'),
    ).toBeVisible({ timeout: 20000 })
    expect(rejectedReads).toBeGreaterThan(0)
    await expect(peer.locator('video')).toHaveJSProperty('videoWidth', 0)
    await checkHost()
  } finally {
    await peer.close()
  }
})

test('HLS 核对后同址替换清单和分片时沿用已核对的字节', async ({
  page,
  browser,
}) => {
  const peer = await browser.newPage()
  const root = 'https://test-streams.mux.dev/checked/main.m3u8'
  const manifest = readFileSync('e2e/test-assets/sample.m3u8')
  const file = readFileSync('e2e/test-assets/segments.bin')
  const seen = new Set<string>()
  let changedReads = 0
  try {
    for (const p of [page, peer]) {
      await offline(p)
      await p.route('https://test-streams.mux.dev/checked/**', r => {
        const url = r.request().url()
        if (p === peer && seen.has(url)) {
          changedReads++
          return r.fulfill({ status: 410 })
        }
        if (p === peer) seen.add(url)
        return serveVersion(
          r,
          url === root ? manifest : file,
          undefined,
          url === root ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
        )
      })
    }
    const room = await new RoomHelper(page).createRoom('房主')
    const picker = await previewInRoom(page, root)
    await picker.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible()
    await new RoomHelper(peer).joinRoom(room.url, '成员', true)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await stablePlaybackGap(page, peer, 0.25)
    expect(seen.size).toBe(2)
    expect(changedReads).toBe(0)
  } finally {
    await peer.close()
  }
})
