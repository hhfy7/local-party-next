import { expect, test, type Page } from '@playwright/test'
import { offline, recommend, cards } from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'
import {
  publicVideos,
  verifyPublicPlayback,
  publicMediaFixture,
} from '../fixtures/public-video'

async function assets(page: Page) {
  await offline(page)
  return publicMediaFixture(page)
}

for (const [name, link] of publicVideos) {
  test(
    '公开点播双端、私下选片、聊天和待播 · ' + name,
    async ({ page, browser }) => {
      test.setTimeout(90000)
      const hostLoads = await assets(page)
      const { url } = await new RoomHelper(page).createRoom('房主用户')
      const peer = await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      })
      try {
        const memberLoads = await assets(peer)
        await new RoomHelper(peer).joinRoom(url, '成员', true)
        await expect(
          page.getByText(/可粘贴哔哩哔哩、YouTube/).filter({ visible: true }),
        ).toBeVisible()
        await recommend(peer, '一起看 ' + link)
        const card = cards(page)
        await expect(
          card.getByRole('button', { name: '加入待播' }),
        ).toBeVisible()
        await expect(
          cards(peer).getByRole('button', { name: '放入房间' }),
        ).toHaveCount(0)
        await page.getByRole('button', { name: '粘贴选片' }).click()
        await page.getByLabel('视频链接').fill(link)
        const picker = page.getByRole('region', { name: '选片' })
        await expect(
          picker.getByRole('button', { name: '放入房间' }),
        ).toBeEnabled()
        await expect(picker.locator('.source-cover')).toHaveCount(0)
        await picker.getByRole('button', { name: '加入待播' }).click()
        await expect(
          card.getByRole('button', { name: '已在待播' }),
        ).toBeDisabled()
        expect(hostLoads()).toBe(0)
        expect(memberLoads()).toBe(0)
        await page.getByRole('button', { name: '待播 1' }).click()
        const started = performance.now()
        await page
          .getByRole('dialog')
          .getByRole('button', { name: '放入房间' })
          .click()
        const result = await verifyPublicPlayback(page, peer, started)
        console.log(JSON.stringify({ name, ...result }))
        const main = page.locator('video')
        const guest = peer.locator('video')
        await main.evaluate((v: HTMLVideoElement) => v.pause())
        await expect(guest).toHaveJSProperty('paused', true)
        const position = await main.evaluate(
          (v: HTMLVideoElement) => v.currentTime,
        )
        await peer.reload()
        await expect(page.getByText('2/2 可播放')).toBeVisible()
        await expect
          .poll(() =>
            guest.evaluate(
              (v: HTMLVideoElement, t) => Math.abs(v.currentTime - t),
              position,
            ),
          )
          .toBeLessThan(0.5)
        await page.getByRole('button', { name: '离开房间' }).click()
        await expect(
          peer.getByRole('button', { name: '成员 · 1' }),
        ).toBeVisible()
        await expect(peer.getByRole('button', { name: '换片' })).toBeEnabled()
        await expect(guest).toHaveJSProperty('paused', true)
        await guest.evaluate((v: HTMLVideoElement) => v.play())
        await expect
          .poll(() => guest.evaluate((v: HTMLVideoElement) => v.currentTime))
          .toBeGreaterThan(position + 0.2)
        await guest.evaluate((v: HTMLVideoElement) => v.pause())
        const late = await browser.newPage()
        try {
          await assets(late)
          let connections = 0
          let disconnect!: () => Promise<void[]>
          await late.routeWebSocket(/\/socket\.io\//, client => {
            const server = client.connectToServer()
            connections++
            disconnect = () => Promise.all([client.close(), server.close()])
          })
          await new RoomHelper(late).joinRoom(url, '晚到成员', true)
          const joined = late.locator('video')
          await expect(late.getByText('2/2 可播放')).toBeVisible()
          const held = await guest.evaluate(
            (v: HTMLVideoElement) => v.currentTime,
          )
          await expect
            .poll(() =>
              joined.evaluate(
                (v: HTMLVideoElement, t) => Math.abs(v.currentTime - t),
                held,
              ),
            )
            .toBeLessThan(0.5)
          await disconnect()
          await expect.poll(() => connections).toBeGreaterThan(1)
          await expect(late.getByText('2/2 可播放')).toBeVisible()
          const target = await guest.evaluate(
            (v: HTMLVideoElement) => (v.currentTime = v.duration * 0.3),
          )
          await expect
            .poll(() =>
              joined.evaluate(
                (v: HTMLVideoElement, t) =>
                  v.readyState >= 2 &&
                  !v.seeking &&
                  Math.abs(v.currentTime - t) < 0.5,
                target,
              ),
            )
            .toBe(true)
        } finally {
          await late.close()
        }
      } finally {
        await peer.close()
      }
    },
  )
  test('公开点播首页确认 · ' + name, async ({ page, context }) => {
    await assets(page)
    await context.grantPermissions(['clipboard-write', 'clipboard-read'])
    await page.goto('/')
    await expect(
      page.getByText(/可粘贴哔哩哔哩、YouTube/).filter({ visible: true }),
    ).toBeVisible()
    await page.getByPlaceholder('例如: Jack').fill('房主用户')
    await page.getByRole('heading', { name: /和朋友一起看/ }).click()
    await page.evaluate(link => navigator.clipboard.writeText(link), link)
    await page.keyboard.press('ControlOrMeta+v')
    await expect(page.getByRole('group', { name: '影片预览' })).toBeVisible()
    await page.getByRole('button', { name: '创建并放入影片' }).click()
    await expect(page.getByText('1/1 可播放')).toBeVisible({ timeout: 30000 })
    await expect(page.locator('video')).toHaveJSProperty('paused', true)
  })
}

test('新片检查失败保留原片和字幕，HLS 子请求和重定向受限', async ({ page }) => {
  await assets(page)
  const room = new RoomHelper(page)
  await room.createRoom('房主用户')
  await room.injectVideoFile('e2e/test-assets/portrait.mp4')
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  const video = page
    .getByRole('region', { name: '视频播放器' })
    .locator('video')
  const original = await video.getAttribute('src')
  await page.getByRole('button', { name: '换片' }).click()
  await page.getByRole('button', { name: '粘贴选片' }).click()
  const field = page.getByLabel('视频链接')
  const manifest = publicVideos[1][1]
  const headers = { 'access-control-allow-origin': '*' }
  let privateRequests = 0
  await page.route('http://127.0.0.1:4329/**', r => {
    privateRequests++
    return r.abort()
  })
  await page.route(manifest, r =>
    r.fulfill({ headers, body: '#EXTM3U\n#EXTINF:10,\nlive.ts' }),
  )
  await field.fill(manifest)
  const confirm = page.getByRole('button', { name: '确认换片' })
  await confirm.click()
  await expect(page.getByRole('alert')).toContainText('不能同步跳转')
  await page.route(manifest, r =>
    r.fulfill({
      headers,
      body: '#EXTM3U\n#EXTINF:10,\nhttp://127.0.0.1:4329/local.ts\n#EXT-X-ENDLIST',
    }),
  )
  await confirm.click()
  await expect(page.getByRole('alert')).toContainText('分片同源')
  await page.getByRole('button', { name: '更换链接' }).click()
  await page.route('https://media.w3.org/redirect.mp4', r =>
    r.fulfill({
      status: 302,
      headers: { location: 'http://127.0.0.1:4329/local.mp4' },
    }),
  )
  await field.fill('https://media.w3.org/redirect.mp4')
  await confirm.click()
  await expect(page.getByRole('alert')).toContainText('检查网络或代理')
  await page.getByRole('button', { name: '取消选片' }).click()
  expect(privateRequests).toBe(0)
  await expect(video).toHaveAttribute('src', original!)
  await expect(video.locator('track')).toHaveCount(1)
})

test('HLS 单端分片失败后独立重试，房主沿用原媒体', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000)
  await assets(page)
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const peer = await browser.newPage()
  try {
    await assets(peer)
    let fail = true
    await peer.route('**/segments.bin', r =>
      fail
        ? r.fulfill({
            status: 403,
            headers: { 'access-control-allow-origin': '*' },
          })
        : r.fallback(),
    )
    await new RoomHelper(peer).joinRoom(url, '成员', true)
    await page.getByRole('button', { name: '粘贴选片' }).click()
    await page.getByLabel('视频链接').fill(publicVideos[1][1])
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('1/2 可播放')).toBeVisible()
    const hostVideo = page.locator('video')
    const address = await hostVideo.getAttribute('src')
    await hostVideo.evaluate((v: HTMLVideoElement) => v.play())
    await expect(
      peer.getByText('源站拒绝访问，请重试或联系房主更换公开直链'),
    ).toBeVisible({
      timeout: 45000,
    })
    fail = false
    await peer.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 20000 })
    await expect(hostVideo).toHaveAttribute('src', address!)
  } finally {
    await peer.close()
  }
})

test('成员设备缺少 Media Source 时提示浏览器能力限制，房主仍可正常开播', async ({
  page,
  browser,
}) => {
  await assets(page)
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const peer = await browser.newPage()
  try {
    await peer.addInitScript(() => {
      for (const name of [
        'MediaSource',
        'WebKitMediaSource',
        'ManagedMediaSource',
      ])
        Reflect.deleteProperty(window, name)
    })
    await assets(peer)
    await new RoomHelper(peer).joinRoom(url, '成员', true)
    await page.getByRole('button', { name: '粘贴选片' }).click()
    await page.getByLabel('视频链接').fill(publicVideos[1][1])
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(
      peer.getByText(
        '当前浏览器无法安全加载此直链，请使用 HTTPS 页面和新版浏览器',
      ),
    ).toBeVisible()
    await expect(page.getByText('1/2 可播放')).toBeVisible()
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect
      .poll(() =>
        page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime),
      )
      .toBeGreaterThan(0.3)
  } finally {
    await peer.close()
  }
})

test('HLS 元数据轨道与外挂字幕可以独立使用', async ({ page }) => {
  await assets(page)
  await new RoomHelper(page).createRoom('房主用户')
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接').fill(publicVideos[1][1])
  await page.getByRole('button', { name: '放入房间' }).click()
  await expect(page.getByText('1/1 可播放')).toBeVisible()
  const video = page
    .getByRole('region', { name: '视频播放器' })
    .locator('video')
  await video.evaluate((v: HTMLVideoElement) => {
    v.addTextTrack('metadata', 'ID3').mode = 'hidden'
  })
  const captions = page.getByRole('button', { name: '显示字幕' })
  await expect(captions).toHaveCount(0)
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  await expect(captions).toHaveAttribute('aria-pressed', 'true')
  await captions.click()
  await expect
    .poll(() =>
      video.evaluate(
        (v: HTMLVideoElement) => v.querySelector('track')?.track.mode,
      ),
    )
    .toBe('hidden')
  await captions.click()
  await expect
    .poll(() =>
      video.evaluate((v: HTMLVideoElement) => [
        v.querySelector('track')?.track.mode,
        Array.from(v.textTracks).find(t => t.label === 'ID3')?.mode,
      ]),
    )
    .toEqual(['showing', 'hidden'])
})
