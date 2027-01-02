import { pixelTolerance } from '../fixtures/layout'
import { expect, test } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'

const videoPath = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)

test('文件管家返回 PNG 时不进入换片确认和待播，仍能重新选择视频', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showOpenFilePicker')
  })
  const host = new RoomHelper(page)
  await host.createRoom('房主用户')
  await host.injectVideoFile(videoPath)
  const video = page.locator('video')
  const src = await video.getAttribute('src')
  const pick = async () => {
    await page.getByRole('button', { name: '换片', exact: true }).click()
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '打开本地视频' }).click(),
    ])
    return chooser
  }
  const chooser = await pick()
  expect(await chooser.element().getAttribute('accept')).toBe('video/*')
  await chooser.setFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: await page.screenshot({
      clip: { x: 0, y: 0, width: 4, height: 4 },
    }),
  })
  await expect(page.getByText('请选择视频文件')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '加入待播' })).toHaveCount(0)
  await expect(video).toHaveAttribute('src', src!)
  await (await pick()).setFiles(videoPath)
  await expect(page.getByRole('dialog')).toContainText('small-video.mp4')
})

test('拖入本地视频先核对文件名，确认后打开，取消更换会保留原片', async ({
  page,
}) => {
  await new RoomHelper(page).createRoom('房主用户')
  const stage = page.locator('.video-stage')
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  const picker = page.getByRole('region', { name: '选片' })
  const draft = picker.getByLabel('视频链接')
  await draft.fill('还在编辑的地址')
  await picker.drop({ files: [videoPath, videoPath] })
  await expect(page.getByText('请一次拖入一份视频或字幕文件')).toBeVisible()
  await picker.drop({
    files: { name: '空片.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(0) },
  })
  await expect(page.getByText('请选择非空视频文件')).toBeVisible()
  await expect(draft).toHaveValue('还在编辑的地址')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await picker.drop({ files: videoPath })
  await expect(page.getByRole('dialog')).toContainText('small-video.mp4')
  await expect(page.locator('video')).toHaveCount(0)
  await page.getByRole('button', { name: '确认打开' }).click()
  await expect(picker).toHaveCount(0)
  const video = page.locator('video')
  await expect(video).toHaveAttribute('src', /^blob:/)
  await expect(page.locator('[data-frame-ready="true"]')).toBeVisible()
  const src = await video.getAttribute('src')
  await stage.drop({
    files: {
      name: '另一部.mp4',
      mimeType: 'video/mp4',
      buffer: await readFile(videoPath),
    },
  })
  const confirm = page.getByRole('dialog', { name: '更换影片？' })
  await expect(confirm).toContainText('另一部.mp4')
  await confirm.getByRole('button', { name: '返回' }).click()
  await expect(video).toHaveAttribute('src', src!)
})

test('房间名称、昵称修改和刷新在两端一致', async ({ page, browser }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /房间名和密码/ }).click()
  await page.getByLabel('你的昵称').fill('原房主')
  await page.getByLabel('房间名称').fill('夜场放映')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await expect(page.getByRole('heading', { name: '夜场放映' })).toBeVisible()

  const guest = await browser.newPage()
  try {
    await new RoomHelper(guest).joinRoom(page.url(), '成员', true)
    await expect(guest.getByRole('heading', { name: '夜场放映' })).toBeVisible()
    const edit = page.getByRole('button', { name: '修改昵称' })
    await edit.click()
    const field = page.getByRole('textbox', { name: '昵称', exact: true })
    await field.fill('放映员')
    await field.press('Enter')
    await expect(edit).toBeFocused()
    await expect(guest.getByText('放映员', { exact: true })).toBeVisible()

    await page.reload()
    await expect(
      page.getByText('放映员', { exact: true }).first(),
    ).toBeVisible()
    await expect(guest.getByText('放映员', { exact: true })).toBeVisible()
    const chat = page
      .getByPlaceholder('聊天，或粘贴链接推荐视频')
      .filter({ visible: true })
    await chat.fill('新昵称发送的消息')
    await chat.press('Enter')
    await expect(
      guest.getByText('新昵称发送的消息').filter({ visible: true }),
    ).toBeVisible()
    await expect(
      guest.getByText('放映员', { exact: true }).filter({ visible: true }),
    ).toHaveCount(2)
  } finally {
    await guest.close()
  }
})

test('短屏成员可加入，手机可改昵称且聊天草稿保留', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主')
  const mobile = await browser.newPage({
    viewport: { width: 320, height: 270 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  })
  const connection = Promise.withResolvers<void>()
  await mobile.route(/\/socket\.io\/\?.*transport=polling/, async route => {
    await connection.promise
    await route.continue()
  })
  try {
    await mobile.goto(url)
    await mobile.getByRole('textbox', { name: '你的昵称' }).fill('原成员')
    await expect(
      mobile.getByRole('button', { name: '正在连接…' }),
    ).toBeDisabled()
    connection.resolve()
    await mobile.getByRole('button', { name: '进入房间' }).click()
    await mobile.setViewportSize({ width: 390, height: 844 })
    const chat = mobile
      .getByPlaceholder('聊天，或粘贴链接推荐视频')
      .filter({ visible: true })
    await mobile.getByRole('button', { name: '聊天', exact: true }).tap()
    await chat.fill('尚未发送的草稿')
    await mobile.getByRole('button', { name: /^成员 · \d+$/ }).click()
    const edit = mobile.getByRole('button', { name: '修改昵称' })
    await expect(edit).toHaveCSS('opacity', '1')
    await edit.click()
    const field = mobile.getByRole('textbox', { name: '昵称', exact: true })
    await field.fill('手机成员')
    await mobile.getByRole('button', { name: '保存昵称' }).click()
    await expect(page.getByText('手机成员', { exact: true })).toBeVisible()
    const hostChat = page.getByRole('textbox', { name: '聊天消息' })
    await hostChat.fill('回到聊天再看')
    await hostChat.press('Enter')
    await mobile.getByRole('button', { name: /聊天 · 新消息/ }).tap()
    await expect(chat).toHaveValue('尚未发送的草稿')
  } finally {
    connection.resolve()
    await mobile.close()
  }
})

test('手机房主能通过字幕按钮选择文件并同步给成员', async ({ browser }) => {
  const host = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const guest = await browser.newPage()
  try {
    const helper = new RoomHelper(host)
    const { url } = await helper.createRoom('房主')
    const member = new RoomHelper(guest)
    await member.joinRoom(url, '成员', true)
    await helper.injectVideoFile(videoPath)
    await member.injectVideoFile(videoPath)
    const [chooser] = await Promise.all([
      host.waitForEvent('filechooser'),
      host.getByRole('button', { name: '上传字幕 (CC)' }).click(),
    ])
    await chooser.setFiles({
      name: 'test.SRT',
      mimeType: 'text/plain',
      buffer: await readFile(
        new URL('../test-assets/test.srt', import.meta.url),
      ),
    })
    await expect(guest.locator('video track')).toHaveAttribute(
      'label',
      'test.SRT',
    )
    await expect(guest.locator('video track')).toHaveAttribute('src', /^blob:/)
    const rail = host.getByRole('slider', { name: '播放进度' })
    const play = host.getByRole('button', { name: '播放', exact: true })
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [768, 1024],
      [844, 390],
      [568, 320],
      [390, 844],
    ] as const) {
      await host.setViewportSize({ width, height })
      await expect
        .poll(() =>
          play.evaluate((button, tolerance) => {
            const player = button.closest('.cinema-player')!
            const stage = button.closest('.stage-frame')!
            const bounds = stage.getBoundingClientRect()
            const box = button.getBoundingClientRect()
            return (
              stage.scrollTop === 0 &&
              Math.abs(player.getBoundingClientRect().bottom - bounds.bottom) <
                1 &&
              box.bottom <= bounds.bottom + tolerance &&
              button.contains(
                document.elementFromPoint(
                  box.x + box.width / 2,
                  box.y + box.height / 2,
                ),
              )
            )
          }, pixelTolerance),
        )
        .toBe(true)
      await expect(rail).toBeInViewport({ ratio: 1 })
      await expect(
        host.getByRole('button', { name: '全屏', exact: true }),
      ).toBeInViewport({ ratio: 1 })
    }
    await host.locator('video').evaluate((v: HTMLVideoElement) => v.play())
    await expect(host.locator('.player-controls')).toHaveCSS('opacity', '0')
    const point = await rail.evaluate(el => {
      const box = el.getBoundingClientRect()
      const x = box.x + box.width * 0.85
      const y = box.y + box.height / 2
      return { x, y, hit: document.elementFromPoint(x, y)?.className }
    })
    expect(point.hit).toBe('player-picture')
    const video = host.locator('video')
    const before = await video.evaluate((v: HTMLVideoElement) => v.currentTime)
    await host.touchscreen.tap(point.x, point.y)
    await expect(host.locator('.player-controls')).toHaveCSS('opacity', '1')
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(before + 0.45)
    expect(
      await video.evaluate((v: HTMLVideoElement) => v.currentTime),
    ).toBeLessThan(before + 3)
    await host.getByRole('button', { name: '暂停', exact: true }).tap()
    await expect(guest.locator('video')).toHaveJSProperty('paused', true)
  } finally {
    await Promise.all([host.close(), guest.close()])
  }
})

test('按空格激活邀请按钮，同时保留播放器快捷键', async ({ page }) => {
  const helper = new RoomHelper(page)
  await helper.createRoom('房主')
  await helper.injectVideoFile(videoPath)
  const player = page.getByRole('region', { name: '视频播放器' })
  const video = player.locator('video')
  await expect(video).toBeVisible()
  await page.getByRole('button', { name: '邀请朋友' }).press('Space')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(
    page.getByText(/已复制，请私发|手动复制房间链接/),
  ).toBeVisible()
  await expect(video).toHaveJSProperty('paused', true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '邀请朋友' })).toBeFocused()
  await player.press('Space')
  await expect(video).toHaveJSProperty('paused', false)

  const clear = page.getByRole('button', { name: '清空聊天记录' })
  await clear.click()
  const dialog = page.getByRole('dialog', {
    name: '清空聊天记录？',
  })
  await expect(dialog).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(clear).toBeFocused()
})

test('单实例聊天在切换布局和刷新后保持消息归属', async ({ page }) => {
  await new RoomHelper(page).createRoom('放映员')
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await expect(chat).toHaveCount(1)
  await chat.fill('我自己的消息')
  await chat.press('Enter')
  const message = page
    .locator('[data-own="true"]')
    .filter({ hasText: '我自己的消息' })
  await expect(message).toHaveCount(1)
  await chat.fill('尚未发送')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: /^成员 · \d+$/ }).click()
  await page.getByRole('button', { name: '聊天', exact: true }).click()
  await expect(chat).toHaveValue('尚未发送')
  await page.reload()
  await page.getByRole('button', { name: '聊天', exact: true }).click()
  await expect(message).toBeVisible()
})
