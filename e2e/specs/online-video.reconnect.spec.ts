import { serveVersion } from '../fixtures/public-video'
import { readFileSync } from 'node:fs'
import { expect, test, type Page, type Route } from '@playwright/test'
import { offline, deferVideoPreload } from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

const red = readFileSync('e2e/test-assets/version-red.mp4')
const blue = readFileSync('e2e/test-assets/version-blue.mp4')
const mp4 = 'https://media.w3.org/2010/05/sintel/trailer.mp4'
async function select(page: Page, link: string, replace = false) {
  if (replace)
    await page.getByRole('button', { name: '换片', exact: true }).click()
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接').fill(link)
  await page
    .getByRole('button', { name: replace ? '确认换片' : '放入房间' })
    .click()
}
function serve(route: Route, bytes: Buffer) {
  return route.fulfill({
    status: 200,
    contentType: 'video/mp4',
    headers: {
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
    body: bytes,
  })
}
async function color(p: Page) {
  return p.locator('video').evaluate((v: HTMLVideoElement) => {
    const c = document.createElement('canvas').getContext('2d')!
    c.drawImage(v, 0, 0, 1, 1)
    const rgb = c.getImageData(0, 0, 1, 1).data
    const diff = rgb[2]! - rgb[0]!
    return diff > 100 ? 'blue' : diff < -100 ? 'red' : 'unknown'
  })
}

test('同一地址重新发布后，断线重连成员应与新房间快照同版', async ({
  page,
  browser,
}) => {
  test.setTimeout(120000)
  const peer = await browser.newPage()
  const late = await browser.newPage()
  try {
    let bytes = red
    for (const player of [page, peer, late]) {
      await offline(player)
      await player.route(mp4, r => serve(r, bytes))
    }
    let disconnect!: () => Promise<void[]>
    await peer.routeWebSocket(/\/socket\.io\//, client => {
      const server = client.connectToServer()
      disconnect = () => Promise.all([client.close(), server.close()])
    })
    const { url } = await new RoomHelper(page).createRoom('房主')
    await select(page, mp4)
    await expect(page.getByText('1/1 可播放')).toBeVisible({ timeout: 15000 })
    await new RoomHelper(peer).joinRoom(url, '成员一', true)
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 18000 })
    expect(await color(peer)).toBe('red')
    // 模拟源站更换同名文件。晚加入者发现换版，房主可以在原房重选。
    bytes = blue
    await new RoomHelper(late).joinRoom(url, '成员二', true)
    await expect(
      late.getByText('视频与房间原版不一致，请联系房主重新选片'),
    ).toBeVisible({ timeout: 18000 })
    await peer.context().setOffline(true)
    await disconnect()
    await expect(page.getByText('1/2 可播放')).toBeVisible({ timeout: 12000 })
    await select(page, mp4, true)
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 18000 })
    expect(await color(page)).toBe('blue')
    expect(await color(late)).toBe('blue')
    await peer.context().setOffline(false)
    await expect(page.getByText('3/3 可播放')).toBeVisible({ timeout: 25000 })
    expect(await color(peer)).toBe('blue')
  } finally {
    await peer.close()
    await late.close()
  }
})

test('已核对的直链在延迟预载时可以点按加载暂停画面', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    for (const p of [page, phone]) {
      await offline(p)
      await p.route(mp4, r => serve(r, red))
    }
    await deferVideoPreload(phone, true)
    const { url } = await new RoomHelper(page).createRoom('房主')
    await select(page, mp4)
    await expect(page.getByText('1/1 可播放')).toBeVisible({ timeout: 15000 })
    await new RoomHelper(phone).joinRoom(url, '手机成员', true)
    const load = phone.getByRole('button', { name: '点击加载画面' })
    // 自动恢复成功同样满足需求。
    await expect
      .poll(
        async () =>
          (await load.isVisible()) ||
          (await phone
            .locator('video')
            .evaluate((v: HTMLVideoElement) => v.videoWidth === 192)),
        { timeout: 18000 },
      )
      .toBe(true)
    if (await load.isVisible()) await load.tap()
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 8000 })
    await expect(phone.locator('video')).toHaveJSProperty('videoWidth', 192)
    await expect(phone.locator('video')).toHaveJSProperty('paused', true)
  } finally {
    await phone.close()
  }
})

test('无版本证据时成员加载失败提示重选，隐藏无效重试按钮', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  const peer = await browser.newPage()
  try {
    for (const p of [page, peer]) await offline(p)
    const large = Buffer.concat([red, Buffer.alloc(32 * 1024 * 1024)])
    await page.route(mp4, r => serveVersion(r, large, undefined))
    await page.context().route(mp4, r => serveVersion(r, large, undefined))
    let n = 0
    await peer
      .context()
      .route(mp4, r =>
        ++n === 1
          ? r.fulfill({ status: 403, body: '' })
          : serveVersion(r, large, undefined),
      )
    const { url } = await new RoomHelper(page).createRoom('房主')
    await new RoomHelper(peer).joinRoom(url, '成员', true)
    await select(page, mp4)
    await expect(page.getByText('1/2 可播放')).toBeVisible({ timeout: 20000 })
    const notice = peer.getByText('无法确认原视频版本，请联系房主重新选片')
    const retry = peer.getByRole('button', { name: '重试', exact: true })
    await expect(notice).toBeVisible()
    await expect(retry).toHaveCount(0)
    expect(n).toBeGreaterThan(0)
    await expect(page.locator('video')).toHaveJSProperty('videoWidth', 192)
  } finally {
    await peer.close()
  }
})

test('有登录 Cookie 也只匿名读公开地址，401 时不发布或改用原生地址', async ({
  page,
}) => {
  await offline(page)
  await page.context().addCookies([
    {
      url: mp4,
      name: 'session',
      value: 'only-for-test',
      secure: true,
      sameSite: 'None',
    },
  ])
  let reads = 0
  await page.route(mp4, async route => {
    reads++
    const headers = await route.request().allHeaders()
    expect(headers.cookie).toBeUndefined()
    expect(headers.referer).toBeUndefined()
    await route.fulfill({
      status: 401,
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await new RoomHelper(page).createRoom('房主')
  await select(page, mp4)
  await expect(page.getByRole('alert')).toContainText('源站拒绝访问')
  await expect(page.locator('video')).toHaveCount(0)
  expect(reads).toBe(1)
})
