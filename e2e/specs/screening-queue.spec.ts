import { expect, test, type Page } from '@playwright/test'
import {
  identify,
  link,
  offline,
  seriesLink,
  serveVideo,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ hasTouch: true })

test.beforeEach(async ({ page }) => {
  await offline(page)
  await new RoomHelper(page).createRoom('房主用户')
})

async function addFile(page: Page, name: string) {
  await page.locator('#hidden-file-input').setInputFiles({
    name,
    mimeType: 'video/mp4',
    buffer: Buffer.from(name),
  })
  await page.getByRole('button', { name: '加入待播' }).click()
}

test('同名分集置顶移动原条目和焦点，移除后相邻项接手，删空返回选片入口', async ({
  page,
}) => {
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await expect(chat).toBeVisible()
  const box = await chat.boundingBox()
  await identify(page, link)
  await page.getByRole('button', { name: '加入待播' }).click()
  await expect.poll(() => chat.boundingBox()).toEqual(box)
  await identify(page, link + '/?p=2')
  await page.getByRole('button', { name: '加入待播' }).click()
  const queue = page.getByRole('button', { name: '待播 2' })
  await queue.press('Enter')
  const panel = page.getByRole('dialog', { name: '待播列表' })
  await expect(panel.getByText(/仅房主可见/)).toContainText('2 部')
  await expect(panel.getByRole('button', { name: '关闭' })).toBeFocused()
  const rows = panel.getByRole('listitem')
  const second = rows.filter({ hasText: '第二集' })
  await expect(second.locator('img')).toHaveAttribute(
    'referrerpolicy',
    'no-referrer',
  )
  const original = await second.elementHandle()
  await second.getByRole('button', { name: /置顶/ }).press('Enter')
  await expect(rows.first()).toBeFocused()
  await expect(rows.first()).toContainText('下一部')
  expect(await rows.first().evaluate((el, old) => el === old, original)).toBe(
    true,
  )
  await page.keyboard.press('Escape')
  await expect(queue).toBeFocused()
  await page.evaluate(() => localStorage.setItem('lp_chat_covers', 'no'))
  await queue.press('Enter')
  await expect(panel.getByRole('button', { name: '关闭' })).toBeFocused()
  await expect(panel.locator('img')).toHaveCount(0)
  await rows.first().getByRole('button', { name: /移除/ }).press('Enter')
  await expect(rows.first()).toBeFocused()
  await expect(rows.first()).toContainText('第一集')
  await rows.first().getByRole('button', { name: /移除/ }).press('Enter')
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('button', { name: '粘贴选片' })).toBeFocused()
})

test('手机待播只滚动列表，极短屏仍可置顶、返回和确认，减少动效不跳行', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 270 })
  const roomPanel = page.getByLabel('房间面板')
  await expect(roomPanel).toBeVisible()
  const bounds = await roomPanel.boundingBox()
  await addFile(page, 'long-file-'.repeat(8) + '.mp4')
  await expect.poll(() => roomPanel.boundingBox()).toEqual(bounds)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const title of ['第二部', '第三部', '第四部', '第五部', '第六部'])
    await addFile(page, title + '.mp4')
  const open = page.getByRole('button', { name: '待播 6' })
  await open.tap()
  const panel = page.getByRole('dialog', { name: '待播列表' })
  const list = panel.getByRole('list', { name: '待播影片' })
  const rows = list.getByRole('listitem')
  const close = panel.getByRole('button', { name: '关闭' })
  const confirm = panel.getByRole('button', { name: '放入房间' })
  for (const [width, height] of [
    [390, 844],
    [600, 960],
    [667, 375],
    [320, 568],
    [320, 270],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(confirm).toBeInViewport({ ratio: 0.99 })
    await expect(close).toBeInViewport({ ratio: 0.99 })
    await expect(list).toBeInViewport({ ratio: 0.99 })
    expect(
      await panel.evaluate(el => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(1)
    expect(
      await list.evaluate(el => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
  }
  await rows.last().getByRole('button', { name: /置顶/ }).tap()
  await expect(rows.first()).toBeFocused()
  await expect(rows.first()).toContainText('第六部.mp4')
  await expect(rows.first()).toBeInViewport({ ratio: 0.95 })
  expect(await list.evaluate(el => el.scrollTop)).toBe(0)
  expect(await rows.first().evaluate(el => el.getAnimations().length)).toBe(0)
  await close.tap()
  await expect(open).toBeFocused()
  await expect(page.getByRole('textbox', { name: '聊天消息' })).toBeInViewport({
    ratio: 0.99,
  })
  await expect(
    page.getByRole('button', { name: '打开本地视频' }),
  ).toBeInViewport({ ratio: 0.99 })
})

test('有下一集先连播，末集片尾才询问，稍后再说不消费本地待播', async ({
  page,
}) => {
  await serveVideo(page)
  await addFile(page, '番外.mp4')
  await page.getByRole('button', { name: '粘贴选片' }).click()
  await page.getByLabel('视频链接', { exact: true }).fill(seriesLink)
  await page.getByRole('button', { name: '从第 2 集连播' }).click()
  const video = page.locator('video')
  const end = async () => {
    await expect(video).toHaveJSProperty('paused', false)
    await video.evaluate((el: HTMLVideoElement) => {
      el.currentTime = el.duration - 0.5
    })
  }
  const prompt = page.getByRole('dialog', { name: '这部看完了，接着看？' })
  await expect(video).toHaveAttribute('src', /\.com\/202\//)
  await end()
  await expect(video).toHaveAttribute('src', /\.com\/203\//)
  await expect(prompt).toHaveCount(0)
  await end()
  await expect(prompt).toContainText('番外.mp4')
  await expect(prompt.getByRole('button', { name: '稍后再说' })).toBeFocused()
  await prompt.getByRole('button', { name: '稍后再说' }).click()
  await expect(video).toHaveAttribute('src', /\.com\/203\//)
  await page.getByRole('button', { name: '待播 1' }).click()
  await page.getByRole('button', { name: '移除 番外.mp4' }).click()
  await expect(
    page.getByRole('button', { name: '换片', exact: true }),
  ).toBeFocused()
})
