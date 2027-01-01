import { expect, test } from '@playwright/test'
import { identify, offline, peerPage, serveVideo } from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

test('哔哩哔哩网络：成员晚播十秒仍连续出帧，房主可见追赶，暂停保留进度', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  await offline(page)
  const { url } = await new RoomHelper(page).createRoom('房主用户')
  const guest = await peerPage(browser)
  try {
    // Withhold the first play until the host has already watched 10s.
    // Omit intervening samples, then restore the full real heartbeat stream.
    let start: (() => void) | undefined
    let initialPosition = 0
    let delayed = true
    await guest.routeWebSocket(/\/socket\.io\//, client => {
      const upstream = client.connectToServer()
      upstream.onMessage(raw => {
        if (
          delayed &&
          typeof raw === 'string' &&
          raw.startsWith('42["playback_updated"')
        ) {
          const [, packet] = JSON.parse(raw.slice(2)) as [
            string,
            { kind: string; state: string; timestamp: number },
          ]
          if (packet.kind === 'play') {
            initialPosition = packet.timestamp
            start = () => client.send(raw)
            return
          }
          if (packet.kind === 'heartbeat' && packet.state === 'playing') return
        }
        client.send(raw)
      })
    })
    await serveVideo(page)
    await serveVideo(guest)
    await new RoomHelper(guest).joinRoom(url, '成员甲')
    await identify(page)
    await page.getByRole('button', { name: '放入房间' }).click()
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    const host = page.locator('video')
    const member = guest.locator('video')
    const position = (v: typeof host) =>
      v.evaluate((el: HTMLVideoElement) => el.currentTime)
    await member.evaluate((el: HTMLVideoElement) => {
      el.dataset.seeks = '0'
      el.addEventListener('seeking', () => {
        el.dataset.seeks = String(Number(el.dataset.seeks) + 1)
        el.dataset.seekPosition = String(el.currentTime)
      })
      let previous = 0
      function frame(_now: number, { mediaTime }: VideoFrameCallbackMetadata) {
        if (mediaTime - previous > 0.5) el.dataset.skip = '1'
        previous = mediaTime
        el.requestVideoFrameCallback(frame)
      }
      el.requestVideoFrameCallback(frame)
    })
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await expect
      .poll(() => position(host), { timeout: 15000 })
      .toBeGreaterThan(10)
    const beforePlay = await position(member)
    expect(beforePlay).toBeLessThan(0.2)
    delayed = false
    if (!start) throw Error('没有截获开播指令')
    start()
    await expect.poll(() => position(member)).toBeGreaterThan(0.25)
    // A delayed play keeps the original timestamp. Initial alignment above
    // 250 ms is legitimate, but no subsequent heartbeat should seek.
    const startupSeeks =
      Math.abs(initialPosition - beforePlay) > 0.25 ? '1' : '0'
    await expect(member).toHaveAttribute('data-seeks', startupSeeks)
    if (startupSeeks === '1') {
      const target = Number(await member.getAttribute('data-seek-position'))
      expect(Math.abs(target - initialPosition)).toBeLessThan(0.15)
    }
    await expect(
      page.getByText('成员甲 · 追赶中', { exact: true }),
    ).toBeVisible({ timeout: 16000 })
    expect(await position(member)).toBeGreaterThan(8)
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    await expect(member).toHaveJSProperty('paused', true)
    expect((await position(host)) - (await position(member))).toBeGreaterThan(7)
    await expect(member).toHaveAttribute('data-seeks', startupSeeks)
    expect(await member.getAttribute('data-skip')).toBeNull()
    await host.evaluate((el: HTMLVideoElement) => (el.currentTime = 4))
    await expect(member).toHaveJSProperty('currentTime', 4)
    await expect(
      page.getByText('成员甲 · 追赶中', { exact: true }),
    ).toHaveCount(0)
  } finally {
    await guest.close()
  }
})
