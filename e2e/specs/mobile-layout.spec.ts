import { test, expect, devices } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ ...devices['Pixel 5'] })

test('手机在聊天、成员、设置之间切换', async ({ page }) => {
  const { roomId } = await new RoomHelper(page).createRoom('移动端用户')
  await expect(page.getByText('房间创建成功！')).toBeHidden()
  const chat = page.getByRole('button', { name: '聊天', exact: true })
  await chat.click()
  await expect(
    page.getByPlaceholder('聊点什么...').filter({ visible: true }),
  ).toBeInViewport()
  await expect(
    page
      .getByText('暂无消息，打个招呼吧！', { exact: true })
      .filter({ visible: true }),
  ).toBeInViewport()
  await expect(page).toHaveScreenshot('mobile-chat.png')

  await page.getByRole('button', { name: '成员', exact: true }).click()
  await expect(
    page.getByText('移动端用户', { exact: true }).filter({ visible: true }),
  ).toBeInViewport()
  await expect(page).toHaveScreenshot('mobile-members.png')

  await page.getByRole('button', { name: '设置', exact: true }).click()
  const heading = page.getByRole('heading', { name: '移动端用户的房间' })
  await expect(heading).toBeInViewport()
  await expect(
    page.getByRole('button', { name: '复制房间邀请链接' }),
  ).toBeInViewport()
  await expect(page).toHaveScreenshot('mobile-settings.png', {
    mask: [page.getByText(roomId, { exact: true })],
  })
})
