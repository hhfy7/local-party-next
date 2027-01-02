import assert from 'node:assert/strict'
import { verifyClientUpdate } from './client-update.mts'
import { verifyDelayedOffer } from './delayed-offer.mts'
import { chromium, expect } from '@playwright/test'
import { startProductionServer } from '../fixtures/production-server.mts'

interface Manifest {
  name: string
  id: string
  start_url: string
  scope: string
  display: string
  icons: { src: string; sizes: string; purpose?: string }[]
}

if (!process.env.SMOKE_BASE_URL) {
  await import('./database.mts')
  await import('./session-records.mts')
}
const server = process.env.SMOKE_BASE_URL ? null : await startProductionServer()
const base = process.env.SMOKE_BASE_URL ?? server?.base
assert.ok(base)
const browser = await chromium.launch({
  channel: 'chromium',
  ...(process.env.PLAYWRIGHT_CHROMIUM
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
    : {}),
  headless: true,
})
try {
  const redirect = await fetch(new URL('/', base), { redirect: 'manual' })
  assert.equal(redirect.status, 301)
  assert.equal(redirect.headers.get('location'), '/local-party/')
  const entry = await fetch(base)
  assert.equal(entry.status, 200)
  assert.equal(entry.headers.get('cache-control'), 'no-cache')
  const html = await entry.text()
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(
    match => {
      assert.ok(match[1])
      return match[1]
    },
  )
  assert.ok(
    assets.some(asset => asset.endsWith('.js')) &&
      assets.some(asset => asset.endsWith('.css')),
  )
  for (const asset of assets) {
    const response: Response = await fetch(new URL(asset, base), {
      headers: { 'Accept-Encoding': 'gzip' },
    })
    assert.equal(response.status, 200)
    assert.match(
      response.headers.get('cache-control') ?? '',
      /max-age=31536000, immutable/,
    )
    assert.match(
      response.headers.get('content-type') ?? '',
      asset.endsWith('.css') ? /text\/css/ : /javascript/,
    )
    // Fetch decodes gzip. The server applies its 1 KiB threshold to the
    // original bytes, including for small modulepreload chunks.
    const bytes = await response.bytes()
    assert.ok(bytes.length > 100, asset)
    assert.equal(
      response.headers.get('content-encoding'),
      bytes.length >= 1024 ? 'gzip' : null,
      `${asset} (${bytes.length} bytes)`,
    )
  }
  assert.equal(
    (await fetch(new URL('assets/does-not-exist.js', base))).status,
    404,
  )
  assert.equal((await fetch(new URL('app.cjs', base))).status, 404)
  const [host, member] = await Promise.all([
    browser.newPage(),
    browser.newPage(),
  ])
  const errors: string[] = []
  for (const page of [host, member])
    page.on('pageerror', error => errors.push(error.message))
  const adminStatus = (await fetch(new URL('/api/admin/live', base))).status
  assert.ok(adminStatus === 401 || adminStatus === 503)
  await host.goto(base)
  await host.getByRole('link', { name: '站点管理' }).click()
  await expect(host).toHaveURL(new URL('admin', base).href)
  await host.reload()
  if (adminStatus === 401)
    await expect(host.getByLabel('管理口令')).toBeVisible()
  else await expect(host.getByRole('alert')).toContainText('管理口令配置')
  if (process.env.SMOKE_ADMIN_PASSWORD) {
    assert.equal(adminStatus, 401)
    await host.getByLabel('管理口令').fill(process.env.SMOKE_ADMIN_PASSWORD)
    await host.getByRole('button', { name: '登录' }).click()
    await expect(host.getByText('当前无人观影')).toBeVisible()
    await host.getByRole('button', { name: '退出' }).click()
    await expect(host.getByLabel('管理口令')).toBeVisible()
  }
  await host.goto(base)
  await host.getByLabel('你的昵称').fill('容器验收')
  await host.getByRole('button', { name: '创建并进入' }).click()
  await host.waitForURL('**/room/*')
  const roomURL = host.url()
  const target = new URL('admin', base)
  const session = new URL(roomURL).searchParams.get('session')
  assert.ok(session)
  target.searchParams.set('selected', session)
  await expect(host.getByRole('link', { name: '管理本场' })).toHaveAttribute(
    'href',
    target.pathname + target.search,
  )
  const deepLink = await fetch(roomURL)
  assert.equal(deepLink.headers.get('cache-control'), 'no-cache')
  const invitation = await deepLink.text()
  const image = new URL('invite.jpg', base)
  assert.ok(invitation.includes('prefix="og: https://ogp.me/ns#"'))
  assert.ok(invitation.includes('property="og:type" content="website"'))
  assert.ok(invitation.includes('property="og:locale" content="zh_CN"'))
  assert.ok(invitation.includes(`property="og:url" content="${roomURL}"`))
  assert.ok(
    invitation.includes(
      'property="og:description" content="打开 Local Party，和朋友同步播放，边看边聊。"',
    ),
  )
  assert.ok(invitation.includes('property="og:title" content="来一起看电影吧"'))
  assert.ok(invitation.includes(`property="og:image" content="${image.href}"`))
  assert.equal(invitation.replace(/<meta property="og:[^>]+>\s*/g, ''), html)
  const cover = await fetch(image)
  assert.equal(cover.status, 200)
  assert.equal(cover.headers.get('content-type'), 'image/jpeg')
  assert.ok((await cover.arrayBuffer()).byteLength > 0)
  await member.goto(roomURL)
  // Installing from an invitation must never pin its room or session.
  const manifestURL = await member
    .locator('link[rel="manifest"]')
    .evaluate((link: HTMLLinkElement) => link.href)
  assert.equal(manifestURL, new URL('app.webmanifest', base).href)
  const response = await fetch(manifestURL)
  assert.equal(response.status, 200)
  assert.match(
    response.headers.get('content-type') ?? '',
    /application\/manifest\+json/,
  )
  const manifest: Manifest = await response.json()
  assert.equal(manifest.name, 'Local Party')
  assert.equal(new URL(manifest.id, base).href, base)
  assert.equal(new URL(manifest.start_url, manifestURL).href, base)
  assert.equal(new URL(manifest.scope, manifestURL).href, base)
  assert.equal(manifest.display, 'standalone')
  for (const [size, purpose] of [
    [192, 'any'],
    [512, 'any'],
    [512, 'maskable'],
  ] as const) {
    const icon = manifest.icons.find(
      item =>
        item.sizes === `${size}x${size}` && (item.purpose ?? 'any') === purpose,
    )
    assert.ok(icon, `Missing ${size}px ${purpose} icon`)
    const dimensions = await member.evaluate(async src => {
      const image = new Image()
      image.src = src
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    }, new URL(icon.src, manifestURL).href)
    assert.deepEqual(dimensions, [size, size])
  }
  await member.getByLabel('你的昵称').fill('验收成员')
  await member.getByRole('button', { name: '进入房间' }).click()
  await expect(host.getByRole('article')).toHaveCount(2)
  await member
    .getByRole('textbox', { name: '聊天消息' })
    .fill('生产 Socket 正常')
  await member.getByRole('button', { name: '发送消息' }).click()
  await expect(
    host.getByText('生产 Socket 正常', { exact: true }),
  ).toBeVisible()
  await member.reload()
  await expect(
    member.getByText('生产 Socket 正常', { exact: true }),
  ).toBeVisible()
  if (server) {
    // The in-process production build must work without platform credentials.
    delete process.env.YOUTUBE_API_KEY
    const youtubeRequests: string[] = []
    host.on('request', req => {
      if (/youtube|ytimg/.test(req.url())) youtubeRequests.push(req.url())
    })
    await host.getByRole('button', { name: '粘贴视频链接' }).click()
    await host.getByLabel('视频链接').fill('https://youtu.be/M7lc1UVf-VE')
    await expect(host.getByRole('alert')).toContainText('暂不支持 YouTube 播放')
    await expect(host.locator('iframe')).toHaveCount(0)
    await expect(member.getByRole('alert')).toHaveCount(0)
    assert.deepEqual(youtubeRequests, [])
  }
  const build = await host.evaluate(() => window.getAppVersion())
  assert.match(build.buildTime, /\+08:00$/)
  assert.ok(Number.isFinite(Date.parse(build.buildTime)))
  if (process.env.SMOKE_COMMIT) {
    assert.equal(build.commitHash, process.env.SMOKE_COMMIT)
    assert.equal(build.dirty, false)
  }
  // The two recovery paths use isolated pages and rooms. Neither needs to
  // wait for the other's reconnect, and the container only runs the first.
  await Promise.all([
    verifyClientUpdate(browser, base, build.buildTime),
    server && verifyDelayedOffer(browser, base),
  ])
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      {
        base,
        assets: assets.length,
        roomJoin: true,
        ...(server && { youtubeWithoutKey: true }),
        chat: true,
        deepRouteReload: true,
        adminStatus,
        clientUpdate: true,
        build,
        browser: browser.version(),
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
  await server?.close()
}
