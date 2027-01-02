import { test, expect } from '@playwright/test'
import { loginAdmin } from '../fixtures/auth-helper'
import {
  bytes,
  file,
  identify,
  link,
  offline,
  peerPage,
  serveVideo,
  trackIdentifications,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

test('直接粘贴自动识别，聊天和选片互不干扰，预览可再次粘贴或取消', async ({
  page,
  context,
  browser,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { roomId } = await new RoomHelper(page).createRoom('房主用户')
  const paste = async (value: string) => {
    await page.evaluate(text => navigator.clipboard.writeText(text), value)
    await page.keyboard.press('ControlOrMeta+v')
  }
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await chat.focus()
  await paste(link)
  await expect(chat).toHaveValue(link)
  const picker = page.getByRole('region', { name: '选片' })
  await expect(picker).toHaveCount(0)
  await page
    .getByRole('heading', { name: /^(现在|上午|中午|下午|今晚)看什么？$/ })
    .click()
  await paste(link + '/?p=2')
  await expect(picker.getByText('哔哩哔哩 · 00:32')).toBeVisible()
  const cover = picker.locator('img')
  await expect(cover).toHaveAttribute(
    'src',
    'https://i0.hdslb.com/bfs/archive/fixture.jpg',
  )
  await expect(cover).toHaveAttribute('referrerpolicy', 'no-referrer')
  await paste(link)
  await expect(picker.getByText('哔哩哔哩 · 00:21')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(page.locator('video')).toHaveCount(0)
  await expect(chat).toHaveValue(link)
  const admin = await peerPage(browser)
  try {
    await loginAdmin(admin)
    await admin.getByRole('complementary').getByText(new RegExp(roomId)).click()
    const detail = admin.getByRole('article')
    await expect(detail).toContainText('识别成功，尚未放入房间')
    await expect(detail.getByRole('progressbar')).toHaveCount(0)
    const live = await (await admin.request.get('/api/admin/live')).text()
    expect(live).not.toMatch(
      /coverUrl|hdslb|fixture.jpg|放映室测试短片|BV1PnnK61E6r/,
    )
  } finally {
    await admin.close()
  }
})

test('只接受完整视频链接，分享参数在发往房间前移除', async ({ page }) => {
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  const field = page.getByLabel('视频链接')
  await field.fill('BV1PnnK61E6r')
  await expect(page.getByRole('alert')).toContainText('完整的视频链接')
  expect(requests).toHaveLength(0)
  await identify(
    page,
    link + '/?spm_id_from=333.1007.0.0&vd_source=example&p=2#t=4',
  )
  await expect(
    page.getByRole('button', { name: /P2 · 第二集/ }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain(JSON.stringify(link + '/?p=2'))
})

test('待播按视频 ID 和分 P 去重，聊天与粘贴复用预览，确认时才重新识别', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await serveVideo(page)
  await new RoomHelper(page).createRoom('房主用户')
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  const picker = page.getByRole('region', { name: '选片' })
  const add = picker.getByRole('button', { name: '加入待播' })
  const queued = picker.getByRole('button', { name: '已在待播' })
  await identify(page, link)
  await add.click()
  await expect(button('待播 1')).toBeVisible()
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await chat.fill(link.replace('www.', 'm.') + '/?p=1&vd_source=test#t=12')
  await chat.press('Enter')
  await page
    .getByRole('article', { name: '影片推荐' })
    .getByRole('button', { name: '选集' })
    .click()
  await expect(queued).toBeDisabled()
  expect(requests).toHaveLength(1)
  await button('P2 · 第二集').click()
  await add.click()
  await expect(button('待播 2')).toBeVisible()
  await identify(page, link.replace('https://www.', 'http://') + '/?t=8&p=2')
  await expect(queued).toBeDisabled()
  await expect(button('P2 · 第二集')).toHaveAttribute('aria-pressed', 'true')
  expect(requests).toHaveLength(1)
  await picker.getByRole('button', { name: '选这部' }).click()
  await expect(page.locator('video')).toHaveAttribute(
    'src',
    /bilivideo\.com\/102\//,
  )
  expect(requests).toHaveLength(2)
  await expect(button('待播 1')).toBeVisible()
  await button('待播 1').click()
  await expect(
    page.getByRole('listitem').filter({ hasText: '第一集' }),
  ).toHaveCount(1)
})

test('YouTube 待播复用各形式链接，移除后再次识别，不合并不同 ID', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  const open = async (url: string) => {
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
    await page.getByLabel('视频链接', { exact: true }).fill(url)
  }
  const id = 'M7lc1UVf-VE'
  const add = page.getByRole('button', { name: '加入待播' })
  await open('https://youtu.be/' + id + '?si=hello')
  await add.click()
  for (const url of [
    'https://m.youtube.com/watch?t=15&v=' + id + '&list=abc',
    'https://youtube.com/shorts/' + id,
    'https://www.youtube.com/embed/' + id + '?start=3',
  ]) {
    await open(url)
    await expect(page.getByRole('button', { name: '已在待播' })).toBeDisabled()
    await page.getByRole('button', { name: '取消选片' }).click()
  }
  expect(requests).toHaveLength(1)
  await open('https://youtu.be/M7lc1UVf-Ve')
  await add.click()
  await page.getByRole('button', { name: '待播 2' }).click()
  await page
    .getByRole('button', { name: '移除 同步测试 ' + id, exact: true })
    .click()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await open('https://www.youtube.com/watch?v=' + id)
  await add.click()
  await expect(page.getByRole('button', { name: '待播 2' })).toBeVisible()
  expect(requests).toHaveLength(3)
})

test('房主从聊天预览并混排待播，保留原片和分享，确认时重新识别指定分集', async ({
  page,
  browser,
}) => {
  const requests = trackIdentifications(page)
  const host = new RoomHelper(page)
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showOpenFilePicker')
  })
  const { url } = await host.createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await host.injectVideoFile(file)
    await expect(page.getByText('1/2 可播放', { exact: true })).toBeVisible()
    await page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    const video = page
      .getByRole('region', { name: '视频播放器' })
      .locator('video')
    await expect(video.locator('track')).toHaveCount(1)
    await video.evaluate((el: HTMLVideoElement) => {
      el.currentTime = 3
    })
    await host.shareVideo()
    const accept = guest.getByRole('button', { name: '接受', exact: true })
    await expect(accept).toBeVisible()
    const queue = page.getByRole('button', { name: /^待播 / })
    await expect(queue).toHaveCount(0)
    await page.getByRole('button', { name: '换片', exact: true }).click()
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '打开本地视频' }).click(),
    ])
    await chooser.setFiles({
      name: 'next.mp4',
      mimeType: 'video/mp4',
      buffer: bytes,
    })
    const add = page.getByRole('button', { name: '加入待播' })
    await add.click()
    await expect(queue).toHaveText('待播 1')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const input = guest.getByRole('textbox', { name: '聊天消息' })
    for (const message of [
      '推荐 ' + link,
      'https://www.bilibili.com/video/BV12',
      link + '/?spm_id_from=example',
    ]) {
      await input.fill(message)
      await input.press('Enter')
      await expect(input).toHaveValue('')
    }
    const cardsForGuest = guest.getByRole('article', { name: '影片推荐' })
    const cards = page.getByRole('article', { name: '影片推荐' })
    await expect(cards).toHaveCount(2)
    await expect(cards.first()).toContainText('推荐')
    const preview = cards.last().getByRole('button', { name: '选集' })
    await expect(
      cardsForGuest.getByRole('button', { name: '选集' }),
    ).toHaveCount(0)
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('我想看第二集')
    expect(requests).toHaveLength(0)
    await preview.click()
    await page.getByRole('button', { name: /P2 · 第二集/ }).click()
    await page
      .getByRole('region', { name: '选片' })
      .getByRole('button', { name: '加入待播' })
      .click()
    await expect(draft).toHaveValue('我想看第二集')
    await expect(queue).toHaveText('待播 2')
    await expect(guest.getByRole('button', { name: /^待播 / })).toHaveCount(0)
    await expect(guest.getByText('next.mp4')).toHaveCount(0)
    await expect(accept).toBeVisible()
    await expect(video).toHaveJSProperty('currentTime', 3)
    await expect(video.locator('track')).toHaveCount(1)
    await queue.click()
    const dialog = page.getByRole('dialog', { name: '待播列表' })
    await dialog.getByRole('button', { name: '置顶 放映室测试短片' }).click()
    await expect(dialog.getByRole('listitem').first()).toContainText('第二集')
    await dialog.getByRole('button', { name: '确认换片' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(guest.locator('video')).toHaveAttribute(
      'src',
      /bilivideo\.com\/102\//,
    )
    await expect(video).toHaveJSProperty('paused', true)
    await expect(video.locator('track')).toHaveCount(0)
    expect(requests).toHaveLength(2)
    expect(requests[1]).toContain(JSON.stringify(link + '/?p=2'))
    await expect(queue).toHaveText('待播 1')
    await queue.click()
    await dialog.getByRole('button', { name: '移除 next.mp4' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(queue).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('手机待播在片尾提示一次，稍后再说保留原片，确认后才打开本地文件', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await new RoomHelper(page).createRoom('房主用户')
  await serveVideo(page)
  await identify(page)
  await page.getByRole('button', { name: '选这部' }).click()
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
  await page.locator('#hidden-file-input').setInputFiles(file)
  await page.getByRole('button', { name: '加入待播' }).click()
  const queue = page.getByRole('button', { name: '待播 1' })
  await expect(queue).toBeInViewport()
  const video = page.locator('video')
  await video.evaluate(async (el: HTMLVideoElement) => {
    el.currentTime = el.duration - 0.45
    await el.play()
  })
  const prompt = page.getByRole('dialog', { name: /这部看完了/ })
  await expect(prompt).toContainText('small-video.mp4')
  await prompt.getByRole('button', { name: '稍后再说' }).click()
  await expect(video).toHaveAttribute('src', /bilivideo\.com/)
  await queue.click()
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(video).toHaveAttribute('src', /^blob:/)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(queue).toHaveCount(0)
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
})

test('待播切换失败仍保留原片和待播项', async ({ page }) => {
  const host = new RoomHelper(page)
  await host.createRoom('房主用户')
  await host.injectVideoFile(file)
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '换片', exact: true }).click()
  await identify(page)
  await page.getByRole('button', { name: /P3 · 分离音轨/ }).click()
  await page.getByRole('button', { name: '加入待播' }).click()
  await page.getByRole('button', { name: '待播 1' }).click()
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(page.getByRole('alert')).toContainText('单段 MP4')
  await expect(page.locator('video')).toHaveAttribute('src', /^blob:/)
  await expect(
    page.getByRole('button', { name: '移除 放映室测试短片' }),
  ).toBeEnabled()
})

test('手机候场与换片共用选片流程，真实换片清空字幕并回零', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  const host = new RoomHelper(page)
  await host.createRoom('房主用户')
  await serveVideo(page)
  await expect(
    page.getByRole('button', { name: '粘贴视频链接' }),
  ).toBeInViewport()
  await host.injectVideoFile(file)
  await expect(page.getByText('1/1 可播放', { exact: true })).toBeAttached()
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  await expect(page.locator('video track')).toHaveCount(1)
  await page.getByRole('button', { name: '换片' }).click()
  await identify(page, link + '/')
  await expect(page.getByRole('button', { name: '加入待播' })).toBeInViewport({
    ratio: 0.95,
  })
  await page.setViewportSize({ width: 320, height: 320 })
  await page.getByRole('button', { name: '确认换片' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('video')).toHaveAttribute(
    'src',
    /bilivideo\.com\/101\//,
  )
  await expect(page.locator('[data-frame-ready="true"]')).toBeVisible()
  await expect(page.locator('video')).toHaveJSProperty('currentTime', 0)
  await expect(page.locator('video track')).toHaveCount(0)
})
