import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test('百条聊天记录下输入不重新计算历史消息，移动桌面共用一个列表', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(
      Intl.DateTimeFormat.prototype,
      'format',
    )!
    let calls = 0
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
      configurable: true,
      get() {
        const format = descriptor.get!.call(this)
        return (...args: unknown[]) => {
          calls++
          return format(...args)
        }
      },
    })
    Object.defineProperty(window, '__messageDateFormats', { get: () => calls })
  })
  await new RoomHelper(page).createRoom('性能测试')
  const chat = page.getByRole('textbox', { name: '聊天消息' })
  await expect(chat).toBeVisible()
  // Seed history without consuming the member's send budget. The final
  // message still goes through the server and must be acknowledged.
  await page.evaluate(async () => {
    const path = '/src/stores/useAppStore.ts'
    const { useAppStore } = await import(path)
    const now = Date.now()
    useAppStore.setState({
      messages: Array.from({ length: 99 }, (_, i) => ({
        type: 'text',
        id: `history-${i}`,
        memberId: 'other',
        username: '伙伴',
        alias: 'B',
        content: `消息 ${i + 1}`,
        timestamp: now - (99 - i) * 1000,
      })),
    })
  })
  await chat.fill('消息 100')
  await chat.press('Enter')
  await expect(chat).toHaveValue('')
  await expect(page.locator('[data-message-id]')).toHaveCount(100)
  await expect(chat).toHaveCount(1)
  const count = () =>
    page.evaluate(() => Reflect.get(window, '__messageDateFormats') as number)
  const before = await count()
  expect(before).toBeGreaterThanOrEqual(100)
  await chat.pressSequentially('abcdefghij')
  expect(await count()).toBe(before)
  const log = page.getByRole('log')
  // Chat decides whether to follow new messages in the original layout's scroll handler.
  await log.evaluate(
    el =>
      new Promise<void>(resolve => {
        el.addEventListener('scroll', () => resolve(), { once: true })
        el.scrollTop = 150
      }),
  )
  await expect.poll(() => log.evaluate(el => el.scrollTop)).toBe(150)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '成员 · 1' }).click()
  await page.getByRole('button', { name: '聊天', exact: true }).click()
  await expect.poll(() => log.evaluate(el => el.scrollTop)).toBe(150)
  await expect(page.locator('[data-message-id]')).toHaveCount(100)
  await expect(chat).toHaveValue('abcdefghij')
})

test('本地视频先显示，后台身份验证完成前不能分享', async ({
  page,
  browser,
}) => {
  await page.addInitScript(() => {
    const NativeWorker = Worker
    window.Worker = class extends NativeWorker {
      override postMessage(message: unknown) {
        setTimeout(() => super.postMessage(message), 1800)
      }
    }
  })
  const { url } = await new RoomHelper(page).createRoom('视频测试')
  const guest = await browser.newPage()
  await new RoomHelper(guest).joinRoom(url, '接收成员', true)
  await page
    .locator('#hidden-file-input')
    .setInputFiles('e2e/test-assets/small-video.mp4')
  await page.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
  await expect(page.locator('video')).toBeVisible()
  await expect
    .poll(() =>
      page.locator('video').evaluate((v: HTMLVideoElement) => v.readyState),
    )
    .toBeGreaterThanOrEqual(1)
  await expect(page.getByText(/^正在验证视频 · /)).toBeVisible()
  const share = page.getByRole('button', { name: /^分享给接收成员 · / })
  await expect(share).toHaveCount(0)
  await expect(share).toBeEnabled({ timeout: 10_000 })
  await guest.close()
})
