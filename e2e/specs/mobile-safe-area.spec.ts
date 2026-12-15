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

test('竖片播放时上拉放大聊天区，能翻阅历史，下拉还原同一视频与草稿', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const host = new RoomHelper(page)
  await host.createRoom('手机房主')
  await host.injectVideoFile('e2e/test-assets/portrait.mp4')
  const video = page.locator('video')
  const element = await video.elementHandle()
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 4
  })
  const log = page.getByRole('log')
  const draft = page.getByLabel('聊天消息')
  const expand = page.getByRole('button', { name: '放大聊天区' })
  const restore = page.getByRole('button', { name: '还原播放区' })
  const header = page.locator('.panel-head')
  const height = () => log.evaluate(el => el.clientHeight)
  const bottomGap = () =>
    log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)
  await expect.poll(height).toBeGreaterThan(120)
  await expect(expand).toBeInViewport({ ratio: 1 })
  for (let i = 1; i <= 12; i++) {
    await draft.fill('看电影 ' + i)
    await draft.press('Enter')
    await expect(log.getByText('看电影 ' + i, { exact: true })).toBeInViewport({
      ratio: 1,
    })
  }
  await draft.fill('保留我的草稿')
  await expand.tap()
  await page.setViewportSize({ width: 320, height: 480 })
  await expect(draft).toBeInViewport({ ratio: 1 })
  await expect.poll(height).toBeGreaterThan(250)
  await expect.poll(bottomGap).toBeLessThanOrEqual(2)
  await restore.tap()
  await expect(video).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 390, height: 844 })
  await expand.tap()
  await page.getByRole('button', { name: '全屏', exact: true }).tap()
  await expect(
    page.locator('.cinema-player[data-page-fullscreen="true"]'),
  ).toBeVisible()
  await expect(draft).toBeHidden()
  await expect(video).toBeInViewport({ ratio: 1 })
  expect((await video.boundingBox())!.height).toBe(844)
  await page.getByRole('button', { name: '退出全屏' }).tap()
  await expect(restore).toBeInViewport()
  await restore.tap()
  await expect(expand).toBeVisible()
  await expect.poll(bottomGap).toBeLessThanOrEqual(2)
  const cdp = await page.context().newCDPSession(page)
  async function swipe(target: typeof log, distance: number) {
    const box = (await target.boundingBox())!
    const x = box.x + box.width * 0.52
    const y = box.y + box.height / 2
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y }],
    })
    for (let i = 1; i <= 6; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + (distance * i) / 6 }],
      })
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
  }
  await swipe(log, -90)
  await expect(restore).toBeVisible()
  await expect.poll(height).toBeGreaterThan(365)
  await expect(draft).toBeInViewport({ ratio: 1 })
  const bottom = await log.evaluate(el => el.scrollTop)
  expect(bottom).toBeGreaterThan(0)
  // Let the browser finish the inertial scroll before tapping other controls.
  const scrolled = page.evaluate(
    () =>
      new Promise<void>(resolve =>
        document
          .querySelector('[role="log"]')!
          .addEventListener('scrollend', () => resolve(), { once: true }),
      ),
  )
  await swipe(log, 145)
  await scrolled
  await expect
    .poll(() => log.evaluate(el => el.scrollTop))
    .toBeLessThan(bottom - 50)
  await expect(restore).toBeVisible()
  await swipe(header, 95)
  await expect(expand).toBeVisible()
  await expect.poll(bottomGap).toBeGreaterThan(48)
  await swipe(header, -90)
  await expect(restore).toBeVisible()
  await cdp.detach()
  await expect(draft).toHaveValue('保留我的草稿')
  await expect(video).toHaveJSProperty('currentTime', 4)
  expect(await element.evaluate(el => el.isConnected)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(restore).toBeHidden()
  await expect(draft).toBeInViewport({ ratio: 1 })
})
