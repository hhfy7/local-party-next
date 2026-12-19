import { test, expect, devices } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ ...devices['Pixel 5'] })

test('手机清聊确认标题可见，取消保留消息，确定后保留草稿', async ({ page }) => {
  await new RoomHelper(page).createRoom('房主')
  const draft = page.getByRole('textbox', { name: '聊天消息' })
  await draft.fill('已经发送')
  await page.getByRole('button', { name: '发送消息' }).tap()
  const message = page.getByRole('log').getByText('已经发送')
  await expect(message).toBeVisible()
  await draft.fill('尚未发送')

  const clear = page.getByRole('button', { name: '清空聊天记录' })
  await clear.tap()
  const dialog = page.getByRole('dialog', { name: '清空聊天记录？' })
  // 手机隐藏面板的「聊天」标题时，不能连带隐藏对话框里的标题。
  await expect(
    dialog.getByRole('heading', { name: '清空聊天记录？' }),
  ).toBeInViewport()
  await expect
    .poll(async () =>
      dialog.evaluate(el =>
        Math.round(el.getBoundingClientRect().bottom - window.innerHeight),
      ),
    )
    .toBe(0)
  await expect(dialog).toHaveAccessibleDescription(/所有成员.*无法恢复/)
  await dialog.getByRole('button', { name: '取消' }).tap()
  await expect(dialog).toBeHidden()
  await expect(message).toBeVisible()
  await expect(draft).toHaveValue('尚未发送')

  await clear.tap()
  await dialog.getByRole('button', { name: '确定' }).tap()
  await expect(dialog).toBeHidden()
  await expect(message).toHaveCount(0)
  await expect(draft).toHaveValue('尚未发送')
})

test('手机在聊天与成员之间切换，草稿保留且可修改昵称', async ({
  page,
}, testInfo) => {
  await new RoomHelper(page).createRoom('移动端用户')
  const chat = page.getByRole('button', { name: '聊天', exact: true })
  await expect(
    page.getByRole('button', { name: '复制房间邀请链接' }),
  ).toBeInViewport()
  await expect(page.getByRole('textbox', { name: '聊天消息' })).toBeVisible()
  await testInfo.attach('候场首屏', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  await chat.tap()
  const draft = page.getByRole('textbox', { name: '聊天消息' })
  await draft.fill('稍后再发')
  await page.getByRole('button', { name: /^成员 · \d+$/ }).tap()
  await expect(draft).toBeHidden()
  await chat.tap()
  await expect(draft).toHaveValue('稍后再发')
  const tabTop = (await chat.boundingBox())!.y
  await expect(
    page.getByPlaceholder('聊天或粘贴链接').filter({ visible: true }),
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

  await page.getByRole('button', { name: /^成员 · \d+$/ }).click()
  await expect(
    page.getByText('移动端用户', { exact: true }).filter({ visible: true }),
  ).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('mobile-members.png') })
  await testInfo.attach('mobile-members', {
    path: testInfo.outputPath('mobile-members.png'),
    contentType: 'image/png',
  })

  const heading = page.getByRole('heading', { name: '移动端用户的房间' })
  await expect(heading).toBeInViewport()
  expect(Math.abs((await chat.boundingBox())!.y - tabTop)).toBeLessThanOrEqual(
    1,
  )
  await expect(
    page.getByRole('button', { name: '复制房间邀请链接' }),
  ).toBeInViewport()
  await expect(page.getByRole('button', { name: '修改昵称' })).toBeInViewport()
})

test('手机点昵称原位改名，点移交直接在对方行确认', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('小林')
  const guest = await RoomHelper.open(browser)
  try {
    await guest.joinRoom(url, '小安', true)
    await page.getByRole('button', { name: /^成员 · 2/ }).tap()
    const me = page.getByRole('article', { name: '小林' })
    await me.getByText('小林', { exact: true }).tap()
    await expect(me.getByRole('textbox', { name: '昵称' })).toBeFocused()
    await me.getByRole('button', { name: '取消' }).tap()
    const row = page.getByRole('article', { name: '小安' })
    const open = row.getByRole('button', { name: '移交房主给小安' })
    await open.tap()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(row.getByRole('button', { name: '确认移交' })).toBeInViewport({
      ratio: 1,
    })
    await row.getByRole('button', { name: '取消' }).tap()
    await expect(open).toBeFocused()
    await expect(me).toContainText('房主')
  } finally {
    await guest.page.close()
  }
})

test('P2-04 短屏减少动效，品牌、人数和换片可读，键盘关闭后焦点返回', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 550 })
  const room = new RoomHelper(page)
  await room.createRoom('放映员')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    '放映员的房间',
  )
  await expect(page.getByRole('img', { name: /Local Party/ })).toBeVisible()
  const users = page.getByRole('button', { name: '成员 · 1' })
  await expect(users).toBeInViewport()
  await users.press('Enter')
  const edit = page.getByRole('button', { name: '修改昵称' })
  await edit.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(
    page
      .getByRole('article', { name: '放映员' })
      .getByRole('textbox', { name: '昵称' }),
  ).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(edit).toBeFocused()
  await page
    .locator('#hidden-file-input')
    .setInputFiles('e2e/test-assets/small-video.mp4')
  await page.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
  const change = page.getByRole('button', { name: /^换片/ })
  await expect(change).toBeInViewport()
  await expect(change).toHaveCSS('transition-duration', '0s')
  await change.press('Enter')
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
  await expect(page.getByRole('heading', { name: '选择新影片' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(change).toBeFocused()
})

test('首片发布晚到时保留已打开的换片面板和输入', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 550 })
  let publish: (() => void) | undefined
  await page.routeWebSocket(/socket\.io/, client => {
    const server = client.connectToServer()
    client.onMessage(data => {
      if (!publish && String(data).includes('"publish_file"'))
        publish = () => server.send(data)
      else server.send(data)
    })
  })
  await new RoomHelper(page).createRoom('放映员')
  await page
    .locator('#hidden-file-input')
    .setInputFiles('e2e/test-assets/small-video.mp4')
  await page.getByRole('button', { name: '确认打开' }).click()
  await expect.poll(() => !!publish).toBe(true)
  const change = page.getByRole('button', { name: '换片' })
  await change.press('Enter')
  await page.getByRole('button', { name: '粘贴选片' }).click()
  const field = page.getByRole('textbox', { name: '视频链接' })
  await field.fill('https://www.bilibili.com/video/')
  publish!()
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
  await expect(field).toHaveValue('https://www.bilibili.com/video/')
  await page.keyboard.press('Escape')
  await expect(change).toBeFocused()
})

test('成员待授权时手机房主可从聊天查看详情，授权后提示撤下，草稿不丢', async ({
  browser,
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const host = new RoomHelper(page)
  const guest = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('小苏')
    await guest.joinRoom(url, '小林', true)
    for (const peer of [host, guest])
      await peer.injectVideoFile('e2e/test-assets/small-video.mp4')
    const count = page.getByText('2 / 2 可播放', { exact: true })
    await expect(count).toBeVisible()
    const video = guest.page.locator('video')
    await video.evaluate((el: HTMLVideoElement) => {
      el.play = () =>
        Promise.reject(new DOMException('Policy', 'NotAllowedError'))
    })
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('开始吧')
    await draft.press('Enter')
    await expect(page.getByRole('log').getByText('开始吧')).toBeVisible()
    await draft.fill('草稿还在')
    await page.locator('video').evaluate((el: HTMLVideoElement) => el.play())
    const summary = page.getByRole('button', { name: /小林待点击/ })
    await expect(summary).toBeInViewport({ ratio: 1 })
    await expect(draft).toBeFocused()
    for (const name of ['放大聊天区', '清空聊天记录', '成员 · 2', '聊天']) {
      await page.getByRole('button', { name, exact: true }).tap({ trial: true })
    }
    await summary.press('Enter')
    const member = page.getByRole('article', { name: '小林' })
    await expect(member).toBeFocused()
    await expect(member).toContainText('等待手动播放')
    await expect(count).toBeVisible()
    const chat = page.getByRole('button', { name: '聊天', exact: true })
    await chat.tap()
    await expect(draft).toHaveValue('草稿还在')
    await summary.focus()
    await video.evaluate((el: HTMLVideoElement) =>
      Reflect.deleteProperty(el, 'play'),
    )
    await guest.page.getByRole('button', { name: '点击播放并追赶' }).click()
    await expect(summary).toBeHidden()
    await expect(count).toBeVisible()
    await expect(chat).toBeFocused()
    await expect(draft).toHaveValue('草稿还在')
  } finally {
    await guest.page.close()
  }
})
