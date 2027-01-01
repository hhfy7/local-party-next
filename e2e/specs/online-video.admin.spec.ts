import { test, expect } from '@playwright/test'
import { loginAdmin } from '../fixtures/auth-helper'
import {
  cdn,
  identify,
  link,
  offline,
  peerPage,
  serveRange,
  serveVideo,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

test('在线成员换址恢复后后台只记录该端故障，实际跟随播放才记共同开播', async ({
  page,
  browser,
}) => {
  // Three independent pages, a real media retry and a dashboard refresh.
  // Keep the joint playback assertion on its own 12-second deadline.
  test.setTimeout(60000)
  const { roomId, url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  const admin = await peerPage(browser)
  try {
    await serveVideo(page)
    const failed = new Set<string>()
    await guest.route(cdn, route => {
      failed.add(route.request().url())
      return failed.size === 1
        ? route.fulfill({ status: 403 })
        : serveRange(route)
    })
    await new RoomHelper(guest).joinRoom(url, '成员丁')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await loginAdmin(admin)
    await admin.getByRole('complementary').getByText(new RegExp(roomId)).click()
    const details = admin.getByRole('article')
    await expect(details).toContainText('成员丁 · 播放失败 · 已恢复')
    await expect(details).toContainText('成员丁 · 播放失败 · 已恢复 · 自动')
    await expect(details).not.toContainText('房主用户 · 播放失败')
    await expect(details).not.toContainText('首次共同开播')
    await page
      .locator('video')
      .evaluate((video: HTMLVideoElement) => video.play())
    await expect(guest.locator('video')).toHaveJSProperty('paused', false)
    await expect(details).toContainText('成员丁 · 首次共同开播', {
      timeout: 12000,
    })
    expect(
      await (await admin.request.get('/api/admin/live')).text(),
    ).not.toMatch(/bilivideo|放映室测试短片|BV1PnnK61E6r/)
  } finally {
    await guest.close()
    await admin.close()
  }
})

test('看板区分加载失败与换片失败，恢复和关闭后保留昵称与来源且不记录影片身份', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  const { url, roomId } = await new RoomHelper(page).createRoom('房主用户')
  const id = new URL(url).searchParams.get('session')!
  const member = await peerPage(browser)
  const admin = await peerPage(browser, {
    viewport: { width: 1340, height: 950 },
  })
  const detail = admin.getByRole('article')
  const refresh = () => admin.getByRole('button', { name: '刷新' }).click()
  try {
    await serveVideo(page)
    await member.route(cdn, route => route.fulfill({ status: 403 }))
    await new RoomHelper(member).joinRoom(url, '小川')
    await identify(page, link + '/?p=2')
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(
      member.getByRole('button', { name: '重试', exact: true }),
    ).toBeVisible()
    await expect(page.getByText('1/2 可播放')).toBeVisible()
    await page.locator('video').evaluate((v: HTMLVideoElement) => {
      v.currentTime = 6
      v.playbackRate = 1.5
    })
    await loginAdmin(admin)
    await admin.getByRole('button', { name: '影片来源' }).click()
    await admin.getByRole('option', { name: '本地文件', exact: true }).click()
    const row = admin.getByRole('complementary').getByText(new RegExp(roomId))
    await expect(row).toHaveCount(0)
    await admin.getByRole('button', { name: '影片来源' }).click()
    await admin.getByRole('option', { name: '哔哩哔哩', exact: true }).click()
    await row.click()
    await expect(detail).toContainText('哔哩哔哩 · P2')
    await expect(detail).toContainText('1/2 就绪')
    await expect(detail).toContainText('等待手动重试')
    await expect(detail).toContainText('小川 · 播放失败')
    await expect(
      detail.getByRole('progressbar', { name: '房主进度' }),
    ).toBeVisible()
    await expect(detail).toContainText('1.5×')
    await expect(detail).toContainText('00:06')
    await admin.locator('summary').filter({ hasText: '近 10 分钟' }).click()
    await expect(admin.getByRole('complementary')).toContainText('换址')
    await admin.screenshot({ path: test.info().outputPath('monitor.png') })
    await admin.setViewportSize({ width: 375, height: 820 })
    await admin.screenshot({ path: test.info().outputPath('mobile.png') })
    expect(await detail.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    )
    await member.unroute(cdn)
    await serveVideo(member)
    await member.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await page.getByRole('button', { name: '换片' }).click()
    await identify(page, link + '/?p=3')
    await page.getByRole('button', { name: '确认换片' }).click()
    await expect(page.getByRole('alert')).toContainText('单段 MP4')
    await refresh()
    await expect(detail).toContainText('最近换片 · 哔哩哔哩 · 取址失败')
    await expect(detail).toContainText('当前影片未更换')
    await expect(detail).toContainText('哔哩哔哩 · P2')
    await expect(detail).toContainText('小川 · 播放失败 · 已恢复')
    await expect(detail).toContainText('2/2 就绪')
    const live = await (await admin.request.get('/api/admin/live')).text()
    expect(live).not.toMatch(
      /第一集|第二集|分离音轨|放映室测试短片|coverUrl|hdslb|bilivideo|BV1PnnK61E6r/,
    )
    await detail.getByText('强制关房', { exact: true }).click()
    await admin.getByRole('button', { name: '关房原因' }).click()
    await admin.getByRole('option', { name: '应成员请求', exact: true }).click()
    await admin.getByRole('button', { name: '确认关闭' }).click()
    await expect(detail).toContainText('选片 1 次 · 哔哩哔哩')
    await expect(detail).toContainText('在线加载失败 1 次')
    await expect(detail).toContainText('手动重试 1 次')
    await expect(detail).toContainText('平均用时')
    await expect(detail).toContainText('取址 2 次')
    await expect(detail).not.toContainText('分享完成 0/0')
    const history = await (
      await admin.request.get('/api/admin/history?sessionId=' + id)
    ).text()
    expect(history).not.toMatch(
      /第二集|分离音轨|放映室测试短片|coverUrl|hdslb|bilivideo|BV1PnnK61E6r|"position"|"part"|"duration"/,
    )
    expect(JSON.parse(history).rows[0]).toMatchObject({
      sources: ['bilibili'],
      selections: 1,
      loadFailures: 1,
      loadRecovered: 1,
      sourceFailures: 1,
    })
  } finally {
    await member.close()
    await admin.close()
  }
})
