import { nearBox } from '../fixtures/layout'
import { expect, test, type Route } from '@playwright/test'
import {
  link,
  offline,
  seriesLink,
  serveVideo,
  trackIdentifications,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

test('候场和换片点击读取直接进入私有预览，取消后仍停在原片', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await serveVideo(page)
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('放映员')
  await page.evaluate(() => {
    document.addEventListener('focusin', event => {
      if (
        event.target instanceof HTMLInputElement &&
        event.target.closest('[data-source-picker]')
      )
        document.body.dataset.focusedPickerField = 'true'
    })
  })
  const picker = page.getByRole('region', { name: '选片' })
  const read = async (text: string) => {
    await page.evaluate(value => navigator.clipboard.writeText(value), text)
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
    await expect(
      picker.getByRole('heading', { name: '放映室测试短片' }),
    ).toBeVisible()
    await expect(picker.getByText('仅房主可见')).toBeVisible()
    await expect(page.locator('body')).not.toHaveAttribute(
      'data-focused-picker-field',
      'true',
    )
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await read('【分享】' + link + '/?share_source=discard')
  expect(requests).toHaveLength(1)
  expect(requests[0]).not.toContain('discard')
  await expect(page.locator('video')).toHaveCount(0)
  await picker.getByRole('button', { name: '选这部' }).click()
  const player = page.locator('video')
  await expect(player).toHaveAttribute('src', /bilivideo\.com\/101\//)
  const change = page.getByRole('button', { name: '换片', exact: true })
  await change.press('Enter')
  await expect(
    picker.getByRole('heading', { name: '选择新影片' }),
  ).toBeVisible()
  await read(link + '/?p=2')
  await expect(picker.getByRole('button', { name: '确认换片' })).toBeVisible()
  const controls = await page.locator('.player-controls').boundingBox()
  expect((await picker.boundingBox())!.y).toBeGreaterThanOrEqual(
    controls!.y + controls!.height - 1,
  )
  await page.keyboard.press('Escape')
  await expect(change).toBeFocused()
  await expect(player).toHaveAttribute('src', /bilivideo\.com\/101\//)
  await expect(player).toHaveJSProperty('paused', true)
  await expect(page.getByRole('log')).not.toContainText('https://')
})

test('权限迟到时保留聊天焦点和草稿，原位输入可继续选片', async ({ page }) => {
  await new RoomHelper(page).createRoom('放映员')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: () =>
          new Promise((_, reject) =>
            window.addEventListener(
              'deny-read',
              () => reject(new Error('denied')),
              { once: true },
            ),
          ),
      },
    })
  })
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await expect(page.getByText('手动输入', { exact: true })).toBeVisible()
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await chat.fill('等一下')
  await page.evaluate(() => window.dispatchEvent(new Event('deny-read')))
  const field = page.getByLabel('视频链接', { exact: true })
  await expect(field).toBeVisible()
  await expect(field).toHaveValue('')
  await expect(chat).toBeFocused()
  await field.fill(link)
  await expect(page.getByRole('button', { name: '选这部' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(chat).toHaveValue('等一下')
})

test.describe('窄屏预选', () => {
  test.use({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  })
  test('有片时旋屏和收起键盘仍能核对换片，聊天草稿与输入框保留', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
    })
    const room = new RoomHelper(page)
    await room.createRoom('放映员')
    await room.injectVideoFile('e2e/test-assets/small-video.mp4')
    const chat = page.getByLabel('聊天消息')
    await chat.fill('等你到就开播')
    const change = page.getByRole('button', { name: '换片', exact: true })
    await change.tap()
    await page.getByRole('button', { name: '粘贴视频链接' }).tap()
    await page.getByLabel('视频链接', { exact: true }).fill(seriesLink)
    const picker = page.getByRole('region', { name: '选片' })
    const confirm = picker.getByRole('button', { name: '确认换片' })
    await expect(confirm).toBeVisible()
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [667, 375],
      [600, 610],
      [375, 667],
      [320, 450],
      [320, 568],
    ] as const) {
      await page.setViewportSize({ width, height })
      await expect(chat).toBeInViewport({ ratio: 1 })
      await expect(confirm).toBeInViewport({ ratio: 1 })
      await expect(change).toBeInViewport({ ratio: 1 })
      const controls = await page.locator('.player-controls').boundingBox()
      if (controls)
        expect((await picker.boundingBox())!.y).toBeGreaterThanOrEqual(
          controls.y + controls.height - 1,
        )
    }
    await confirm.tap({ trial: true })
    await page.keyboard.press('Escape')
    await expect(change).toBeFocused()
    await expect(chat).toHaveValue('等你到就开播')
    await expect(page.locator('video')).toHaveJSProperty('paused', true)
  })

  test('极短屏选片仍可打字和核对确认按钮，取消保留聊天草稿', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
    })
    await new RoomHelper(page).createRoom('小林')
    const chat = page.getByLabel('聊天消息')
    await chat.fill('等你到就开播')
    await page.getByRole('button', { name: '粘贴视频链接' }).tap()
    const field = page.getByLabel('视频链接', { exact: true })
    await expect(field).toBeFocused()
    await page.setViewportSize({ width: 320, height: 270 })
    await expect(field).toBeInViewport({ ratio: 1 })
    await expect(chat).toBeInViewport({ ratio: 1 })
    await field.fill(link)
    const add = page.getByRole('button', { name: '选这部' })
    await expect(add).toBeInViewport({ ratio: 1 })
    await add.tap({ trial: true })
    await page.getByRole('button', { name: '取消选片' }).tap()
    await expect(chat).toHaveValue('等你到就开播')
    await page.locator('#hidden-file-input').setInputFiles({
      name: '灯塔下的夜晚 · 第 3 集 高清修复版.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('local'),
    })
    const confirm = page.getByRole('dialog', { name: '确认选片' })
    for (const name of ['返回', '加入待播', '确认打开'])
      await expect(confirm.getByRole('button', { name })).toBeInViewport({
        ratio: 1,
      })
    await confirm.getByRole('button', { name: '返回' }).tap()
    await expect(chat).toHaveValue('等你到就开播')
  })

  test('影片标题可展开，封面失败不挪动建房按钮，移除回到粘贴入口', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    let image: Route | undefined
    await page.route('https://i0.hdslb.com/**', route => {
      image = route
    })
    await page.goto('/')
    await page.getByLabel('你的昵称').fill('小林')
    await page.evaluate(() =>
      navigator.clipboard.writeText('https://b23.tv/sample2'),
    )
    const paste = page.getByRole('button', { name: '粘贴视频链接' })
    await paste.tap()
    const card = page.getByRole('group', { name: '影片预览' })
    const create = page.getByRole('button', { name: '创建并放入影片' })
    await expect(card).toContainText('裸点四狼')
    await expect.poll(() => !!image).toBe(true)
    const before = await create.boundingBox()
    await image!.abort()
    await expect(card.locator('img')).toHaveCount(0)
    expect(await create.boundingBox()).toEqual(nearBox(before))
    const title = card.getByRole('heading', { level: 2 })
    const collapsed = await title.boundingBox()
    await card.getByRole('button', { name: '展开影片详情' }).tap()
    expect((await title.boundingBox())!.height).toBeGreaterThan(
      collapsed!.height,
    )
    await card.getByRole('button', { name: '收起影片详情' }).tap()
    await card.getByRole('button', { name: '移除' }).tap()
    await expect(paste).toBeFocused()
    await expect(page.getByLabel('你的昵称')).toHaveValue('小林')
  })
})
