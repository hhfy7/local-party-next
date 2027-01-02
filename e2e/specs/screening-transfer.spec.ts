import { expectMinPx } from '../fixtures/layout'
import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ hasTouch: true })

test('短屏在旋转与键盘往返后仍能核对完整分享对象和大小', async ({
  browser,
  page,
}) => {
  const host = new RoomHelper(page)
  const friend = await RoomHelper.open(browser)
  const observer = await RoomHelper.open(browser)
  const name = '小林今天在家一起看电影呀'
  try {
    const { url } = await host.createRoom('放映员')
    await friend.joinRoom(url, name, true)
    await host.injectVideoFile('e2e/test-assets/small-video.mp4')
    const share = page.getByRole('button', {
      name: new RegExp('分享给' + name + ' .*KB'),
    })
    for (const [width, height] of [
      [320, 270],
      [568, 320],
      [390, 844],
      [320, 270],
    ] as const) {
      await page.setViewportSize({ width, height })
      await expect(share).toBeInViewport({ ratio: 1 })
      expect(
        await share.evaluate(
          el =>
            el.scrollHeight <= el.clientHeight &&
            el.scrollWidth <= el.clientWidth,
        ),
      ).toBe(true)
    }
    await share.tap({ trial: true })
    await share.focus()
    for (const label of ['换片', '上传字幕 (CC)']) {
      await page.keyboard.press('Shift+Tab')
      const target = page.getByRole('button', { name: label, exact: true })
      await expect(target).toBeFocused()
      await expect(target).toBeInViewport({ ratio: 1 })
    }
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(share).toBeFocused()
    await expect(share).toBeInViewport({ ratio: 1 })
    await observer.joinRoom(url, '阿禾', true)
    const select = page.getByRole('button', { name: '分享影片给成员' })
    await expect(select).toBeInViewport({ ratio: 1 })
    await select.tap({ trial: true })
    await expect(share).toHaveCount(0)
  } finally {
    await Promise.all([friend.page.close(), observer.page.close()])
  }
})

test('P2P 窄屏分享能核对长昵称，键盘处理后留在原卡，切回聊天不重播完成标记 @files', async ({
  browser,
}) => {
  // Use the real ICE negotiation window shared by the other file-transfer tests.
  test.setTimeout(90_000)
  const viewport = { width: 320, height: 568 }
  const host = new RoomHelper(
    await browser.newPage({ viewport, hasTouch: true }),
  )
  const friend = new RoomHelper(
    await browser.newPage({
      viewport,
      hasTouch: true,
      reducedMotion: 'no-preference',
    }),
  )
  const observer = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('放映员')
    const name = '小林今天在家一起看电影呀'
    await friend.joinRoom(url, name, true)
    await observer.joinRoom(url, '观众', true)
    await host.injectVideoFile('e2e/test-assets/small-video.mp4')
    await host.openSharePicker()
    const picker = host.page.getByRole('dialog', { name: '分享影片' })
    const row = picker.getByText(name, { exact: true })
    await expect(row).toBeVisible()
    expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    )
    await row.tap()
    await expect(picker.getByLabel('邀请 ' + name)).toBeChecked()
    await host.page.setViewportSize({ width: 320, height: 270 })
    const invite = picker.getByRole('button', { name: /邀请 1 位成员/ })
    await expect(invite).toBeInViewport({ ratio: 1 })
    await expect(picker.getByRole('button', { name: '取消' })).toBeInViewport({
      ratio: 1,
    })
    await invite.tap()
    const card = friend.page.getByRole('region', { name: /文件传输/ })
    const accept = card.getByRole('button', { name: '接受', exact: true })
    await expect(accept).toBeInViewport({ ratio: 1 })
    expectMinPx(
      await accept.evaluate(el => el.getBoundingClientRect().height),
      44,
    )
    const publicCard = observer.page.getByRole('region', { name: /文件传输/ })
    await expect(publicCard).toBeVisible()
    await expect(publicCard.getByRole('button')).toHaveCount(0)
    await card.evaluate(el => {
      let draws = 0
      const record = (event: Event) => {
        if (
          event.target instanceof SVGPathElement &&
          event.target.closest('.share-ring') &&
          el.dataset.phase === 'completed'
        )
          el.dataset.draws = String(++draws)
      }
      el.addEventListener('animationstart', record)
      el.addEventListener('transitionrun', record)
    })
    await accept.press('Enter')
    await expect(card.getByRole('status')).toHaveText('视频传输完成', {
      timeout: 50_000,
    })
    await expect(card).toBeFocused()
    await expect(card.getByRole('progressbar')).toHaveCount(0)
    await expect(card).toHaveAttribute('data-draws', '1')
    const members = friend.page.getByRole('button', { name: /^成员 · 3/ })
    const chat = friend.page.getByRole('button', { name: '聊天', exact: true })
    for (let i = 0; i < 2; i++) {
      await members.tap()
      await expect(card).toBeHidden()
      await chat.tap()
      await expect(card).toBeVisible()
    }
    await card.evaluate(
      () =>
        new Promise<void>(done =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    )
    await expect(card).toHaveAttribute('data-draws', '1')
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    )
  } finally {
    await Promise.all([host, friend, observer].map(room => room.page.close()))
  }
})

test('P2P 双人房手机房主断线超时，归还后可把本机保留的影片放回房间并分享 @files', async ({
  browser,
  page,
}) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const host = new RoomHelper(page)
  const friend = await RoomHelper.open(browser)
  let disconnect: (() => Promise<void>) | undefined
  await page.routeWebSocket(/\/socket\.io\//, client => {
    const server = client.connectToServer()
    disconnect = async () => {
      await Promise.all([client.close(), server.close()])
    }
  })
  try {
    const { url } = await host.createRoom('小林')
    await friend.joinRoom(url, '小安', true)
    await host.injectVideoFile('e2e/test-assets/small-video.mp4')
    const share = page.getByRole('button', { name: /^分享给小安 · / })
    await expect(share).toBeVisible()
    const peer = friend.page
    const video = page.locator('video')
    const src = await video.getAttribute('src')
    await page.route(/\/socket\.io\//, route => route.abort())
    await disconnect!()
    await expect(peer.getByText(/房主暂时离线/)).toBeVisible()
    await expect(
      peer.getByRole('heading', {
        name: /^(现在|上午|中午|下午|今晚)看什么？$/,
      }),
    ).toBeVisible({
      timeout: 70_000,
    })
    await page.unroute(/\/socket\.io\//)
    await peer.getByRole('button', { name: '移交房主给小林' }).click()
    await peer.getByRole('button', { name: '确认移交' }).click()
    await expect(
      peer.getByRole('heading', { name: '等待房主选片' }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /上传字幕/ })).toBeDisabled()
    await expect(video).toBeVisible()
    await expect(video).toHaveAttribute('src', src!)
    await expect(share).toHaveCount(0)
    await expect(page.getByText('仅本机预览')).toBeVisible()
    const publish = page
      .getByRole('region', { name: '视频操作' })
      .getByRole('button', { name: '选这部' })
    await expect(publish).toBeInViewport({ ratio: 1 })
    await publish.tap()
    await expect(share).toBeInViewport({ ratio: 1 })
    await share.tap()
    await friend.acceptTransfer()
    const card = peer.getByRole('region', { name: /文件传输/ })
    await expect(card.getByRole('status')).toHaveText('视频传输完成', {
      timeout: 50_000,
    })
    await expect(peer.getByText('2/2 可播放')).toBeVisible()
    await expect(share).toHaveCount(0)
  } finally {
    await friend.page.close()
  }
})
