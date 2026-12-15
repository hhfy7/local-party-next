import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'

// P1-03. The landing page joins the room before the route chunk has loaded.
// Observe the actual private grant, without logging credentials or file data.
export async function verifyDelayedOffer(browser, base) {
  const host = await browser.newPage()
  const guest = await browser.newPage()
  const events = []
  const chunk = Promise.withResolvers()
  try {
    await guest.route(/\/RoomPage-[^/]+\.js$/, async route => {
      events.push('blocked RoomPage')
      await chunk.promise
      return route.continue()
    })
    guest.on('websocket', ws =>
      ws.on('framereceived', ({ payload }) => {
        for (const name of [
          'receive_message',
          'receive_transfer_offer',
          'chat_cleared',
        ])
          if (String(payload).includes('"' + name + '"')) events.push(name)
      }),
    )
    await host.goto(base)
    await host.getByPlaceholder('例如: Jack').fill('慢加载房主')
    await host.getByRole('button', { name: '创建并进入' }).click()
    await host.waitForURL('**/room/*')
    await host
      .locator('#hidden-file-input')
      .setInputFiles(
        fileURLToPath(
          new URL('../test-assets/small-video.mp4', import.meta.url),
        ),
      )
    await host.getByRole('button', { name: '确认打开' }).click()
    // Clearing is available only when there is something besides the live card.
    await host.getByRole('textbox', { name: '聊天消息' }).fill('旧消息')
    await host.getByRole('button', { name: '发送消息' }).click()
    await expect(host.getByText('旧消息')).toBeVisible()
    await guest.goto(base)
    await guest.getByRole('button', { name: '加入房间' }).click()
    await guest.getByPlaceholder('5 位房间号或邀请链接').fill(host.url())
    await guest.getByPlaceholder('例如: Jack').fill('慢加载成员')
    await guest.getByRole('button', { name: '进入房间' }).click()
    await expect(host.getByRole('article')).toHaveCount(2)
    await expect.poll(() => events).toContain('blocked RoomPage')
    await host.getByRole('button', { name: '分享影片给成员' }).click()
    await host.getByRole('button', { name: '邀请 1 位成员' }).click()
    await expect.poll(() => events).toContain('receive_transfer_offer')
    await host.getByRole('button', { name: '清空聊天记录' }).click()
    await host
      .getByRole('dialog')
      .getByRole('button', { name: '确定', exact: true })
      .click()
    await expect.poll(() => events).toContain('chat_cleared')
    events.push('release RoomPage')
    chunk.resolve()
    await expect(
      guest.getByRole('button', { name: '接受', exact: true }),
    ).toHaveCount(1)
    await expect(guest.getByText('旧消息')).toHaveCount(0)
    await guest.getByRole('button', { name: '拒绝', exact: true }).click()
    await expect(
      host.getByRole('region', { name: '文件传输' }).getByRole('status'),
    ).toHaveText('分享已被拒绝')
    console.log('P1-03', {
      participants: await host.getByRole('article').count(),
      events,
    })
  } finally {
    chunk.resolve()
    await Promise.all([guest.close(), host.close()])
  }
}
