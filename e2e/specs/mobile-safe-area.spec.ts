import { test, expect, devices } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ ...devices['Pixel 5'] })

test('缩短手机视口后，输入框仍在可操作的安全区域', async ({ page }) => {
  await new RoomHelper(page).createRoom('手机成员')
  await page.getByRole('button', { name: '聊天', exact: true }).tap()
  const input = page
    .getByPlaceholder('聊天或粘贴链接')
    .filter({ visible: true })
  const size = devices['Pixel 5'].viewport
  for (const { width, height } of [
    size,
    { width: size.width, height: size.height - 250 },
    { width: 320, height: 270 },
  ]) {
    await page.setViewportSize({ width, height })
    await expect(
      page.getByRole('complementary', { name: '房间面板' }),
    ).toBeInViewport()
    await expect(input).toBeInViewport({ ratio: 1 })
    const box = await input.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y + box!.height).toBeLessThanOrEqual(height - 10)
  }
})

test('连续发送消息后最新消息和输入框仍可见', async ({ page }, testInfo) => {
  await new RoomHelper(page).createRoom('手机成员')
  await page.getByRole('button', { name: '聊天', exact: true }).tap()
  const input = page
    .getByPlaceholder('聊天或粘贴链接')
    .filter({ visible: true })
  for (let i = 1; i <= 15; i++) {
    await input.fill(`消息 ${i}`)
    await input.press('Enter')
    await expect(
      page.getByText(`消息 ${i}`, { exact: true }).filter({ visible: true }),
    ).toBeInViewport()
  }
  await expect(input).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('mobile-messages.png') })
  await testInfo.attach('mobile-messages', {
    path: testInfo.outputPath('mobile-messages.png'),
    contentType: 'image/png',
  })
})
