import assert from 'node:assert/strict'
import { expect, type Browser } from '@playwright/test'

export async function verifyClientUpdate(
  browser: Browser,
  base: string,
  buildTime: string,
) {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } })
  try {
    // Simulate a cached entry referencing a removed room chunk. Reloads,
    // the 404 and Socket.IO all go to the real production server.
    async function openOldPage() {
      await page.route(
        /\/assets\/index-[^/]+\.js$/,
        async route => {
          const js = await (await fetch(route.request().url())).text()
          await route.fulfill({
            contentType: 'text/javascript',
            body: js
              .replaceAll(buildTime, '2020-01-01T00:00:00.000+08:00')
              .replaceAll(/RoomPage-[\w-]+\.js/g, 'RoomPage-old.js'),
          })
        },
        { times: 1 },
      )
      await page.goto(base)
    }
    let disconnect: (() => Promise<void[]>) | undefined
    await page.routeWebSocket(/\/socket\.io\//, client => {
      const server = client.connectToServer()
      client.onMessage(packet => {
        server.send(packet)
        if (packet === '5')
          disconnect = () => Promise.all([client.close(), server.close()])
      })
    })

    await openOldPage()
    const notice = page.getByText('发现新版本')
    const later = page.getByRole('button', { name: '稍后提醒' })
    const refresh = page.getByRole('button', { name: '立即刷新' })
    await expect(notice).toBeVisible()
    await expect(refresh).toBeInViewport({ ratio: 1 })
    const nickname = page.getByLabel('你的昵称')
    await nickname.fill('旧页面')
    await later.click()
    await expect(notice).toHaveCount(0)
    await expect.poll(() => !!disconnect).toBe(true)
    assert.ok(disconnect)
    await disconnect()
    await expect(notice).toBeVisible()
    await expect(nickname).toHaveValue('旧页面')
    await refresh.click()
    await expect(refresh).toHaveCount(0)
    await expect(nickname).toBeVisible()
    expect(await page.evaluate(() => window.getAppVersion().buildTime)).toBe(
      buildTime,
    )
    await expect(notice).toHaveCount(0)

    await openOldPage()
    await later.click()
    await nickname.fill('旧页面')
    await page.getByRole('button', { name: '创建并进入' }).click()
    await expect(page.getByRole('alert')).toContainText('网站已更新')
    await expect(page.getByRole('button', { name: '重试' })).toHaveCount(0)
    await refresh.click()
    await expect(page.getByRole('button', { name: '离开房间' })).toBeVisible()
    await expect(notice).toHaveCount(0)
  } finally {
    await page.close()
  }
}
