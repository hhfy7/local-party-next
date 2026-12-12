import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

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
        await host.getByRole('button', { name: '成员', exact: true }).click()
      const kick = host.getByRole('button', { name: '移除成员 GuestUser' })
      await expect(kick).toBeInViewport()
      await (scenario.touch ? kick.tap() : kick.click())
      const dialog = host.getByRole('dialog', { name: '移除成员' })
      await expect(dialog).toBeInViewport({ ratio: 1 })
      await dialog.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(kick).toBeFocused()
      await (scenario.touch ? kick.tap() : kick.click())
      await dialog.getByRole('button', { name: '确认移除' }).click()
      await expect(guest.getByText(/已被房主移出/)).toBeVisible()
      await expect(guest).toHaveURL(/\/$/)
      await expect(kick).toHaveCount(0)

      // 有效恢复凭据仍然允许房主重新加入。
      await host.reload()
      await helper.injectVideoFile('e2e/test-assets/small-video.mp4')
      if (scenario.viewport.width < 768)
        await host.getByRole('button', { name: '设置', exact: true }).click()
      await expect(
        host.getByRole('button', { name: '上传字幕 (CC)' }),
      ).toBeVisible()
    } finally {
      await Promise.all([host.close(), guest.close()])
    }
  })
}
