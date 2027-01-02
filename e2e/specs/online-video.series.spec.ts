import { test, expect, type Page } from '@playwright/test'
import {
  cdn,
  identify,
  link,
  offline,
  peerPage,
  seriesLink,
  serveRange,
  serveVideo,
  trackIdentifications,
} from '../fixtures/online'
import {
  doubleTapPicture,
  holdPicture,
  RoomHelper,
} from '../fixtures/room-helper'

test.beforeEach(({ page }) => offline(page))

async function finishEpisode(page: Page) {
  const player = page.locator('video')
  await expect(player).toHaveJSProperty('paused', false)
  await player.evaluate((v: HTMLVideoElement) => {
    v.currentTime = v.duration - 0.65
  })
}

test('长分 P 在电脑卡内和手机底部选集，筛选、键盘确认和取消只改预览', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await new RoomHelper(page).createRoom('房主用户')
  await serveVideo(page)
  await page.getByRole('button', { name: '粘贴视频链接' }).click()
  await page
    .getByLabel('视频链接')
    .fill('https://www.bilibili.com/video/BV1LPcourse1/?p=107')
  const pick = page.getByRole('button', { name: '选择分 P' })
  const selected = page.getByRole('option', { selected: true })
  const search = page.getByRole('searchbox', { name: '筛选分 P' })
  const sheet = page.getByRole('dialog', { name: '选择分 P' })
  await expect(pick).toContainText('P107')
  await pick.press('ArrowDown')
  await expect(sheet).toHaveCount(0)
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: '选这部' })).toBeInViewport({
    ratio: 1,
  })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(pick).toContainText('P108')
  await expect(pick).toBeFocused()
  await pick.click()
  await search.fill('不存在的标题')
  await expect(page.getByText('没有找到匹配的分集')).toBeVisible()
  await page.getByRole('button', { name: '清空筛选' }).click()
  await expect(search).toBeFocused()
  await search.fill('变量')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(sheet).toBeVisible()
  await expect(search).toHaveValue('变量')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(selected).toBeInViewport({ ratio: 1 })
  await search.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(pick).toContainText('P108')
  await pick.click()
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport({ ratio: 1 })
  await search.fill('P107')
  await search.press('Enter')
  await expect(pick).toContainText('如何理解变量和函数')
  await expect(page.locator('video')).toHaveCount(0)
  await page.getByRole('button', { name: '从P107连播' }).click()
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/507\//)
  await finishEpisode(page)
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/508\//)
})

test('合集按选中集的实际 BV 去重，两个 BV 的 P1 都可待播，连播不消耗待播', async ({
  page,
}) => {
  const requests = trackIdentifications(page)
  await serveVideo(page)
  await new RoomHelper(page).createRoom('房主用户')
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  const open = async (url: string) => {
    await button('粘贴视频链接').click()
    await page.getByLabel('视频链接', { exact: true }).fill(url)
  }
  const choose = async (name: string) => {
    await page.getByRole('button', { name: /^选集 / }).click()
    await page.getByRole('option', { name: new RegExp(name) }).click()
  }
  await open(seriesLink)
  await choose('归途')
  await button('加入待播').click()
  await open(seriesLink.replace('002/', '003') + '?p=1&t=9')
  await expect(button('已在待播')).toBeDisabled()
  await expect(page.getByRole('heading', { name: '归途' })).toBeVisible()
  expect(requests).toHaveLength(1)
  await choose('山间的来信')
  await button('加入待播').click()
  await expect(button('待播 2')).toBeVisible()
  await open(seriesLink)
  await expect(button('已在待播')).toBeDisabled()
  expect(requests).toHaveLength(1)
  await button('从第 2 集连播').click()
  await expect(page.locator('video')).toHaveAttribute(
    'src',
    /bilivideo\.com\/202\//,
  )
  await expect(button('待播 2')).toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests[1]).toContain(JSON.stringify(seriesLink))
})

test('合集连播从第一集到末集，平板全屏、倍速和手机暂停意愿跨集保留', async ({
  page,
  browser,
}) => {
  // Two devices decode three episodes. Keep each playback assertion at 5 s.
  test.setTimeout(60000)
  await page.setViewportSize({ width: 834, height: 1194 })
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 740 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
    const input = page.getByLabel('视频链接')
    await input.fill(seriesLink.replace('002', '009'))
    await expect(page.getByRole('heading', { name: '序章' })).toBeVisible()
    await expect(page.getByRole('button', { name: /连播/ })).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: /^选集 |选择分 P/ }),
    ).toHaveCount(0)
    await page.getByText('更换链接').click()
    await input.fill(seriesLink)
    const list = page.getByRole('button', { name: /^选集 / })
    await expect(list).toHaveAccessibleName('选集 第 2 集 / 共 3 集')
    await list.click()
    await expect(
      page.getByRole('dialog', { name: '选择合集分集' }),
    ).toBeVisible()
    await expect(page.getByRole('option', { selected: true })).toContainText(
      '山间的来信',
    )
    await expect(page.getByRole('searchbox')).toHaveCount(0)
    await page.getByRole('button', { name: '筛选', exact: true }).click()
    await page.getByRole('searchbox', { name: '筛选分集' }).fill('第 3 集')
    await expect(page.getByRole('option')).toHaveCount(1)
    await page.getByRole('option', { name: /归途/ }).click()
    await expect(page.getByRole('button', { name: '选这部' })).toBeInViewport({
      ratio: 1,
    })
    await expect(page.getByRole('heading', { name: '归途' })).toBeVisible()
    await expect(
      page.getByRole('button', { name: /从第 .* 集连播/ }),
    ).toHaveCount(0)
    await expect(guest.locator('video')).toHaveCount(0)
    await expect(list).toHaveAccessibleName('选集 第 3 集 / 共 3 集')
    await list.click()
    await page.getByRole('option', { name: /山间的来信/ }).click()
    await page.getByRole('button', { name: '从头连播' }).click()
    const h = page.locator('video'),
      g = guest.locator('video')
    await expect(h).toHaveAttribute('src', /\.com\/201\//)
    await expect(g).toHaveJSProperty('paused', false)
    await page.getByRole('button', { name: '播放速度' }).click()
    await page.getByRole('option', { name: '1.25×', exact: true }).click()
    await page.getByRole('button', { name: '全屏', exact: true }).click()
    const speed = page.getByRole('button', { name: '播放速度' })
    await speed.press('ArrowUp')
    await expect(page.getByRole('option', { selected: true })).toHaveText(
      '1.25×',
    )
    await page.keyboard.press('Escape')
    await expect(speed).toBeFocused()
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await doubleTapPicture(guest)
    await expect(guest.getByText(/临时暂停 ·/)).toBeVisible()
    await g.evaluate((v: HTMLVideoElement) => {
      v.muted = true
    })
    await finishEpisode(page)
    await expect(g).toHaveAttribute('src', /\.com\/202\//)
    await expect(h).toHaveJSProperty('paused', false)
    await expect(h).toHaveJSProperty('playbackRate', 1.25)
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true)
    await expect(g).toHaveJSProperty('paused', true)
    await expect(g).toHaveJSProperty('muted', true)
    await expect(guest.getByText(/临时暂停 ·/)).toBeVisible()
    await doubleTapPicture(guest)
    await expect(g).toHaveJSProperty('paused', false)
    // Inspecting the current speed at the boundary must not suspend the run.
    await speed.press('ArrowDown')
    await expect(page.getByRole('listbox', { name: '播放速度' })).toBeVisible()
    await finishEpisode(page)
    await expect(g).toHaveAttribute('src', /\.com\/203\//)
    await expect(g).toHaveJSProperty('paused', false)
    await expect(h).toHaveJSProperty('playbackRate', 1.25)
    await finishEpisode(page)
    await expect(page.getByText('最后一集已播完')).toBeVisible()
    await expect(h).toHaveJSProperty('ended', true)
    await expect(page.getByRole('button', { name: '停止连播' })).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('手机分 P 连播从选中项开始，下一集失败保留原片，可停止', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await new RoomHelper(page).createRoom('房主用户')
  await serveVideo(page)
  await identify(page, link + '/?p=2')
  await page.getByRole('button', { name: '从P2连播' }).click()
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/102\//)
  await finishEpisode(page)
  await expect(page.getByText(/下一集加载失败/)).toBeVisible()
  await page.getByRole('button', { name: '停止连播' }).click()
  await expect(page.getByText(/下一集加载失败/)).toHaveCount(0)
  await expect(page.locator('video')).toHaveAttribute('src', /\.com\/102\//)
})

test('手机从头连播遇到播放限制，房主授权后才开播，成员可单独追赶', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const guest = await peerPage(browser, {
    viewport: { width: 834, height: 1194 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await Promise.all([serveVideo(page), serveVideo(guest)])
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    for (const device of [page, guest]) {
      await device.evaluate(() => {
        const proto = HTMLMediaElement.prototype
        const play = proto.play
        let allowed = false
        document.addEventListener(
          'click',
          event => {
            if (
              /点一下继续播放|点击播放并追赶/.test(
                (event.target as Element).textContent ?? '',
              )
            )
              allowed = true
          },
          true,
        )
        proto.play = function () {
          return allowed
            ? play.call(this)
            : Promise.reject(new DOMException('Policy', 'NotAllowedError'))
        }
      })
    }
    await identify(page, link + '/?p=2')
    await expect(page.getByRole('button', { name: '选这部' })).toBeInViewport({
      ratio: 0.98,
    })
    await page.getByRole('button', { name: '从头连播' }).click()
    const h = page.locator('video')
    const g = guest.locator('video')
    await expect(h).toHaveAttribute('src', /\.com\/101\//)
    const resume = page.getByRole('button', { name: '点一下继续播放' })
    await expect(resume).toBeInViewport()
    await expect(h).toHaveJSProperty('paused', true)
    await expect(g).toHaveJSProperty('paused', true)
    await resume.click()
    await expect(h).toHaveJSProperty('paused', false)
    await guest.getByRole('button', { name: '点击播放并追赶' }).tap()
    await expect(g).toHaveJSProperty('paused', false)
    await finishEpisode(page)
    await expect(g).toHaveAttribute('src', /\.com\/102\//)
    await expect(g).toHaveJSProperty('paused', false)
    await page.getByRole('button', { name: '停止连播' }).click()
    await expect(page.getByRole('button', { name: '停止连播' })).toHaveCount(0)
    await finishEpisode(page)
    await expect(h).toHaveJSProperty('ended', true)
    await expect(h).toHaveAttribute('src', /\.com\/102\//)
  } finally {
    await guest.close()
  }
})

test('连播首帧连续两次 403 时合并双端换址，下一集自动恢复，持续失败时停止请求', async ({
  page,
  browser,
}) => {
  const guest = await peerPage(browser, {
    viewport: { width: 390, height: 740 },
    isMobile: true,
    hasTouch: true,
  })
  const second = new Set<string>()
  const third = new Set<string>()
  try {
    for (const p of [page, guest]) {
      await p.route(cdn, async route => {
        const url = route.request().url()
        if (url.includes('/201/')) return serveRange(route)
        const requests = url.includes('/202/') ? second : third
        requests.add(url)
        if (requests === second && requests.size > 2) return serveRange(route)
        return route.fulfill({ status: 403, body: 'denied' })
      })
    }
    const { url } = await new RoomHelper(page).createRoom('房主用户')
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await page.getByRole('button', { name: '粘贴视频链接' }).click()
    await page.getByLabel('视频链接').fill(seriesLink)
    await page.getByRole('button', { name: '从头连播' }).click()
    await expect(guest.locator('video')).toHaveJSProperty('paused', false)
    await finishEpisode(page)
    const retry = (p: Page) =>
      p.getByRole('button', { name: '重试', exact: true })
    for (const p of [page, guest]) {
      await expect(p.locator('video')).toHaveAttribute('src', /\.com\/202\//)
      await expect(p.locator('video')).toHaveJSProperty('paused', false, {
        timeout: 8000,
      })
      await expect(retry(p)).toHaveCount(0)
    }
    expect(second.size).toBe(3)
    await finishEpisode(page)
    for (const p of [page, guest])
      await expect(retry(p)).toBeInViewport({ timeout: 8000 })
    expect(third.size).toBe(3)
    await expect(page.locator('video')).toHaveJSProperty('paused', true)
  } finally {
    await guest.close()
  }
})

test('手机长按加速到片尾，下一集按原倍速播放，迟到的抬手不跳转', async ({
  browser,
}) => {
  const page = await peerPage(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  try {
    await new RoomHelper(page).createRoom('房主用户')
    await serveVideo(page)
    await identify(page)
    await page.getByRole('button', { name: '从头连播' }).click()
    const video = page.locator('video')
    await expect(video).toHaveJSProperty('paused', false)
    await video.evaluate((v: HTMLVideoElement) => {
      v.playbackRate = 1.25
      v.currentTime = v.duration - 3.5
    })
    await expect(video).toHaveJSProperty('seeking', false)
    const end = await holdPicture(page, 0.8)
    await expect(video).toHaveJSProperty('playbackRate', 1.75)
    await expect(video).toHaveAttribute('src', /\.com\/102\//)
    await expect(video).toHaveJSProperty('paused', false)
    await expect(video).toHaveJSProperty('playbackRate', 1.25)
    await end()
    await expect(page.locator('.player-hold-rate')).toHaveCount(0)
    expect(
      await video.evaluate((v: HTMLVideoElement) => v.currentTime),
    ).toBeLessThan(10)
  } finally {
    await page.close()
  }
})
