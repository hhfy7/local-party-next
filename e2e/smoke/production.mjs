import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { startProductionServer } from '../fixtures/production-server.mjs'

if (!process.env.SMOKE_BASE_URL) await import('./database.mjs')
const server = process.env.SMOKE_BASE_URL ? null : await startProductionServer()
const base = process.env.SMOKE_BASE_URL ?? server.base
const browser = await chromium.launch({
  ...(process.env.PLAYWRIGHT_CHROMIUM
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
    : {}),
  headless: true,
})
try {
  const entry = await fetch(base)
  assert.equal(entry.status, 200)
  const html = await entry.text()
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(
    match => match[1],
  )
  assert.ok(
    assets.some(asset => asset.endsWith('.js')) &&
      assets.some(asset => asset.endsWith('.css')),
  )
  for (const asset of assets) {
    const response = await fetch(new URL(asset, base))
    assert.equal(response.status, 200)
    assert.match(
      response.headers.get('content-type') ?? '',
      asset.endsWith('.css') ? /text\/css/ : /javascript/,
    )
    assert.ok((await response.text()).length > 100)
  }
  assert.equal(
    (await fetch(new URL('assets/does-not-exist.js', base))).status,
    404,
  )
  const host = await browser.newPage(),
    member = await browser.newPage()
  const errors = []
  for (const page of [host, member])
    page.on('pageerror', error => errors.push(error.message))
  const adminStatus = (await fetch(new URL('/api/admin/live', base))).status
  assert.ok(adminStatus === 401 || adminStatus === 503)
  await host.goto(new URL('admin', base).href)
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
  await host.getByText('创建房间', { exact: true }).click()
  await host.getByPlaceholder('例如: Jack').fill('容器验收')
  await host.getByRole('button', { name: '立即创建' }).click()
  await host.waitForURL('**/room/*')
  const roomURL = host.url()
  await member.goto(roomURL)
  await member.getByPlaceholder('例如: Jack').fill('验收成员')
  await member.getByRole('button', { name: '进入聚会' }).click()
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
  const build = await host.evaluate(() => window.getAppVersion())
  if (process.env.SMOKE_COMMIT) {
    assert.equal(build.commitHash, process.env.SMOKE_COMMIT)
    assert.equal(build.dirty, false)
  }
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify(
      {
        base,
        assets: assets.length,
        roomJoin: true,
        chat: true,
        deepRouteReload: true,
        adminStatus,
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
