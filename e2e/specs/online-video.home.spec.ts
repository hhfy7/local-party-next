import { test, expect, type Page } from '@playwright/test'
import {
  bytes,
  link,
  offline,
  peerPage,
  serveVideo,
  youtube,
  ytLink,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

async function startFromHome(page: Page, text: string, title?: RegExp) {
  const sent: string[] = []
  const previews: string[] = []
  const record = (data: string | Buffer | null) => {
    if (typeof data === 'string' && data.includes('"preview_video"'))
      previews.push(data)
    if (
      typeof data === 'string' &&
      /"(create_room|identify_video|select_video)"/.test(data)
    )
      sent.push(data)
  }
  page.on('websocket', socket =>
    socket.on('framesent', ({ payload }) => record(payload)),
  )
  page.on('request', req => {
    if (req.url().includes('/socket.io/')) record(req.postData())
  })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  await page.getByPlaceholder('例如: Jack').fill('小林')
  await page.getByRole('heading', { name: /和朋友一起看/ }).click()
  await page.evaluate(value => navigator.clipboard.writeText(value), text)
  await page.keyboard.press('ControlOrMeta+v')
  const create = page.getByRole('button', { name: '创建并放入影片' })
  await expect(create).toBeEnabled()
  const preview = page.getByRole('group', { name: '影片预览' })
  if (title) {
    await expect(preview).toContainText(title)
    if (text.includes('?p=2'))
      await expect(preview).toContainText('P2 · 第二集')
    const cover = preview.locator('img')
    await expect(cover).toHaveAttribute('referrerpolicy', 'no-referrer')
    await expect
      .poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0)
  } else {
    await expect.poll(() => previews.length).toBe(1)
    await expect(preview).toContainText('youtu.be/OverQuota01')
  }
  expect(previews).toHaveLength(1)
  expect(previews[0]).not.toMatch(/分享视频|discard|share_source|[?&]t=/)
  await expect(page.locator('video,iframe')).toHaveCount(0)
  expect(sent).toHaveLength(0)
  await create.click()
  await expect(page).toHaveURL(/\/room\//)
  return (event: string) => sent.join('').split('"' + event + '"').length - 1
}

for (const [label, url, title] of [
  ['指定分 P', link + '/?p=2', /放映室测试短片/],
  [
    '短链分享',
    '【分享视频】 https://bili2233.cn/sample2?share_source=discard',
    /你听狼人杀/,
  ],
  ['b23', 'https://b23.tv/sample1', /觉醒守卫/],
  ['YouTube', ytLink, /同步测试/],
] as const) {
  test('首页快捷建房只发布一次，停在开头 · ' + label, async ({ page }) => {
    await serveVideo(page)
    const yt = label === 'YouTube'
    if (yt) await youtube(page)
    const count = await startFromHome(page, url, title)
    if (yt) await expect(page.getByText(/房主控制 ·/)).toBeVisible()
    else {
      const video = page.locator('video')
      await expect(video).toHaveAttribute(
        'src',
        label === '指定分 P' ? /bilivideo\.com\/102\// : /bilivideo\.com/,
      )
      await expect(video).toHaveJSProperty('paused', true)
      await expect(video).toHaveJSProperty('currentTime', 0)
    }
    for (const event of ['create_room', 'identify_video', 'select_video'])
      expect(count(event)).toBe(1)
    await expect(page.getByRole('log')).not.toContainText('https://')
  })
}
test('首页快捷建房识别失败时在原房重试，候选不发给成员', async ({
  page,
  browser,
}) => {
  const count = await startFromHome(page, 'https://youtu.be/OverQuota01')
  const error = page
    .getByRole('alert')
    .filter({ hasText: '暂不支持 YouTube 播放' })
  await expect(error).toBeVisible()
  const url = page.url()
  const friend = await peerPage(browser)
  try {
    await new RoomHelper(friend).joinRoom(url, '小安', true)
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect.poll(() => count('identify_video')).toBe(2)
    await expect(error).toBeVisible()
    await expect(friend.locator('body')).not.toContainText('OverQuota01')
    await page.getByRole('button', { name: '重新选片' }).click()
    await expect(page.getByRole('region', { name: '选片' })).toBeVisible()
    await expect(page).toHaveURL(url)
    expect(count('create_room')).toBe(1)
    expect(count('select_video')).toBe(0)
  } finally {
    await friend.close()
  }
})

for (const valid of [true, false])
  test(
    '首页快捷建房拖入影片 · ' + (valid ? '解码后才发布' : '失败可在原房重试'),
    async ({ page }) => {
      const publications = trackPublications(page)
      await page.goto('/')
      await page.getByPlaceholder('例如: Jack').fill('小林')
      await page.getByLabel('拖入本地影片').evaluate(
        (el, data) => {
          const transfer = new DataTransfer()
          transfer.items.add(
            new File(
              [Uint8Array.from(atob(data), c => c.charCodeAt(0))],
              '本地片.mp4',
              { type: 'video/mp4' },
            ),
          )
          el.dispatchEvent(
            new DragEvent('drop', {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
            }),
          )
        },
        (valid ? bytes : Buffer.from('broken')).toString('base64'),
      )
      expect(publications).toHaveLength(0)
      await page.getByRole('button', { name: '创建并打开影片' }).click()
      await expect(page).toHaveURL(/\/room\//)
      const video = page.locator('video')
      if (valid) {
        await expect(page.getByText('1/1 可播放')).toBeVisible()
        await expect(video).toHaveJSProperty('paused', true)
        expect(publications).toHaveLength(1)
      } else {
        const retry = page.getByRole('button', { name: '重试', exact: true })
        await expect(retry).toBeVisible()
        const url = await video.getAttribute('src')
        await retry.click()
        await expect(video).not.toHaveAttribute('src', url!)
        await expect(retry).toBeVisible()
        await expect(
          page.getByRole('button', { name: '重新选择', exact: true }),
        ).toBeVisible()
        expect(publications).toHaveLength(0)
      }
    },
  )
function trackPublications(page: Page) {
  const sent: string[] = []
  page.on('websocket', socket =>
    socket.on('framesent', ({ payload }) => {
      if (typeof payload === 'string' && payload.includes('"publish_file"'))
        sent.push(payload)
    }),
  )
  return sent
}
