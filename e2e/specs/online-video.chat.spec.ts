import { nearBox } from '../fixtures/layout'
import { test, expect } from '@playwright/test'
import {
  cards,
  link,
  offline,
  peerPage,
  recommend,
  seriesLink,
  serveVideo,
  shares,
  trackIdentifications,
  youtube,
  ytLink,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

test('聊天粘贴长链接先保留尾部的分 P 和 YouTube ID，超长普通消息留在草稿', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  const send = page.getByRole('button', { name: '发送消息' })
  const paste = async (value: string) => {
    await chat.focus()
    await chat.selectText()
    await page.evaluate(text => navigator.clipboard.writeText(text), value)
    await page.keyboard.press('ControlOrMeta+v')
  }
  const param = 'from=' + 'a'.repeat(200)
  const bili = link + '/?' + param + '&p=2'
  await paste(bili)
  await expect(chat).toHaveValue(bili)
  await expect(page.getByText('将发送精简链接 ' + link + '/?p=2')).toBeVisible()
  await chat.press('Enter')
  await expect(chat).toHaveValue('')
  await expect(page.getByRole('log')).toContainText('P2 · 第二集 · 00:32')
  expect(requests).toHaveLength(0)
  await page.getByRole('button', { name: '选集', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'P2 · 第二集' }),
  ).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '取消选片' }).click()
  const youtube = 'https://www.youtube.com/watch?'
  await paste(youtube + param + '&v=M7lc1UVf-VE')
  await page.getByRole('button', { name: '发送推荐' }).click()
  await expect(page.getByRole('log')).toContainText('同步测试 M7lc1UVf-VE')
  await expect(chat).toHaveValue('')
  for (const value of [
    '字'.repeat(201),
    '推荐 ' + bili,
    bili + link,
    (bili + '#').padEnd(2049, 'x'),
  ]) {
    await paste(value)
    await expect(send).toBeDisabled()
    await chat.press('Enter')
    await expect(chat).toHaveValue(value)
    await expect(page.getByRole('alert')).toContainText('200')
  }
  await paste('字'.repeat(200))
  await send.click()
  await expect(page.getByRole('log')).toContainText('字'.repeat(200))
  expect(requests).toHaveLength(1)
})

test('三条分享在两端原位展示，同一影片长短链只排一次，私下选片不发消息', async ({
  page,
  browser,
}) => {
  const requests = trackIdentifications(page)
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    await new RoomHelper(guest).joinRoom(url, '小林', true)
    let count = 0
    for (const { text, title, duration } of shares) {
      for (const sender of [guest, page]) {
        await recommend(sender, text)
        count++
        for (const reader of [guest, page]) {
          await expect(cards(reader)).toHaveCount(count)
          await expect(cards(reader).last()).toContainText(title)
          await expect(cards(reader).last()).toContainText(duration)
          const guidance = cards(reader)
            .last()
            .getByText('已推荐给大家 · 由房主选片')
          if (reader === guest && sender === guest)
            await expect(guidance).toBeVisible()
          else await expect(guidance).toHaveCount(0)
        }
      }
    }
    await expect(
      cards(guest).getByRole('button', { name: /选这部|待播|选集/ }),
    ).toHaveCount(0)
    await expect(page.locator('video,iframe')).toHaveCount(0)
    for (const reader of [page, guest]) {
      await expect(cards(reader).last().locator('img')).toHaveAttribute(
        'src',
        'https://i.ytimg.com/vi/m1TNr-eqEyY/mqdefault.jpg',
      )
    }
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('还在考虑')
    for (const { text, title } of shares) {
      const pair = cards(page).filter({ hasText: title })
      await pair.last().getByRole('button', { name: '加入待播' }).click()
      await expect(pair.getByRole('button', { name: '已在待播' })).toHaveCount(
        2,
      )
      if (title === shares[0].title) expect(requests).toHaveLength(0)
      await page.getByRole('button', { name: '粘贴视频链接' }).click()
      const picker = page.getByRole('region', { name: '选片' })
      await picker.getByLabel('视频链接').fill(text)
      await expect(picker).toContainText(title)
      await expect(
        picker.getByRole('button', { name: '已在待播' }),
      ).toBeDisabled()
      await page.keyboard.press('Escape')
    }
    await expect(page.getByRole('button', { name: '待播 3' })).toBeVisible()
    await expect(draft).toHaveValue('还在考虑')
    await expect(cards(guest)).toHaveCount(count)
    await expect(guest.getByText('仅房主可见')).toHaveCount(0)
    await expect(guest.locator('video,iframe')).toHaveCount(0)
    await recommend(guest, 'https://www.bilibili.com/video/BV1wLyTzHEHN/')
    await expect(
      cards(page).last().getByRole('button', { name: '已在待播' }),
    ).toBeDisabled()
    await guest.reload()
    await expect(cards(guest)).toHaveCount(count + 1)
    await expect(cards(guest).last()).toContainText(shares[0].title)
  } finally {
    await guest.close()
  }
})

test('聊天选集直接展开目录，切换尺寸和确认换片都不挤播放器', async ({
  page,
}) => {
  await serveVideo(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await new RoomHelper(page).createRoom('房主用户')
  await recommend(page, '【山间的来信】 ' + seriesLink)
  const card = cards(page)
  const button = (name: string) =>
    card.getByRole('button', { name, exact: true })
  await expect(card.getByText('山间的来信', { exact: true })).toBeVisible()
  await expect(card).not.toContainText('【山间的来信】')
  const stage = page.locator('.stage-frame')
  const lobby = await stage.boundingBox()
  await button('选集').click()
  await expect(card.getByRole('option', { selected: true })).toContainText(
    '山间的来信',
  )
  await expect(card.getByRole('listbox')).toBeInViewport({ ratio: 1 })
  expect(await stage.boundingBox()).toEqual(nearBox(lobby))
  await card.getByRole('option', { name: /序章/ }).click()
  await button('选这部').click()
  const video = page.locator('video')
  await expect(video).toHaveAttribute('src', /\.com\/201\//)
  const draft = page.getByLabel('聊天消息')
  await draft.fill('这集看过了')
  const size = await video.boundingBox()
  await button('选集').click()
  await expect(card.getByRole('listbox')).toBeVisible()
  expect(await video.boundingBox()).toEqual(nearBox(size))
  await button('筛选').click()
  await card.getByRole('searchbox').fill('山间')
  for (const [width, height] of [
    [768, 1024],
    [390, 844],
    [320, 568],
    [844, 390],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(card.getByRole('dialog')).toBeVisible()
    await expect(card.getByRole('searchbox')).toHaveValue('山间')
    await expect(card.getByRole('option')).toBeInViewport({ ratio: 1 })
    await expect(stage.getByRole('region', { name: '选片' })).toHaveCount(0)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await card.getByRole('option').click()
  await expect(button('换片')).toBeInViewport({ ratio: 1 })
  await expect(draft).toHaveValue('这集看过了')
  await button('换片').click()
  await expect(button('取消')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button('换片')).toBeFocused()
  await expect(video).toHaveAttribute('src', /\.com\/201\//)
  await button('从第 2 集连播').click()
  await button('确认连播').click()
  await expect(video).toHaveAttribute('src', /\.com\/202\//)
  await expect(video).toHaveJSProperty('paused', false)
  await expect(card).toContainText('已在房间')
  await expect(draft).toHaveValue('这集看过了')
})

test('YouTube 聊天分享只取单片，待播与双端跟随不受另一张卡选集影响', async ({
  page,
  browser,
}) => {
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    const main = await youtube(page)
    const other = await youtube(guest)
    await new RoomHelper(guest).joinRoom(url, '成员')
    await recommend(guest, '一起看 ' + ytLink + '&list=example')
    const card = cards(page).first()
    await expect(card).toContainText('一起看')
    await expect(card).toContainText('同步测试 M7lc1UVf-VE')
    await expect(card.getByRole('button', { name: /选集|连播/ })).toHaveCount(0)
    await card.getByRole('button', { name: '加入待播' }).click()
    await expect(page.getByRole('button', { name: '待播 1' })).toBeVisible()
    await expect(page.locator('iframe')).toHaveCount(0)
    await card.getByRole('button', { name: '选这部' }).click()
    await expect(card).toContainText('已在房间')
    await expect(page.getByRole('button', { name: '待播 1' })).toHaveCount(0)
    await expect(
      guest.getByRole('button', { name: '开启跟随' }),
    ).toBeInViewport()
    await main.evaluate((v: HTMLVideoElement) => v.play())
    await guest.getByRole('button', { name: '播放并追赶' }).click()
    await expect(other).toHaveJSProperty('paused', false)
    await recommend(page, seriesLink)
    const iframe = page.locator('.youtube-viewport iframe')
    const before = await iframe.boundingBox()
    await cards(page).last().getByRole('button', { name: '选集' }).click()
    const list = cards(page).last().getByRole('listbox')
    await expect(list).toBeInViewport({ ratio: 1 })
    const position = await list.boundingBox()
    const chat = guest.getByLabel('聊天消息')
    await chat.fill('我想看第一集')
    await chat.press('Enter')
    await expect(page.getByRole('log')).toContainText('我想看第一集')
    expect(await list.boundingBox()).toEqual(nearBox(position))
    expect(await iframe.boundingBox()).toEqual(nearBox(before))
    await expect(main).toHaveJSProperty('paused', false)
    await expect(other).toHaveJSProperty('paused', false)
  } finally {
    await guest.close()
  }
})

test('推荐失败留在原卡，放入成功才移出待播，换片失败保留进度和待播', async ({
  page,
}) => {
  await serveVideo(page)
  await new RoomHelper(page).createRoom('房主用户')
  await recommend(page, '想看 https://b23.tv/invalid')
  const failed = cards(page).first()
  await expect(failed).toContainText('想看')
  await failed.getByRole('button', { name: '重试' }).click()
  await expect(failed).toContainText('改发完整链接')
  await expect(cards(page)).toHaveCount(1)
  await recommend(page, 'https://b23.tv/sample1')
  const first = cards(page).last()
  await first.getByRole('button', { name: '加入待播' }).click()
  await first.getByRole('button', { name: '选这部' }).click()
  await expect(first).toContainText('已在房间')
  await expect(page.getByRole('button', { name: '待播 1' })).toHaveCount(0)
  const video = page.locator('video')
  await expect(video).toHaveAttribute('src', /\.com\/101\//)
  await video.evaluate((el: HTMLVideoElement) => {
    el.currentTime = 5
  })
  await recommend(page, link + '/?p=3')
  const next = cards(page).last()
  await next.getByRole('button', { name: '加入待播' }).click()
  await next.getByRole('button', { name: '换片' }).click()
  await next.getByRole('button', { name: '确认换片' }).click()
  await expect(next.getByRole('alert')).toContainText('单段 MP4')
  await expect(video).toHaveJSProperty('currentTime', 5)
  await next.getByRole('button', { name: '取消' }).click()
  await expect(next.getByRole('button', { name: '已在待播' })).toBeDisabled()
})

test('私有候选不受推荐影响，换片仅在原卡确认成功后生效', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    await new RoomHelper(guest).joinRoom(url, '成员')
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
    const picker = page.getByRole('region', { name: '选片' })
    await picker.getByLabel('视频链接').fill('https://b23.tv/sample1')
    await expect(picker).toContainText(shares[0].title)
    await recommend(guest, link + '/?p=2')
    await expect(cards(page)).toContainText('第二集')
    await picker.getByRole('button', { name: '选这部' }).click()
    await expect(guest.locator('video')).toHaveAttribute('src', /\.com\/101\//)
    const change = cards(page).getByRole('button', {
      name: '换片',
      exact: true,
    })
    await change.click()
    await expect(
      cards(page).getByRole('button', { name: '取消' }),
    ).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(change).toBeFocused()
    await expect(guest.locator('video')).toHaveAttribute('src', /\.com\/101\//)
    await change.click()
    await cards(page).getByRole('button', { name: '确认换片' }).click()
    await expect(guest.locator('video')).toHaveAttribute('src', /\.com\/102\//)
    await expect(guest.locator('video')).toHaveJSProperty('paused', true)
    await expect(cards(page)).toContainText('已在房间')
    await expect(
      cards(guest).getByRole('button', { name: '换片' }),
    ).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('仅发文字不查封面，可见推荐自动加载，坏图不影响推荐', async ({ page }) => {
  const images: string[] = []
  await page.route('https://i0.hdslb.com/**', route => {
    expect(route.request().headers().referer).toBeUndefined()
    images.push(route.request().url())
    return route.fulfill({ status: 404 })
  })
  await new RoomHelper(page).createRoom('房主用户')
  const input = page.getByRole('textbox', { name: '聊天消息' })
  await input.fill(shares[0].text)
  await page.getByRole('button', { name: '仅发文字' }).click()
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(page.getByRole('log')).toContainText(shares[0].text)
  await expect(cards(page)).toHaveCount(0)
  expect(images).toHaveLength(0)
  await recommend(page, shares[0].text)
  await expect(cards(page)).toContainText('19:43')
  await expect.poll(() => images.length).toBe(1)
  await expect(cards(page).locator('img')).toHaveCount(0)
  await expect(cards(page)).toContainText('19:43')
  await recommend(page, shares[1].text)
  await expect.poll(() => images.length).toBe(2)
  await cards(page)
    .last()
    .getByRole('button', { name: '关闭聊天外部封面' })
    .click()
  await expect(
    cards(page).getByRole('button', { name: '显示封面' }),
  ).toHaveCount(2)
  await expect(cards(page)).toHaveCount(2)
})

test('隐藏聊天不加载封面，本机关闭后刷新保留，可重新开启', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    await new RoomHelper(guest).joinRoom(url, '成员')
    const images: string[] = []
    page.on('request', request => {
      if (request.url().startsWith('https://i.ytimg.com/'))
        images.push(request.url())
    })
    await page.getByRole('button', { name: /^成员 ·/ }).click()
    await recommend(guest, shares[2].text)
    await expect(page.locator('.recommendation')).toContainText(shares[2].title)
    await expect(cards(guest).locator('img')).toBeVisible()
    expect(images).toHaveLength(0)
    await page.getByRole('button', { name: /^聊天/ }).click()
    const cover = cards(page).locator('img')
    await expect(cover).toBeVisible()
    expect(images).toHaveLength(1)
    await cards(page).getByRole('button', { name: '关闭聊天外部封面' }).click()
    await page.reload()
    const show = cards(page).getByRole('button', { name: '显示封面' })
    await expect(show).toBeVisible()
    await expect(cover).toHaveCount(0)
    expect(images).toHaveLength(1)
    await show.click()
    await expect(cover).toBeVisible()
    await page.reload()
    await expect(cover).toBeVisible()
  } finally {
    await guest.close()
  }
})

test('推荐与私下选片切换横竖屏，保留草稿和候选，触控入口不溢出', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await new RoomHelper(page).createRoom('房主用户')
  await recommend(page, shares[1].text)
  const card = cards(page)
  await expect(card).toContainText(shares[1].title)
  const draft = page.getByRole('textbox', { name: '聊天消息' })
  await draft.fill('我在想下一部')
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  const picker = page.getByRole('region', { name: '选片' })
  await picker.getByLabel('视频链接').fill(shares[0].text)
  await expect(picker).toContainText('19:43')
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [568, 320],
    [640, 360],
    [844, 390],
    [680, 780],
    [720, 540],
    [768, 1024],
    [820, 1180],
    [1024, 1366],
    [1180, 820],
    [1280, 720],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(picker).toContainText(shares[0].title)
    await expect(draft).toHaveValue('我在想下一部')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const issues = await page
      .locator('.source-picker,.recommendation,.chat-composer')
      .evaluateAll(els =>
        els.flatMap(el => {
          const buttons = Array.from(el.querySelectorAll('button')).filter(
            b => b.offsetWidth < 44 || b.offsetHeight < 44,
          )
          return [
            ...buttons.map(b => b.textContent || b.getAttribute('aria-label')),
            ...(el.scrollWidth > el.clientWidth + 1 ||
            el.getBoundingClientRect().right > innerWidth + 1
              ? [el.className]
              : []),
          ]
        }),
      )
    expect.soft(issues, width + ' × ' + height).toEqual([])
    await expect(draft).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: '发送消息' })).toBeInViewport(
      { ratio: 1 },
    )
    await expect(
      picker.getByRole('button', { name: '选这部' }),
    ).toBeInViewport()
  }
  await picker.getByRole('button', { name: '加入待播' }).click()
  await expect(card).toHaveCount(1)
  await expect(page.getByRole('button', { name: '待播 1' })).toBeVisible()
  expect(requests).toHaveLength(1)
})
