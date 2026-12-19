import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test('移除后同一网络的新成员暂时受限，其他已有成员仍可恢复', async ({
  browser,
  page,
}) => {
  const removed = await browser.newPage()
  const returning = await browser.newPage()
  const newcomer = await browser.newPage()
  try {
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(returning).joinRoom(url, '保留成员')
    await new RoomHelper(removed).joinRoom(url, '被移除成员')
    await page.getByRole('button', { name: '被移除成员的成员操作' }).click()
    await page.getByRole('button', { name: '移除成员', exact: true }).click()
    await page.getByRole('button', { name: '确认移除' }).click()
    await expect(removed.getByText(/已被房主移出/)).toBeVisible()
    await newcomer.goto(url)
    await newcomer.getByLabel('你的昵称').fill('同网新人')
    await newcomer.getByRole('button', { name: '进入房间' }).click()
    await expect(newcomer.getByRole('alert')).toContainText(
      /请等待 \d+ 分钟后重试/,
    )
    await returning.reload()
    await expect(
      returning.getByRole('article', { name: '保留成员' }),
    ).toBeVisible()
    await expect(page.getByRole('article')).toHaveCount(2)
    await expect(page.getByRole('article', { name: '同网新人' })).toHaveCount(0)
  } finally {
    await Promise.all([removed.close(), returning.close(), newcomer.close()])
  }
})

for (const scenario of [
  { name: '桌面', viewport: { width: 1280, height: 800 }, touch: false },
  { name: '手机', viewport: { width: 375, height: 667 }, touch: true },
  { name: '平板', viewport: { width: 768, height: 1024 }, touch: true },
]) {
  test(`${scenario.name}：房主能正常触达移除操作，确认后成员离开`, async ({
    browser,
  }) => {
    const host = await browser.newPage({
      viewport: scenario.viewport,
      hasTouch: scenario.touch,
    })
    const guest = await browser.newPage()
    try {
      const helper = new RoomHelper(host)
      const { url } = await helper.createRoom('HostUser')
      await new RoomHelper(guest).joinRoom(url, 'GuestUser', true)
      if (scenario.viewport.width < 768)
        await host.getByRole('button', { name: /^成员 · \d+$/ }).click()
      const kick = host.getByRole('button', { name: 'GuestUser的成员操作' })
      await expect(kick).toBeInViewport()
      await (scenario.touch ? kick.tap() : kick.click())
      await host.getByRole('button', { name: '移除成员', exact: true }).click()
      const dialog = host.getByRole('dialog', { name: '移除成员' })
      await expect(dialog).toBeInViewport({ ratio: 1 })
      const bounds = await dialog.boundingBox()
      const trigger = await kick.boundingBox()
      if (!bounds || !trigger) throw new Error('成员操作位置不可用')
      expect(
        Math.abs(bounds.x + bounds.width - trigger.x - trigger.width),
      ).toBeLessThan(48)
      await dialog.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(kick).toBeFocused()
      await (scenario.touch ? kick.tap() : kick.click())
      await host.getByRole('button', { name: '移除成员', exact: true }).click()
      await dialog.getByRole('button', { name: '确认移除' }).click()
      await expect(guest.getByText(/已被房主移出/)).toBeVisible()
      await expect(guest).toHaveURL(/\/$/)
      await expect(kick).toHaveCount(0)

      // 有效恢复凭据仍然允许房主重新加入。
      await host.reload()
      await helper.injectVideoFile('e2e/test-assets/small-video.mp4')
      await expect(
        host.getByRole('button', { name: '上传字幕 (CC)' }),
      ).toBeVisible()
    } finally {
      await Promise.all([host.close(), guest.close()])
    }
  })
}
