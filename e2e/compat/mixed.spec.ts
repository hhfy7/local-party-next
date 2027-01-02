import { directTest as test } from '../fixtures/udp-network'
import { chromium, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { fileSha256, videoSha256 } from '../fixtures/transfer-hash'

const file = 'e2e/test-assets/small-video.mp4'

for (const webkitHost of [true, false]) {
  const direction = webkitHost ? 'WebKit → Chromium' : 'Chromium → WebKit'
  for (const transfer of [false, true]) {
    const scenario = transfer
      ? '@webkit-diagnostics 直传后逐字节校验'
      : '@webkit-core 各自选片后同步播放、暂停和跳转'
    test(`${direction} ${scenario}`, async ({
      page,
      baseURL,
      addLocalStun,
    }) => {
      // Allow the real 45s ICE budget to finish before collecting the failure.
      if (transfer) test.setTimeout(90_000)
      const peer = await chromium.launch({
        channel: 'chromium',
        // The test runner also applies the WebKit launch options to manual launches.
        executablePath:
          process.env.PLAYWRIGHT_CHROMIUM || chromium.executablePath(),
      })
      try {
        const other = await peer.newPage(baseURL ? { baseURL } : {})
        const host = new RoomHelper(webkitHost ? page : other)
        const guest = new RoomHelper(webkitHost ? other : page)
        const { url } = await host.createRoom('房主用户')
        await host.injectVideoFile(file)
        await guest.joinRoom(url, '成员', true)
        if (transfer) {
          await addLocalStun(page)
          await host.shareVideo()
          await guest.acceptTransfer()
        } else await guest.injectVideoFile(file)
        await expect(guest.page.getByText('2/2 可播放')).toBeVisible({
          timeout: transfer ? 60_000 : 10_000,
        })
        if (transfer)
          expect(await videoSha256(guest.page)).toBe(await fileSha256(file))

        const controls = (name: string) =>
          host.page.getByRole('button', { name, exact: true })
        const video = guest.page.locator('video')
        const time = () =>
          video.evaluate((v: HTMLVideoElement) => v.currentTime)
        await controls('播放').click()
        await expect.poll(time).toBeGreaterThan(0.3)
        await controls('暂停').click()
        await expect(video).toHaveJSProperty('paused', true)
        await host.page.locator('video').evaluate((v: HTMLVideoElement) => {
          v.currentTime = 5
        })
        await expect
          .poll(async () => Math.abs((await time()) - 5))
          .toBeLessThan(0.25)
        await expect(video).toHaveJSProperty('paused', true)
      } finally {
        await peer.close()
      }
    })
  }
}
