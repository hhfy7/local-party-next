import { readFileSync } from 'node:fs'
import { test, expect, type Page, type Route } from '@playwright/test'
import { cards, offline } from '../fixtures/online'
import {
  observeHostPlayback,
  serveVersion,
  publicMediaFixture,
  stablePlaybackGap,
} from '../fixtures/public-video'
import { RoomHelper } from '../fixtures/room-helper'

const red = readFileSync('e2e/test-assets/version-red.mp4')
const blue = readFileSync('e2e/test-assets/version-blue.mp4')
const mp4 = 'https://media.w3.org/2010/05/sintel/trailer.mp4'

async function previewInRoom(page: Page, link: string) {
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接').fill(link)
  const picker = page.getByRole('region', { name: '选片' })
  await expect(picker.getByRole('button', { name: '放入房间' })).toBeEnabled()
  return picker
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
    return serveVersion(route, red, undefined)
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

for (const [name, link, file, type] of [
  [
    '通用 MP4',
    'https://cinema.oss-cn-hangzhou.aliyuncs.com/film.mp4',
    readFileSync('e2e/test-assets/portrait.mp4'),
    'video/mp4',
  ],
  [
    '腾讯 COS',
    'https://cinema-1234.cos.ap-shanghai.myqcloud.com/film.MP4?v=2',
    readFileSync('e2e/test-assets/portrait.mp4'),
    'video/mp4',
  ],
  [
    'Bunny CDN',
    'https://cinema.b-cdn.net/trailer.mp4',
    readFileSync('e2e/test-assets/portrait.mp4'),
    'video/mp4',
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

test('MP4 同址晚加入核对原版，刷新不加载新文件', async ({ page, browser }) => {
  const link = mp4
  await offline(page)
  const peer = await browser.newPage()
  try {
    await offline(peer)
    let original = true
    let replacedMediaLoads = 0
    await page.route(link, route => serveVersion(route, red, 'original'))
    await peer.route(link, route => {
      if (original) return serveVersion(route, red, 'original')
      if (route.request().resourceType() === 'media') replacedMediaLoads++
      return serveVersion(route, blue, 'replaced')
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
        page.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth),
      )
      .toBeGreaterThan(0)
  } finally {
    await peer.close()
  }
})

test('直链无版本证据时晚到成员可进房等待，房主在原房重选后双方可播', async ({
  page,
  browser,
}) => {
  const peer = await browser.newPage()
  let peerMediaLoads = 0
  try {
    for (const player of [page, peer]) {
      await offline(player)
      const serve = (route: Route) => {
        if (player === peer) peerMediaLoads++
        return serveVersion(
          route,
          Buffer.concat([red, Buffer.alloc(4 * 1024 * 1024)]),
          undefined,
        )
      }
      await player.context().route(mp4, serve)
      await player.route(mp4, serve)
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
    await page.getByRole('button', { name: '重新确认当前链接' }).click()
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

test('长 HLS 确认时复用清单和首片，晚加入自动跟随，抽取的分片变更则拒绝', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  const base = 'https://test-streams.mux.dev/long/'
  const source = readFileSync('e2e/test-assets/segments.bin')
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=160000\nvod.m3u8'
  const vod = [
    '#EXTM3U',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    // The fixture has 12 seconds of video and 12.16 seconds of AAC.
    '#EXT-X-TARGETDURATION:12',
    ...Array.from(
      { length: 48 },
      (_, i) =>
        (i ? '#EXT-X-DISCONTINUITY\n' : '') + '#EXTINF:12.16,\n' + i + '.ts',
    ),
    '#EXT-X-ENDLIST',
  ].join('\n')
  async function serve(player: Page, changed = false) {
    const requests: string[] = []
    await offline(player)
    await player.route(base + '**', route => {
      const path = route.request().url().slice(base.length)
      requests.push(path)
      if (path.endsWith('.ts')) {
        const bytes =
          changed && path === '47.ts'
            ? source.subarray(0, source.length - 1)
            : source
        return serveVersion(route, bytes, undefined, 'video/mp2t')
      }
      return route.fulfill({
        contentType: 'application/vnd.apple.mpegurl',
        headers: { 'access-control-allow-origin': '*' },
        body: path === 'master.m3u8' ? master : vod,
      })
    })
    return requests
  }
  const requests = await serve(page)
  const { url } = await new RoomHelper(page).createRoom('房主')
  const picker = await previewInRoom(page, base + 'master.m3u8')
  expect(requests).toHaveLength(0)
  await picker.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByText('1/1 可播放')).toBeVisible({ timeout: 15000 })
  for (const path of ['master.m3u8', 'vod.m3u8', '0.ts', '31.ts', '47.ts'])
    expect(
      requests.filter(request => request === path),
      path,
    ).toHaveLength(1)
  const peer = await browser.newPage()
  const other = await browser.newPage()
  try {
    await serve(peer)
    await serve(other, true)
    const host = page.locator('video')
    const address = await host.getAttribute('src')
    await host.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 155
    })
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await new RoomHelper(peer).joinRoom(url, '成员', true)
    await stablePlaybackGap(page, peer, 155)
    await new RoomHelper(other).joinRoom(url, '晚到成员', true)
    await expect(
      other.getByText('原视频已不可用，请联系房主重新选片'),
    ).toBeVisible()
    await expect(other.locator('video')).toHaveJSProperty('videoWidth', 0)
    await expect(host).toHaveAttribute('src', address!)
    await stablePlaybackGap(page, peer, 155)
  } finally {
    await Promise.all([peer.close(), other.close()])
  }
})
