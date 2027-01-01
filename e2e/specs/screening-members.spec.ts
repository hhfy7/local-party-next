import { expect, test } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ hasTouch: true })

test('窄栏改名保留完整输入区，横屏移交时可同时看清目标和取消', async ({
  browser,
  page,
}) => {
  const { url } = await new RoomHelper(page).createRoom('放映员')
  const guest = await RoomHelper.open(browser)
  try {
    const username = 'AlexLongName'
    await guest.joinRoom(url, username, true)
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('保留这句')
    const edit = page.getByRole('button', { name: '修改昵称' })
    await edit.tap()
    const field = page.getByRole('textbox', { name: '昵称', exact: true })
    const row = page.getByRole('article', { name: username })
    await page.setViewportSize({ width: 600, height: 960 })
    const cdp = await page.context().newCDPSession(page)
    await field.fill('')
    await cdp.send('Input.imeSetComposition', {
      text: '新名',
      selectionStart: 2,
      selectionEnd: 2,
    })
    await page.keyboard.press('Enter')
    await expect(field).toBeFocused()
    await cdp.send('Input.imeSetComposition', {
      text: '',
      selectionStart: 0,
      selectionEnd: 0,
    })
    await cdp.detach()
    await field.fill('   ')
    await field.press('Enter')
    await expect(
      page.getByRole('article', { name: '放映员' }).getByRole('alert'),
    ).toHaveText('请输入昵称')
    const name = '一二三四五六七八九十甲乙'
    await field.fill(name)
    for (const [width, height] of [
      [600, 960],
      [720, 1024],
      [768, 1024],
      [820, 1180],
      [1440, 900],
      [390, 844],
      [320, 568],
      [320, 270],
      [667, 375],
    ] as const) {
      await page.setViewportSize({ width, height })
      await expect(field).toHaveValue(name)
      await expect(field).toBeInViewport({ ratio: 1 })
      expect(
        (await field.boundingBox())!.width,
        String(width),
      ).toBeGreaterThanOrEqual(160)
      expect(
        (await row.getByText(username, { exact: true }).boundingBox())!.width,
      ).toBeGreaterThan(80)
      const overflow = await page
        .locator('.panel-users')
        .evaluate(el => el.scrollWidth - el.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
      for (const label of ['保存昵称', '取消']) {
        const button = page.getByRole('button', { name: label, exact: true })
        await expect(button).toBeInViewport({ ratio: 1 })
        const box = (await button.boundingBox())!
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
      }
    }
    await field.press('Escape')
    await expect(edit).toBeFocused()
    const transfer = row.getByRole('button', { name: '移交房主给' + username })
    await transfer.tap()
    const confirm = row.getByRole('group', { name: '确认移交给' + username })
    await expect(confirm.getByText(username, { exact: true })).toBeInViewport({
      ratio: 1,
    })
    await expect(confirm.getByRole('button', { name: '取消' })).toBeInViewport({
      ratio: 1,
    })
    await page.keyboard.press('Escape')
    await expect(transfer).toBeFocused()
    await page.getByRole('button', { name: '聊天', exact: true }).tap()
    await expect(draft).toHaveValue('保留这句')
  } finally {
    await guest.page.close()
  }
})

test('只为可见的新成员入场一次，手机停在聊天时显示来人且不重放', async ({
  browser,
  page,
}) => {
  test.setTimeout(60_000)
  await page.addInitScript(() => {
    let count = 0
    const record = () => {
      document.documentElement.dataset.entrances = String(++count)
    }
    document.addEventListener('animationstart', event => {
      if (
        event.target instanceof Element &&
        event.target.matches('.member-card')
      )
        record()
    })
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      if (this.matches('.member-card')) record()
      return animate.call(this, frames, options)
    }
  })
  const host = new RoomHelper(page)
  const { url } = await host.createRoom('放映员')
  const entrances = () =>
    page.evaluate(() => Number(document.documentElement.dataset.entrances ?? 0))
  const guest = await RoomHelper.open(browser)
  const third = await RoomHelper.open(browser)
  try {
    await expect(page.getByRole('article', { name: '放映员' })).toBeVisible()
    expect(await entrances()).toBe(0)
    await guest.joinRoom(url, '小苏', true)
    await expect.poll(entrances).toBe(1)
    await guest.page.getByRole('button', { name: '修改昵称' }).click()
    const field = guest.page.getByRole('textbox', { name: '昵称', exact: true })
    await field.fill('阿苏')
    await field.press('Enter')
    await expect(page.getByRole('article', { name: '阿苏' })).toBeVisible()
    // The host can receive the rename before the guest finishes saving it.
    await expect(
      guest.page.getByRole('button', { name: '修改昵称 阿苏', exact: true }),
    ).toBeVisible()
    await guest.page.reload()
    await expect(
      guest.page.getByRole('article', { name: '阿苏' }),
    ).toBeVisible()
    const toggle = page.getByRole('button', { name: '收起房间侧栏' })
    for (let i = 0; i < 10; i++) {
      await toggle.press('Enter')
      await expect(page.locator('.cinema-room-panel')).toHaveAttribute(
        'inert',
        '',
      )
      await page.keyboard.press('Escape')
      await expect(page.getByRole('article', { name: '阿苏' })).toBeVisible()
    }
    expect(await entrances()).toBe(1)
    await page.setViewportSize({ width: 320, height: 568 })
    await host.injectVideoFile('e2e/test-assets/portrait.mp4')
    const draft = page.getByRole('textbox', { name: '聊天消息' })
    await draft.fill('先说一句')
    await draft.press('Enter')
    await expect(
      page.getByRole('button', { name: '清空聊天记录' }),
    ).toBeVisible()
    await draft.fill('等你')
    const name = '小林今天在家一起看电影呀'
    const arrival = page.locator('.panel-arrival')
    await Promise.all([
      third.joinRoom(url, name, true),
      expect(arrival).toHaveText(name + '来了', { timeout: 15_000 }),
    ])
    const overlap = await arrival.evaluate(el => {
      const panel = el.closest('.panel-head')!
      const expand = panel
        .querySelector('.panel-expand')!
        .getBoundingClientRect()
      return el.getBoundingClientRect().right - expand.left
    })
    expect(overlap).toBeLessThanOrEqual(0)
    await expect(
      page.getByText('1 / 3 可播放', { exact: true }),
    ).toBeInViewport({ ratio: 1 })
    await expect(draft).toBeFocused()
    await page.getByRole('button', { name: '成员 · 3' }).tap()
    await expect(page.getByRole('article', { name })).toBeVisible()
    await page.getByRole('button', { name: '聊天', exact: true }).tap()
    await expect(draft).toHaveValue('等你')
    expect(await entrances()).toBe(1)
    // A vertical film occupies the left half of a low split screen.
    await page.setViewportSize({ width: 500, height: 320 })
    const memberTab = page.getByRole('button', { name: '成员 · 3' })
    const summary = page.getByText('1 / 3 可播放', { exact: true })
    const box = (await memberTab.boundingBox())!
    expect(
      (await summary.boundingBox())!.x - box.x - box.width,
    ).toBeGreaterThanOrEqual(4)
    await memberTab.tap()
    await page.getByRole('button', { name: '修改昵称' }).tap()
    await expect(page.getByRole('button', { name: '保存昵称' })).toBeInViewport(
      { ratio: 1 },
    )
    await expect(page.locator('.cinema-main video')).toBeInViewport()
  } finally {
    await guest.page.close()
    await third.page.close()
  }
})

test('候场迎客在画面留白处收尾，移交后两个席位换位，归还尊重减少动效', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (
        ['welcome-friend', 'member-exchange', 'room-count'].includes(
          animation.id,
        )
      ) {
        animation.addEventListener('finish', () => {
          const key = 'data-finished-' + animation.id
          const root = document.documentElement
          root.setAttribute(key, String(Number(root.getAttribute(key)) + 1))
        })
      }
      return animation
    }
  })
  const { url } = await new RoomHelper(page).createRoom('小林')
  const peer = await RoomHelper.open(browser)
  try {
    const welcome = page.locator('.panel-arrival')
    const finished = (id: string, total: number) =>
      expect(page.locator('html')).toHaveAttribute(
        'data-finished-' + id,
        String(total),
      )
    await Promise.all([
      peer.joinRoom(url, '阿禾', true),
      expect(welcome).toHaveText('阿禾来了'),
    ])
    const message = (await welcome.boundingBox())!
    const landscape = (await page.locator('.empty-cinema').boundingBox())!
    const title = (await page.locator('.lobby-content h2').boundingBox())!
    expect(message.y).toBeGreaterThanOrEqual(landscape.y)
    expect(message.y + message.height).toBeLessThan(title.y)
    await finished('welcome-friend', 1)
    await expect(welcome).toHaveCount(0)
    await page.getByRole('button', { name: '成员 · 2' }).tap()
    const members = page.locator('.member-card')
    const trigger = page.getByRole('button', { name: '移交房主给阿禾' })
    await trigger.tap()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(members.first()).toHaveAccessibleName('小林')
    await trigger.tap()
    await page.getByRole('button', { name: '确认移交' }).tap()
    await finished('member-exchange', 2)
    await expect(members.first()).toHaveAccessibleName('阿禾')
    await expect(members.first()).toContainText('房主')
    expect((await members.first().boundingBox())!.y).toBeLessThan(
      (await members.last().boundingBox())!.y,
    )
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await peer.page.getByRole('button', { name: '移交房主给小林' }).click()
    await peer.page.getByRole('button', { name: '确认移交' }).click()
    await expect(members.first()).toHaveAccessibleName('小林')
    await expect(trigger).toBeEnabled()
    expect(
      await members.evaluateAll(rows =>
        rows.some(row =>
          row.getAnimations().some(a => a.id === 'member-exchange'),
        ),
      ),
    ).toBe(false)
    await finished('member-exchange', 2)
  } finally {
    await peer.page.close()
  }
})

test('夜场切回晴海，第三位进房时远鸥滑入，身边的伙伴不中断，离开成员页不补欢迎', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  })
  const { url } = await new RoomHelper(page).createRoom('小林')
  // The URL changes before the entry toolbar is replaced by the room's.
  const art = page.locator('.empty-cinema .screening-art')
  await expect(art).toHaveAttribute('data-scene', 'night')
  await page.getByRole('button', { name: '外观', exact: true }).tap()
  await page.getByRole('switch', { name: '夜场模式' }).tap()
  await page.keyboard.press('Escape')
  await expect(art).toHaveAttribute('data-scene', 'day')
  const peer = await RoomHelper.open(browser)
  const third = await RoomHelper.open(browser)
  try {
    await peer.joinRoom(url, '阿禾', true)
    const companion = page.locator('.sky-companion')
    await expect(companion).toBeAttached()
    await expect(page.locator('.panel-arrival')).toHaveCount(0)
    await page.getByRole('button', { name: '成员 · 2' }).tap()
    await expect(companion).toHaveCSS('opacity', '1')
    const flight = await companion.evaluateHandle(friend => {
      const seen = { disappeared: false, flying: false, finished: false }
      const sample = () => {
        if (!friend.isConnected || Number(getComputedStyle(friend).opacity) < 1)
          seen.disappeared = true
        const newcomer = friend
          .closest('.screening-art')
          ?.querySelector('.distant-gull')
        if (newcomer?.getAnimations().some(a => a.id === 'distant-arrival'))
          seen.flying = true
        if (seen.flying && newcomer && !newcomer.getAnimations().length)
          seen.finished = true
        if (!seen.finished) requestAnimationFrame(sample)
      }
      sample()
      return seen
    })
    await third.joinRoom(url, '月白', true)
    await expect(page.getByRole('article', { name: '月白' })).toBeVisible()
    await page.getByRole('button', { name: '聊天', exact: true }).tap()
    await expect(page.locator('.panel-arrival')).toHaveCount(0)
    await expect
      .poll(() => flight.evaluate(f => f))
      .toEqual({
        disappeared: false,
        flying: true,
        finished: true,
      })
    const distant = page.locator('.distant-gull')
    await expect(distant).toHaveCSS('opacity', '1')
    await peer.page
      .getByRole('button', { name: '离开房间', exact: true })
      .click()
    await expect(distant).toHaveCount(0)
    await expect(companion).toHaveCSS('opacity', '1')
  } finally {
    await third.page.close()
    await peer.page.close()
  }
})
