import { test, expect } from '@playwright/test'
import { testVideo } from '../fixtures/sized-video'
import { RoomHelper } from '../fixtures/room-helper'

const api = 'http://127.0.0.1:4310/maintenance/'

test.afterEach(async ({ request }) => {
  expect((await request.post(api + 'resume')).ok()).toBe(true)
})

test('维护计划推送到手机房间和首页，暂停建房后邀请仍能进场，取消后恢复', async ({
  page,
  browser,
  request,
}) => {
  const schedule = async (minutes: number) => {
    const response = await request.post(api + 'schedule', {
      data: { deadline: Date.now() + minutes * 60_000 },
    })
    expect(response.ok()).toBe(true)
  }
  const resume = async () =>
    expect((await request.post(api + 'resume')).ok()).toBe(true)
  await page.setViewportSize({ width: 360, height: 740 })
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await RoomHelper.open(browser)
  try {
    await guest.page.goto('/')
    const name = guest.page.getByPlaceholder('例如: Jack')
    const create = guest.page.getByRole('button', { name: '创建并进入' })
    await name.fill('测试成员')
    await schedule(20)
    await expect(page.getByText('更新预告')).toBeInViewport()
    await expect(guest.page.getByText('系统维护中')).toBeVisible()
    await expect(name).toBeFocused()
    await expect(create).toBeEnabled()
    await resume()
    await expect(page.getByText('更新预告')).toHaveCount(0)
    await schedule(4)
    await expect(page.getByText('更新提醒')).toBeInViewport()
    await expect(
      page.getByRole('button', { name: '邀请朋友' }),
    ).toBeInViewport()
    await expect(create).toBeDisabled()
    await guest.page.reload()
    await name.fill('测试成员')
    await expect(guest.page.getByText(/暂停建房/)).toBeVisible()
    await expect(create).toBeDisabled()
    await guest.joinRoom(url, '测试成员')
    await expect(guest.page.getByText('更新提醒')).toBeInViewport()
    await resume()
    await expect(guest.page.getByText('更新提醒')).toHaveCount(0)
    await expect(page.getByText('更新提醒')).toHaveCount(0)
  } finally {
    await guest.page.close()
  }
})

test('全屏播放期间能看到最后一分钟的提醒，撤销不退出全屏、不暂停视频', async ({
  page,
  request,
}) => {
  const host = new RoomHelper(page)
  await host.createRoom('房主用户')
  await host.injectVideoFile(testVideo)
  const video = page.locator('video')
  await video.evaluate((v: HTMLVideoElement) => v.play())
  await page.getByRole('button', { name: '全屏', exact: true }).click()
  const player = page.locator('.cinema-player:fullscreen')
  await expect(player).toBeVisible()
  const response = await request.post(api + 'schedule', {
    data: { deadline: Date.now() + 50_000 },
  })
  expect(response.ok()).toBe(true)
  await expect(player.getByText('更新倒计时')).toBeInViewport()
  await expect(video).toHaveJSProperty('paused', false)
  expect((await request.post(api + 'resume')).ok()).toBe(true)
  await expect(player.getByRole('timer')).toHaveCount(0)
  await expect(player).toBeVisible()
  await expect(video).toHaveJSProperty('paused', false)
})
