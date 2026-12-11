import { test, expect, devices } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ ...devices['Pixel 5'] })

test('手机在聊天、成员、设置之间切换', async ({ page }, testInfo) => {
  await new RoomHelper(page).createRoom('移动端用户')
  const chat = page.getByRole('button', { name: '聊天', exact: true })
  await expect(
    page.getByRole('button', { name: '复制房间邀请链接' }),
  ).toBeInViewport()
  await expect(page.getByRole('textbox', { name: '聊天消息' })).toBeHidden()
  await testInfo.attach('候场首屏', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await chat.tap()
  const draft = page.getByRole('textbox', { name: '聊天消息' })
  await draft.fill('稍后再发')
  await chat.tap()
  await expect(draft).toBeHidden()
  await chat.tap()
  await expect(draft).toHaveValue('稍后再发')
  const tabTop = (await chat.boundingBox())!.y
  await expect(
    page.getByPlaceholder('聊点什么...').filter({ visible: true }),
  ).toBeInViewport()
  await expect(
    page
      .getByText('暂无消息，打个招呼吧！', { exact: true })
      .filter({ visible: true }),
  ).toBeInViewport()
  await expect(page.getByRole('textbox', { name: '聊天消息' })).toHaveCount(1)
  await page.screenshot({ path: testInfo.outputPath('mobile-chat.png') })
  await testInfo.attach('mobile-chat', {
    path: testInfo.outputPath('mobile-chat.png'),
    contentType: 'image/png',
  })

  await page.getByRole('button', { name: '成员', exact: true }).click()
  await expect(
    page.getByText('移动端用户', { exact: true }).filter({ visible: true }),
  ).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('mobile-members.png') })
  await testInfo.attach('mobile-members', {
    path: testInfo.outputPath('mobile-members.png'),
    contentType: 'image/png',
  })

  await page.getByRole('button', { name: '设置', exact: true }).click()
  const heading = page.getByRole('heading', { name: '移动端用户的房间' })
  await expect(heading).toBeInViewport()
  expect(Math.abs((await chat.boundingBox())!.y - tabTop)).toBeLessThanOrEqual(
    1,
  )
  await expect(
    page.getByRole('button', { name: '复制房间邀请链接' }),
  ).toBeInViewport()
  await expect(page.getByRole('button', { name: '修改昵称' })).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('mobile-settings.png') })
  await testInfo.attach('mobile-settings', {
    path: testInfo.outputPath('mobile-settings.png'),
    contentType: 'image/png',
  })
})
