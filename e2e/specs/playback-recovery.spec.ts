import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test('播放恢复只处理本机当前问题，重新入房前收起文件操作，换片后不再显示旧故障', async ({
  browser,
  page,
}) => {
  const host = new RoomHelper(page)
  const member = new RoomHelper(
    await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    }),
  )
  const guest = member.page
  try {
    const { url } = await host.createRoom('房主')
    await member.joinRoom(url, '成员', true)
    for (const peer of [host, member])
      await peer.injectVideoFile('e2e/test-assets/portrait.mp4')
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    const draft = guest.getByLabel('聊天消息')
    await draft.fill('保留草稿')
    const video = guest.locator('video')
    await video.evaluate((v: HTMLVideoElement) => {
      Object.defineProperty(v, 'error', { value: { code: 3 } })
      v.dispatchEvent(new Event('error'))
    })
    const format = guest.getByRole('button', { name: '检查格式' })
    await expect(format).toBeVisible()
    await expect(page.getByRole('button', { name: '检查格式' })).toHaveCount(0)
    await expect(draft).toBeFocused()
    await guest.getByRole('button', { name: '全屏', exact: true }).tap()
    await expect(
      guest.locator('.cinema-player').getByRole('button', { name: '检查格式' }),
    ).toBeInViewport()
    await expect(guest.locator('.playback-recovery')).toHaveCount(1)
    await guest.getByRole('button', { name: '退出全屏' }).tap()
    await expect(
      guest.locator('.media-tools').getByRole('button', { name: '检查格式' }),
    ).toBeInViewport()
    await format.click()
    await expect(guest.getByRole('dialog')).toContainText('无需重传')
    await guest.keyboard.press('Escape')
    await expect(format).toBeVisible()
    await guest.evaluate(async () => {
      const path = '/src/stores/useAppStore.ts'
      const { socket } = (await import(path)).useAppStore.getState()
      socket.disconnect()
    })
    await expect(guest.getByText('正在重新连接房间')).toBeVisible()
    await expect(format).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '换片' })).toHaveCount(0)
    await page
      .locator('#hidden-file-input')
      .setInputFiles('e2e/test-assets/small-video.mp4')
    await page.getByRole('button', { name: '确认更换' }).click()
    await expect(
      page.getByRole('heading', { name: 'small-video.mp4' }),
    ).toBeVisible()
    await guest.evaluate(async () => {
      const path = '/src/stores/useAppStore.ts'
      const { connect } = (await import(path)).useAppStore.getState()
      connect()
    })
    await expect(guest.getByText(/small-video.mp4/).first()).toBeVisible()
    await expect(format).toHaveCount(0)
    await expect(draft).toHaveValue('保留草稿')
  } finally {
    await guest.close()
  }
})
