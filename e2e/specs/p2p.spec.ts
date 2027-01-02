import { expectMinPx } from '../fixtures/layout'
import { directTest } from '../fixtures/udp-network'
import { rtcBrowserArgs } from '../fixtures/rtc-browser.ts'
import {
  chromium,
  test,
  expect,
  type Browser,
  type Page,
} from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { controlRoomConnection, RoomHelper } from '../fixtures/room-helper'
import { sizedVideo, testVideo as videoPath } from '../fixtures/sized-video'
import {
  fileSha256,
  verifyDownload,
  verifySavedFile,
  videoSha256,
} from '../fixtures/transfer-hash'

const original = readFileSync(videoPath)
const expectedHash = createHash('sha256').update(original).digest('hex')

async function withRoom(
  browser: Browser,
  mobile: boolean,
  run: (host: RoomHelper, guest: RoomHelper) => Promise<void>,
) {
  const viewport = mobile
    ? { width: 390, height: 844 }
    : { width: 1280, height: 800 }
  const options = { viewport, hasTouch: mobile }
  const [first, second] = await Promise.all([
    browser.newContext(options),
    browser.newContext(options),
  ])
  try {
    const [hostPage, guestPage] = await Promise.all([
      first.newPage(),
      second.newPage(),
    ])
    const host = new RoomHelper(hostPage)
    const guest = new RoomHelper(guestPage)
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(videoPath)
    await guest.joinRoom(url, '成员', true)
    await expect(
      guest.page.getByRole('button', { name: '邀请朋友' }),
    ).toBeVisible()
    await run(host, guest)
  } finally {
    await Promise.all([first.close(), second.close()])
  }
}

test('P2P 双人分享核对昵称和大小，第三人加入时恢复选人，仅剩一人可收也要确认 @files', async ({
  browser,
}) => {
  const host = new RoomHelper(
    await browser.newPage({
      viewport: { width: 320, height: 568 },
      hasTouch: true,
    }),
  )
  const guest = await RoomHelper.open(browser)
  const third = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(videoPath)
    const username = '小林今天在家一起看电影呀'
    await guest.joinRoom(url, username)
    const quick = host.page.getByRole('button', {
      name: new RegExp('^分享给' + username + ' · [0-9.]+ KB$'),
    })
    await expect(quick).toBeInViewport({ ratio: 1 })
    expectMinPx((await quick.boundingBox())!.height, 44)
    expect(await quick.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    )
    await third.joinRoom(url, '小安')
    await expect(quick).toHaveCount(0)
    await third.injectVideoFile(videoPath)
    await expect(third.page.getByText('2/3 可播放')).toBeVisible()
    await host.openSharePicker()
    const picker = host.page.getByRole('dialog', { name: '分享影片' })
    await expect(picker.getByRole('checkbox')).toHaveCount(1)
    await expect(picker.getByLabel('邀请 ' + username)).not.toBeChecked()
    await expect(
      picker.getByRole('button', { name: '邀请 0 位成员' }),
    ).toBeDisabled()
    await host.page.keyboard.press('Escape')
    await third.page.getByRole('button', { name: '离开房间' }).click()
    await quick.tap()
    await expect(picker).toHaveCount(0)
    await expect(quick).toHaveCount(0)
    await expect(
      guest.page.getByRole('button', { name: '接受', exact: true }),
    ).toBeVisible()
    await expect(guest.page.locator('video')).toHaveCount(0)
    await expect(
      host.page.getByRole('status').filter({ hasText: '等待对方接受' }),
    ).toBeVisible()
    await guest.page.getByRole('button', { name: '拒绝', exact: true }).click()
    await expect(quick).toBeVisible()
  } finally {
    await Promise.all([host, guest, third].map(room => room.page.close()))
  }
})

test('P2P 浏览器拒绝错误候选后，后续有效地址仍能完成直传 @ice', async ({
  browser,
}) => {
  const [host, guest] = await RoomHelper.openPair(browser)
  try {
    // Inject a malformed candidate ahead of the real one on the same socket.
    let injected = false
    await guest.page.routeWebSocket(/socket\.io/, client => {
      const server = client.connectToServer()
      server.onMessage(data => {
        if (
          !injected &&
          typeof data === 'string' &&
          data.includes('"ice_candidate"')
        ) {
          const invalid = data.replace(
            /"candidate":"candidate:[^"]+"/,
            '"candidate":"invalid"',
          )
          if (invalid !== data) {
            injected = true
            client.send(invalid)
          }
        }
        client.send(data)
      })
    })
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(videoPath)
    await guest.joinRoom(url, '成员', true)
    await guest.page.evaluate(() => {
      const add = RTCPeerConnection.prototype.addIceCandidate
      RTCPeerConnection.prototype.addIceCandidate = async function (candidate) {
        try {
          await Reflect.apply(add, this, [candidate])
        } catch (error) {
          if (candidate?.candidate === 'invalid')
            document.body.dataset.rejected = 'yes'
          throw error
        }
      }
    })
    await host.shareVideo()
    await guest.acceptTransfer()
    await expect(guest.page.locator('body')).toHaveAttribute(
      'data-rejected',
      'yes',
    )
    await expect(host.page.getByText('2/2 可播放')).toBeVisible({
      timeout: 15000,
    })
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
  }
})

test('P2P 首轮候选丢失后自动重启 ICE，同一笔分享完成 @ice', async ({
  browser,
}) => {
  test.setTimeout(80_000)
  const [host, guest] = await RoomHelper.openPair(browser)
  try {
    const rounds: number[] = []
    for (const { page } of [host, guest]) {
      await page.routeWebSocket(/socket\.io/, client => {
        const server = client.connectToServer()
        server.onMessage(data => {
          const message = String(data)
          if (
            message.includes('"ice_candidate"') &&
            message.includes('"round":0')
          )
            return
          if (
            message.includes('"transfer_description"') &&
            message.includes('"type":"offer"')
          )
            rounds.push(Number(message.match(/"round":(\d+)/)?.[1]))
          client.send(data)
        })
      })
    }
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(videoPath)
    await guest.joinRoom(url, '成员', true)
    await host.shareVideo()
    await guest.acceptTransfer()
    await expect(host.page.getByText('2/2 可播放')).toBeVisible({
      timeout: 50_000,
    })
    expect(rounds).toEqual([0, 1])
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
  }
})

for (const winningRound of [1, 2]) {
  test(`P2P 最后两次尝试重叠，仅第 ${winningRound} 次重试能连通，双方仍共用一张卡和一个文件通道 @ice`, async ({
    browser,
  }) => {
    test.setTimeout(75_000)
    const [host, guest] = await RoomHelper.openPair(browser)
    const offers: number[] = []
    try {
      for (const { page } of [host, guest]) {
        await page.addInitScript(() => {
          const Peer = window.RTCPeerConnection
          const peers: RTCPeerConnection[] = []
          const stats = { select: 0, ready: 0, bytes: 0 }
          window.RTCPeerConnection = class extends Peer {
            constructor() {
              super({ iceServers: [] })
              peers.push(this)
            }
          }
          const send = RTCDataChannel.prototype.send
          RTCDataChannel.prototype.send = function (
            this: RTCDataChannel,
            data: unknown,
          ) {
            if (data === 'select' || data === 'ready') stats[data]++
            if (data instanceof ArrayBuffer) stats.bytes += data.byteLength
            return Reflect.apply(send, this, [data])
          }
          Object.assign(window, {
            transferCounts: () => ({
              ...stats,
              peers: peers.length,
              closed: peers.filter(p => p.signalingState === 'closed').length,
            }),
          })
        })
        await page.routeWebSocket(/socket\.io/, client => {
          const server = client.connectToServer()
          const held: (() => void)[] = []
          server.onMessage(data => {
            const message = String(data)
            const round = Number(message.match(/"round":(\d+)/)?.[1])
            if (message.includes('"ice_candidate"')) {
              // Drop first-round addresses, but let both peers finish gathering.
              if (round === 0 && message.includes('"candidate":""')) {
                client.send(data)
                return
              }
              if (round !== winningRound) return
              if (round === 1) {
                held.push(() => client.send(data))
                return
              }
            }
            client.send(data)
            if (!message.includes('"transfer_description"')) return
            if (message.includes('"type":"offer"')) {
              offers.push(round)
              if (round === 2) expect(message).toContain('"overlap":true')
            }
            if (round === 2)
              for (const release of held.splice(0)) setTimeout(release, 200)
          })
        })
      }
      const { url } = await host.createRoom('房主用户')
      await host.injectVideoFile(videoPath)
      await guest.joinRoom(url, '成员', true)
      await host.shareVideo()
      await guest.acceptTransfer()
      for (const { page } of [host, guest]) {
        const card = page.getByRole('region', { name: '文件传输' })
        await expect(card.getByRole('status')).toHaveText('正在连接对方')
        await expect(
          card.getByRole('button', { name: '取消传输' }),
        ).toBeVisible()
      }
      await expect(host.page.getByText('正在尝试其他连接方式')).toBeVisible({
        timeout: 28_000,
      })
      await expect(host.page.getByText('2/2 可播放')).toBeVisible({
        timeout: 38_000,
      })
      expect(offers).toEqual([0, 1, 2])
      for (const { page } of [host, guest]) {
        const card = page.getByRole('region', { name: '文件传输' })
        await expect(card).toHaveCount(1)
        await expect(card.getByRole('status')).toHaveText('视频传输完成')
        const sending = page === host.page
        await expect
          .poll(() =>
            page.evaluate(() => Reflect.get(window, 'transferCounts')()),
          )
          .toEqual({
            select: sending ? 1 : 0,
            ready: sending ? 0 : 1,
            bytes: sending ? readFileSync(videoPath).length : 0,
            peers: 2,
            closed: 2,
          })
      }
    } finally {
      await Promise.all([host.page.close(), guest.page.close()])
    }
  })
}

// Hold only numeric write acknowledgements. The real 4 MiB send window
// stops the 8 MiB file partway through, without depending on machine speed.
async function holdWriteAcks(page: Page) {
  const gate = await page.evaluateHandle(() => {
    const send = RTCDataChannel.prototype.send
    const held: { channel: RTCDataChannel; bytes: string }[] = []
    RTCDataChannel.prototype.send = function (
      this: RTCDataChannel,
      data: unknown,
    ) {
      if (typeof data === 'string' && /^\d+$/.test(data)) {
        held.push({ channel: this, bytes: data })
        return
      }
      return Reflect.apply(send, this, [data])
    }
    return {
      count: () => held.length,
      state: () => held[0]?.channel.readyState,
      release() {
        RTCDataChannel.prototype.send = send
        for (const { channel, bytes } of held.splice(0))
          Reflect.apply(send, channel, [bytes])
      },
    }
  })
  return {
    started: () =>
      expect
        .poll(() => gate.evaluate(g => g.count()), { timeout: 20_000 })
        .toBeGreaterThan(0),
    closed: () =>
      expect.poll(() => gate.evaluate(g => g.state())).toBe('closed'),
    release: () => gate.evaluate(g => g.release()),
  }
}

test('P2P 传输中双方同时断开房间连接，原页重连后只发送一份文件 @ice', async ({
  browser,
}) => {
  test.setTimeout(70_000)
  const { path, size, cleanup } = await sizedVideo(8)
  const [host, guest] = await RoomHelper.openPair(browser)
  const peers = [host, guest]
  const connections = await Promise.all(
    peers.map(p => controlRoomConnection(p.page)),
  )
  try {
    const { url } = await host.createRoom('房主')
    await host.injectVideoFile(path)
    await guest.joinRoom(url, '成员', true)
    const writes = await holdWriteAcks(guest.page)
    const wire = await host.page.evaluateHandle(() => {
      const send = RTCDataChannel.prototype.send
      const channels = new Set<RTCDataChannel>()
      let bytes = 0
      RTCDataChannel.prototype.send = function (
        this: RTCDataChannel,
        data: unknown,
      ) {
        const result = Reflect.apply(send, this, [data])
        if (data instanceof ArrayBuffer) {
          channels.add(this)
          bytes += data.byteLength
        }
        return result
      }
      return () => ({ bytes, channels: channels.size })
    })
    await host.shareVideo()
    await guest.acceptTransfer()
    await writes.started()
    const cards = peers.map(p =>
      p.page.getByRole('region', { name: '文件传输' }),
    )
    const id = await cards[0]!.getAttribute('data-message-id')
    expect(id).toBeTruthy()
    await Promise.all(connections.map(c => c.disconnect()))
    await Promise.all(
      cards.map(card =>
        expect(card.getByRole('status')).toHaveText('等待重新连接房间'),
      ),
    )
    for (const c of connections) c.resume()
    await Promise.all(
      cards.map((card, index) =>
        expect(card.getByRole('status')).toHaveText(
          index === 0 ? '正在发送' : '正在接收',
          { timeout: 8000 },
        ),
      ),
    )
    await writes.release()
    await expect(host.page.getByText('2/2 可播放')).toBeVisible({
      timeout: 25_000,
    })
    for (const card of cards) {
      await expect(card).toHaveCount(1)
      await expect(card).toHaveAttribute('data-message-id', id!)
      await expect(card.getByRole('status')).toHaveText('视频传输完成')
    }
    expect(await wire.evaluate(read => read())).toEqual({
      bytes: size,
      channels: 1,
    })
    expect(await videoSha256(guest.page)).toBe(await fileSha256(path))
  } finally {
    for (const c of connections) c.resume()
    await Promise.all(peers.map(p => p.page.close()))
    await cleanup()
  }
})

test('P2P 接收中新标签接管，旧传输结束且另一成员继续收完 @files', async ({
  browser,
}) => {
  test.setTimeout(75_000)
  const { path, cleanup } = await sizedVideo(8)
  const [host, other] = await RoomHelper.openPair(browser)
  const context = await browser.newContext()
  const guest = new RoomHelper(await context.newPage())
  try {
    const { url } = await host.createRoom('房主')
    await host.injectVideoFile(path)
    await guest.joinRoom(url, '小林', true)
    await other.joinRoom(url, '阿禾', true)
    const first = await holdWriteAcks(guest.page)
    const second = await holdWriteAcks(other.page)
    await host.openSharePicker()
    const picker = host.page.getByRole('dialog', { name: '分享影片' })
    for (const name of ['小林', '阿禾'])
      await picker.getByLabel('邀请 ' + name).check()
    await picker.getByRole('button', { name: '邀请 2 位成员' }).click()
    await Promise.all([guest.acceptTransfer(), other.acceptTransfer()])
    await Promise.all([first.started(), second.started()])

    const next = await context.newPage()
    await next.goto(url)
    await expect(guest.page).toHaveURL(/\/$/)
    await expect(next.getByRole('button', { name: '邀请朋友' })).toBeVisible()
    for (const page of [host.page, next]) {
      const card = page.getByRole('region', { name: /文件传输，分享给 小林/ })
      await expect(card.getByRole('status')).toHaveText('传输失败')
      await expect(card.getByRole('button', { name: '接受' })).toHaveCount(0)
    }
    await first.closed()
    await second.release()
    await expect(host.page.getByText('2/3 可播放')).toBeVisible({
      timeout: 25_000,
    })
    await expect(
      host.page
        .getByRole('region', { name: /文件传输，分享给 阿禾/ })
        .getByRole('status'),
    ).toHaveText('视频传输完成')
    const hash = await fileSha256(path)
    expect(await videoSha256(other.page)).toBe(hash)
    await expect(next.locator('video')).toHaveCount(0)
    await expect(guest.page.locator('video')).toHaveCount(0)

    const cards = host.page.getByRole('region', {
      name: /文件传输，分享给 小林/,
    })
    await cards.getByRole('button', { name: '重新分享当前视频' }).click()
    await new RoomHelper(next).acceptTransfer()
    await expect(host.page.getByText('3/3 可播放')).toBeVisible({
      timeout: 25_000,
    })
    await expect(cards.getByRole('status')).toHaveText([
      '传输失败',
      '视频传输完成',
    ])
    expect(await videoSha256(next)).toBe(hash)
  } finally {
    await Promise.all([host.page.close(), other.page.close(), context.close()])
    await cleanup()
  }
})

for (const interruption of ['房主的房间网络', '成员的房间网络', '接收端 ICE']) {
  test(`P2P 传输中${interruption}中断后原页面重连，保留进度并通过文件校验 @ice`, async ({
    browser,
  }) => {
    test.setTimeout(70_000)
    const { path, cleanup } = await sizedVideo(8)
    const [host, guest] = await RoomHelper.openPair(browser)
    const interrupted = interruption === '房主的房间网络' ? host : guest
    const other = interrupted === host ? guest : host
    const connection =
      interruption === '接收端 ICE'
        ? undefined
        : await controlRoomConnection(interrupted.page)
    try {
      let restarts = 0
      if (!connection) {
        interrupted.page.on('websocket', socket => {
          socket.on('framereceived', ({ payload }) => {
            if (
              String(payload).includes('"transfer_description"') &&
              String(payload).includes('"round":1')
            )
              restarts++
          })
        })
      }
      const { url } = await host.createRoom('房主用户')
      await host.injectVideoFile(path)
      await guest.joinRoom(url, '成员', true)
      if (!connection) {
        await guest.page.evaluate(() => {
          const Peer = window.RTCPeerConnection
          window.RTCPeerConnection = class extends Peer {
            constructor(configuration?: RTCConfiguration) {
              super(configuration)
              Object.assign(window, {
                failIce: () => {
                  // Only inject the failure notification. The ensuing restart is real.
                  Object.defineProperty(this, 'iceConnectionState', {
                    configurable: true,
                    value: 'failed',
                  })
                  this.dispatchEvent(new Event('iceconnectionstatechange'))
                  Reflect.deleteProperty(this, 'iceConnectionState')
                },
              })
            }
          }
        })
      }
      const writes = await holdWriteAcks(guest.page)
      await host.shareVideo()
      await guest.acceptTransfer()
      await writes.started()
      if (!connection) {
        await guest.page.evaluate(() => Reflect.get(window, 'failIce')())
        await expect.poll(() => restarts).toBe(1)
      } else {
        await connection.disconnect()
        await expect(other.page.getByText('等待重新连接房间')).toBeVisible()
        connection.resume()
        await expect(
          other.page
            .getByRole('region', { name: '文件传输' })
            .getByRole('status'),
        ).toHaveText(other === host ? '正在发送' : '正在接收', {
          timeout: 8_000,
        })
      }
      await writes.release()
      await expect(host.page.getByText('2/2 可播放')).toBeVisible({
        timeout: 25_000,
      })
      await expect(
        guest.page.getByRole('region', { name: '文件传输' }),
      ).toHaveCount(1)
    } finally {
      connection?.resume()
      await Promise.all([host.page.close(), guest.page.close()])
      await cleanup()
    }
  })
}

test('P2P 双方没有可用候选时提示建连停滞，失败后可复制详情并重新直传 @ice', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  await withRoom(browser, false, async (host, guest) => {
    const pages = [host.page, guest.page]
    for (const page of pages) {
      // Both connections of the first share must lack any usable paths.
      await page.evaluate(() => {
        const Peer = window.RTCPeerConnection
        let blocked = 0
        window.RTCPeerConnection = class extends Peer {
          constructor() {
            super({ iceServers: [], iceTransportPolicy: 'relay' })
            if (++blocked === 2) window.RTCPeerConnection = Peer
          }
        }
      })
    }
    await host.shareVideo()
    await guest.acceptTransfer()
    const cards = pages.map(page =>
      page.getByRole('region', { name: '文件传输' }).first(),
    )
    for (const card of cards) {
      await expect(card.getByText(/已等待至少 15 秒/)).toBeVisible({
        timeout: 25_000,
      })
      await expect(card.getByRole('button', { name: '取消传输' })).toBeVisible()
    }
    const logIds = new Set<string>()
    for (const card of cards) {
      await expect(
        card.getByText(/两台设备暂时无法直连，视频还没开始传/),
      ).toBeVisible({
        timeout: 40_000,
      })
      await expect(card.getByRole('button', { name: '复制详情' })).toBeVisible()
      const toggle = card.getByRole('button', { name: '传输详情' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.click()
      await expect(toggle).toBeFocused()
      await expect(card).toContainText(
        '服务端转发 offer 是 / answer 是 · ICE 发送端 0 / 接收端 0',
      )
      await expect(card).toContainText(/建立直连超时。(发送|接收)端还没找到/)
      await expect(card).toContainText('重试 2 次（末轮重叠连接）')
      await expect(card).toContainText(/发送端 · 第 2 次重试 · ICE/)
      await expect(card).toContainText(/接收端 · 第 2 次重试 · ICE/)
      const id = (await card.innerText()).match(/任务编号 [0-9a-f]{20}/)
      expect(id).not.toBeNull()
      logIds.add(id![0])
    }
    expect(logIds.size).toBe(1)
    await expect(guest.page.locator('video')).toHaveCount(0)
    await cards[0]!.getByRole('button', { name: '重新分享当前视频' }).click()
    await guest.acceptTransfer()
    await expect(host.page.getByText('2/2 可播放')).toBeVisible({
      timeout: 50_000,
    })
  })
})

test('P2P 房间先收到成功卡，接收确认迟到时仍只交付一次 @files', async ({
  browser,
}) => {
  test.setTimeout(75_000)
  const [host, guest] = await RoomHelper.openPair(browser)
  try {
    let release: (() => void) | undefined
    await guest.page.routeWebSocket(/socket\.io/, socket => {
      const server = socket.connectToServer()
      server.onMessage(data => {
        if (String(data).includes('"transfer_ended"'))
          release = () => socket.send(data)
        else socket.send(data)
      })
    })
    const { url } = await host.createRoom('房主')
    await host.injectVideoFile(videoPath)
    await guest.joinRoom(url, '成员', true)
    await host.shareVideo()
    await guest.acceptTransfer()
    const status = guest.page
      .getByRole('region', { name: '文件传输' })
      .getByRole('status')
    await expect.poll(() => !!release, { timeout: 50_000 }).toBe(true)
    await expect(status).toHaveText('文件已校验，等待房间确认', {
      timeout: 12_000,
    })
    await expect(guest.page.locator('video')).toHaveCount(0)
    release!()
    release!()
    await expect(status).toHaveText('视频传输完成')
    await expect(guest.page.locator('video')).toHaveCount(1)
    await expect(host.page.getByText('2/2 可播放')).toBeVisible()
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
  }
})

test.describe('P2P 房主向成员分享视频 @files', () => {
  // 实际 ICE 协商最多等待 45 秒，还要给文件传输和播放断言留出时间。
  test.describe.configure({ timeout: 90_000 })
  for (const mobile of [false, true]) {
    test(
      (mobile ? '手机布局' : '@release @quick 桌面布局') +
        '：从邀请到字节一致的文件，再同步播放',
      async ({ browser }) => {
        await withRoom(browser, mobile, async (host, guest) => {
          await expect(
            guest.page.getByRole('button', { name: /^分享(影片给成员|给)/ }),
          ).toHaveCount(0)
          const hostVideo = host.page.locator('video')
          if (mobile)
            await hostVideo.evaluate((element: HTMLVideoElement) =>
              element.play(),
            )
          await host.shareVideo()
          if (mobile) {
            await host.page.setViewportSize({ width: 390, height: 420 })
            await expect(
              host.page.getByRole('textbox', { name: '聊天消息' }),
            ).toBeInViewport({ ratio: 1 })
            await expect(
              host.page.getByRole('button', { name: '取消传输' }),
            ).toBeInViewport()
            await host.page.setViewportSize({ width: 320, height: 270 })
            await expect(
              host.page.getByRole('textbox', { name: '聊天消息' }),
            ).toBeInViewport({ ratio: 1 })
            await expect(
              host.page.getByRole('button', { name: '取消传输' }),
            ).toBeInViewport({ ratio: 1 })
            await host.page.setViewportSize({ width: 390, height: 844 })
          }
          if (mobile)
            await guest.page
              .getByRole('button', { name: /查看视频分享/ })
              .click()
          const invite = guest.page
            .getByRole('log')
            .getByRole('region', { name: '文件传输' })
          await expect(invite).toContainText('small-video.mp4')
          await guest.acceptTransfer()
          const video = guest.page.locator('video')
          await expect(video).toHaveAttribute('src', /^blob:/, {
            timeout: 60_000,
          })
          const hash = await videoSha256(guest.page)
          expect(hash).toBe(expectedHash)
          await expect(
            host.page
              .getByRole('region', { name: '文件传输' })
              .getByRole('status'),
          ).toHaveText('视频传输完成')
          if (!mobile) {
            for (const [participant, metric] of [
              [host, '新增确认'],
              [guest, '写入耗时'],
            ] as const) {
              const card = participant.page.getByRole('region', {
                name: '文件传输',
              })
              const details = card.getByRole('button', { name: '传输详情' })
              await expect(details).toHaveAttribute('aria-expanded', 'false')
              await details.click()
              await expect(card).toContainText('屏幕常亮 · ')
              await expect(card).toContainText(metric)
              await details.click()
            }
          }
          if (!mobile)
            await hostVideo.evaluate((element: HTMLVideoElement) =>
              element.play(),
            )
          await expect(video).toHaveJSProperty('paused', false)
          await expect
            .poll(async () => {
              const [hostTime, guestTime] = await Promise.all([
                hostVideo.evaluate((el: HTMLVideoElement) => el.currentTime),
                video.evaluate((el: HTMLVideoElement) => el.currentTime),
              ])
              return Math.abs(hostTime - guestTime)
            })
            .toBeLessThan(2)
        })
      },
    )
  }
  directTest('@webkit-diagnostics P1-08 成员刷新后重新接收，首次定位结束恢复可播放人数', async ({
    browser,
    addLocalStun,
  }) => {
    await withRoom(browser, false, async (host, guest) => {
      const hostVideo = host.page.locator('video')
      const guestVideo = guest.page.locator('video')
      const count = host.page.getByText('2/2 可播放', { exact: true })
      await addLocalStun(host.page, guest.page)
      await host.shareVideo()
      await guest.acceptTransfer()
      await expect(count).toBeVisible({ timeout: 60000 })
      await hostVideo.evaluate((video: HTMLVideoElement) => {
        video.currentTime = 5
      })
      await expect(guestVideo).toHaveJSProperty('currentTime', 5)
      await guest.page.reload()
      await addLocalStun(guest.page)
      await expect(
        host.page.getByText('1/2 可播放', { exact: true }),
      ).toBeVisible()
      await host.shareVideo()
      await guest.acceptTransfer()
      await expect(guestVideo).toHaveJSProperty('currentTime', 5, {
        timeout: 60000,
      })
      await expect(guestVideo).toHaveJSProperty('seeking', false)
      await expect(count).toBeVisible()
      await expect(
        guest.page.getByText('2/2 可播放', { exact: true }),
      ).toBeVisible()
      await hostVideo.evaluate((video: HTMLVideoElement) => video.play())
      await expect(guestVideo).toHaveJSProperty('paused', false)
    })
  })
  test('P2-03 同一位置拒绝后重发，键盘与点击均定位最新活动卡，进度不变', async ({
    browser,
  }) => {
    await withRoom(browser, false, async (host, guest) => {
      const cards = host.page
        .getByRole('log')
        .getByRole('region', { name: /文件传输.*成员.*\d{2}:\d{2}:\d{2}/ })
      await host.shareVideo()
      await guest.page
        .getByRole('button', { name: '拒绝', exact: true })
        .click()
      await expect(cards.getByRole('status')).toHaveText('分享已被拒绝')
      await host.shareVideo()
      await expect(cards).toHaveCount(2)
      const marker = host.page.getByRole('button', { name: /查看分享.*成员/ })
      await expect(marker).toHaveCount(1)
      await expect(marker).toHaveAttribute(
        'aria-controls',
        String(await cards.last().getAttribute('id')),
      )
      const position = await host.page
        .locator('video')
        .evaluate((video: HTMLVideoElement) => video.currentTime)
      for (const keyboard of [true, false]) {
        await host.page.getByRole('button', { name: '收起房间侧栏' }).click()
        if (keyboard) await marker.press('Enter')
        else await marker.click()
        await expect(cards.last()).toBeFocused()
        await expect(cards.last()).toBeInViewport()
        await expect(
          cards.last().getByRole('button', { name: '取消传输' }),
        ).toBeVisible()
        await expect(host.page.locator('video')).toHaveJSProperty(
          'currentTime',
          position,
        )
      }
      await guest.page
        .getByRole('button', { name: '拒绝', exact: true })
        .click()
    })
  })
  test('拒绝、取消和重试独立留在聊天，标记可打开卡片并保持播放位置', async ({
    browser,
  }) => {
    await withRoom(browser, false, async (host, guest) => {
      const history = host.page
        .getByRole('log')
        .getByRole('region', { name: '文件传输' })
      const invitations = guest.page
        .getByRole('log')
        .getByRole('region', { name: '文件传输' })
      await guest.page.getByRole('button', { name: '收起房间侧栏' }).click()
      await host.shareVideo()
      await invitations.getByRole('button', { name: '拒绝' }).click()
      await expect(history.getByRole('status')).toHaveText('分享已被拒绝')
      const video = host.page.locator('video')
      await video.evaluate((v: HTMLVideoElement) => {
        v.currentTime = Math.min(3, v.duration / 2)
      })
      const before = await video.evaluate(
        (v: HTMLVideoElement) => v.currentTime,
      )
      await host.page.getByRole('button', { name: '收起房间侧栏' }).click()
      await host.page.getByRole('button', { name: /查看分享/ }).click()
      await expect(history).toBeFocused()
      expect(await video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBe(
        before,
      )
      await host.shareVideo()
      await host.page.getByRole('button', { name: '清空聊天记录' }).click()
      const dialog = host.page.getByRole('dialog', { name: '清空聊天记录？' })
      await expect(dialog).toHaveAccessibleDescription(/进行中的分享会保留/)
      await dialog.getByRole('button', { name: '确定' }).click()
      await expect(invitations).toHaveCount(1)
      await history.getByRole('button', { name: '取消传输' }).click()
      await expect(invitations.last().getByRole('status')).toHaveText(
        '分享已取消',
      )
      await expect(
        invitations.getByRole('button', { name: '接受' }),
      ).toHaveCount(0)
      await host.shareVideo()
      await guest.acceptTransfer()
      await expect(guest.page.locator('video')).toHaveAttribute(
        'src',
        /^blob:/,
        { timeout: 60_000 },
      )
    })
  })
})

const sizes = [128, 129, 130, 132, 256, 516]
if (process.env.P2P_LARGE === '1') sizes.push(1024, 4096)
for (const mib of sizes) {
  test(`P2P ${mib}MiB 文件完整校验及存储边界，换片后释放 @files${mib > 516 ? ' @large' : ''}`, async ({
    browser,
  }) => {
    const budget = mib > 516 ? 15 * 60_000 : 240_000
    test.setTimeout(budget)
    const { path, size, cleanup } = await sizedVideo(mib, mib === 4096 ? 1 : 0)
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true }
    const host = await browser.newPage(mib === 256 ? phone : {})
    // Private Chromium contexts have a smaller quota. Use a regular temporary
    // profile for the multi-GiB cases, so OPFS is actually backed by disk.
    const profile =
      mib > 516
        ? await chromium.launchPersistentContext('', {
            args: rtcBrowserArgs,
            channel: 'chromium',
          })
        : await browser.newContext(mib === 129 ? phone : {})
    const guest = await profile.newPage()
    try {
      if (mib === 132)
        await guest.addInitScript(() => {
          Object.defineProperty(navigator.storage, 'estimate', {
            value: async () => ({ quota: 1024, usage: 0 }),
          })
        })
      if (mib === 130)
        await guest.addInitScript(() => {
          let requests = 0
          Object.defineProperty(window, 'showSaveFilePicker', {
            value: async () => {
              if (++requests === 2)
                throw new DOMException('Denied', 'NotAllowedError')
              if (requests === 1)
                throw new DOMException('Cancelled', 'AbortError')
              return (await navigator.storage.getDirectory()).getFileHandle(
                'chosen.mp4',
                { create: true },
              )
            },
          })
        })
      // Without a file picker, a failed storage probe must end the offer on both sides.
      if (mib === 129 || mib === 256)
        await guest.addInitScript(() => {
          Object.defineProperty(window, 'showSaveFilePicker', {
            value: undefined,
          })
        })
      if (mib === 129)
        await guest.addInitScript(() => {
          Object.defineProperty(navigator.storage, 'getDirectory', {
            value: undefined,
          })
          const add = IDBObjectStore.prototype.add
          IDBObjectStore.prototype.add = function (value, key) {
            if (
              this.name === 'blocks' &&
              value instanceof Blob &&
              ((value.size === 1 && !sessionStorage.probeTested) ||
                (value.size > 1 && !sessionStorage.quotaTested))
            ) {
              sessionStorage[value.size === 1 ? 'probeTested' : 'quotaTested'] =
                '1'
              throw new DOMException('Storage full', 'QuotaExceededError')
            }
            return add.call(this, value, key)
          }
        })
      const room = new RoomHelper(host)
      const member = new RoomHelper(guest)
      const { url } = await room.createRoom('房主用户')
      await member.joinRoom(url, '成员', true)
      await room.injectVideoFile(path, mib > 516 ? 120_000 : 10_000)
      await room.shareVideo()
      if (mib === 132) {
        const card = guest.getByRole('region', { name: '文件传输' })
        await expect(card).toContainText('浏览器估计可用 1 KB')
        await expect(
          card.getByRole('button', { name: '接受', exact: true }),
        ).toBeEnabled()
      }

      if (mib === 129)
        await guest.getByRole('button', { name: /查看视频分享/ }).tap()
      if (mib === 130) {
        const choose = guest.getByRole('button', { name: '选择保存位置并接收' })
        await choose.click()
        await expect(
          guest
            .getByRole('status', { name: '' })
            .filter({ hasText: '收到视频分享' }),
        ).toBeVisible()
        await choose.click()
        await expect(guest.getByRole('alert')).toContainText('NotAllowedError')
        await choose.click()
      } else await member.acceptTransfer()
      if (mib === 129) {
        for (const stage of ['准备存储', '传输']) {
          await Promise.all(
            [guest, host].map(async peer => {
              const card = peer.getByRole('region', { name: '文件传输' }).last()
              await expect(card).toContainText('临时存储空间不足')
              await card.getByText('传输详情').click()
              await expect(card).toContainText(
                `接收端 · ${stage} · 已确认 0 / ${size} B`,
              )
              await expect(card).toContainText('接收端版本')
            }),
          )
          await host
            .getByRole('button', { name: '重新分享当前视频' })
            .last()
            .click()
          await member.acceptTransfer()
        }
      }
      const status = guest
        .getByRole('region', { name: '文件传输' })
        .last()
        .getByRole('status')
      if (mib > 516) {
        const cdp = await guest.context().newCDPSession(guest)
        let peak = 0
        const baseline = (await cdp.send('Runtime.getHeapUsage'))
          .backingStorageSize
        await expect
          .poll(
            async () => {
              const sample = await cdp.send('Runtime.getHeapUsage')
              peak = Math.max(peak, sample.backingStorageSize)
              const label = await status.textContent()
              if (label === '传输失败' || label === '分享已取消')
                throw new Error(
                  await status.locator('xpath=ancestor::section').innerText(),
                )
              return label
            },
            { timeout: budget - 30_000, intervals: [1000] },
          )
          .toBe('视频传输完成')
        console.log('接收端 Chromium backingStorageSize (B)', {
          size,
          baseline,
          peak,
        })
        await cdp.detach()
      } else
        await expect(status).toHaveText('视频传输完成', {
          timeout: budget - 30_000,
        })
      await expect(guest.locator('video')).toBeVisible()
      const stored = () =>
        guest.evaluate(async () => {
          if (!navigator.storage.getDirectory) {
            return new Promise<number[]>((resolve, reject) => {
              const open = indexedDB.open('local-party-resume')
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const db = open.result
                const request = db
                  .transaction('blocks')
                  .objectStore('blocks')
                  .getAll()
                request.onerror = () => reject(request.error)
                request.onsuccess = () => {
                  const data = request.result as Blob[]
                  resolve(
                    data.length
                      ? [data.reduce((sum, part) => sum + part.size, 0)]
                      : [],
                  )
                }
                db.close()
              }
            })
          }
          const root = await navigator.storage.getDirectory()
          let dir: FileSystemDirectoryHandle
          try {
            dir = await root.getDirectoryHandle('local-party-transfers')
          } catch (error) {
            if (error instanceof DOMException && error.name === 'NotFoundError')
              return []
            throw error
          }
          const sizes: number[] = []
          for await (const handle of dir.values()) {
            if (handle.kind === 'file')
              sizes.push((await handle.getFile()).size)
          }
          return sizes
        })
      expect(await stored()).toEqual(mib === 128 || mib === 130 ? [] : [size])
      const receivedSize = await guest
        .locator('video')
        .evaluate(async (video: HTMLVideoElement) => {
          const response = await fetch(video.src, {
            headers: { Range: 'bytes=0-0' },
          })
          await response.arrayBuffer()
          return Number(
            response.headers.get('content-range')?.split('/').at(-1),
          )
        })
      // OPFS receiver hands over a File only after full SHA-256 and server completion.
      expect(receivedSize).toBe(size)
      if (mib === 256) {
        const downloading = guest.waitForEvent('download')
        await guest.getByRole('button', { name: '保存视频' }).click()
        await verifyDownload(path, await downloading)
        // The download URL keeps its source alive for this document's lifetime.
        await guest.reload()
        await expect(
          guest.getByRole('button', { name: '邀请朋友' }),
        ).toBeVisible()
      }
      if (mib === 132) {
        // P1-06: the player keeps the per-file writer lease and prevents
        // orphan collection. Changing the movie must release both leases.
        const locks = () =>
          guest.evaluate(async () =>
            (await navigator.locks.query()).held?.filter(lock =>
              lock.name?.startsWith('local-party-transfer:'),
            ),
          )
        const held = await locks()
        expect(held).toHaveLength(2)
        expect(held).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'local-party-transfer:orphans',
              mode: 'shared',
            }),
            expect.objectContaining({
              name: expect.stringMatching(/^local-party-transfer:resume:/),
              mode: 'exclusive',
            }),
          ]),
        )
        const oldUrl = await guest.locator('video').getAttribute('src')
        const sibling = await profile.newPage()
        try {
          await sibling.goto('/')
          await sibling.evaluate(async () => {
            const module = '/src/features/transfer/FileReceiver.ts'
            await (await import(module)).cleanTemporaryTransfers()
          })
          expect(await stored()).toEqual([size])
        } finally {
          await sibling.close()
        }
        await host.locator('#hidden-file-input').setInputFiles(videoPath)
        await host.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
        await expect(
          guest.getByRole('heading', { name: '房主选了本地视频' }),
        ).toBeVisible()
        await expect(
          guest.getByRole('button', { name: '保存视频' }),
        ).toHaveCount(0)
        await expect.poll(locks).toEqual([])
        expect(
          await guest.evaluate(async url => {
            try {
              return (
                await fetch(String(url), { headers: { Range: 'bytes=0-0' } })
              ).ok
            } catch (error) {
              if (error instanceof TypeError) return false
              throw error
            }
          }, oldUrl),
        ).toBe(false)
      } else await guest.locator('#hidden-file-input').setInputFiles(videoPath)
      await expect.poll(stored).toEqual([])
      if (mib === 130) await verifySavedFile(path, guest, 'chosen.mp4')
      if (mib === 129 || mib === 130) {
        const admin = await browser.newPage()
        try {
          await admin.goto('/admin')
          await admin.getByLabel('管理口令').fill('cinema-test-only')
          await admin.getByRole('button', { name: '登录' }).click()
          const sessionId = new URL(url).searchParams.get('session')!
          await admin
            .getByRole('complementary')
            .getByText(new RegExp(new URL(url).pathname.split('/').at(-1)!))
            .click()
          await admin.getByRole('button', { name: '强制关房' }).click()
          await admin.getByRole('button', { name: '关房原因' }).click()
          await admin
            .getByRole('option', { name: '应成员请求', exact: true })
            .click()
          await admin.getByRole('button', { name: '确认关闭' }).click()
          await expect(admin.getByRole('article')).toContainText('关房操作')
          const history = await (
            await admin.request.get('/api/admin/history?sessionId=' + sessionId)
          ).json()
          const quotaDiagnosis = {
            failureReason: expect.stringContaining('QuotaExceededError'),
          }
          expect(history.tasks).toMatchObject(
            mib === 129
              ? [
                  {
                    step: 'preparing',
                    side: 'receiver',
                    failure: 'quota',
                    status: 'failed',
                    diagnosis: quotaDiagnosis,
                  },
                  {
                    step: 'transferring',
                    side: 'receiver',
                    failure: 'quota',
                    status: 'failed',
                    diagnosis: quotaDiagnosis,
                  },
                  { status: 'completed' },
                ]
              : [{ status: 'completed' }],
          )
          // A successful retry must not inherit an earlier attempt's error.
          expect(history.tasks.at(-1).diagnosis?.failureReason).toBeUndefined()
        } finally {
          await admin.close()
        }
      }
    } finally {
      await Promise.all([host.close(), profile.close()])
      await cleanup()
    }
  })
}

test('P2P 五人分两批分享，独立拒绝、排队、聊天及主题切换 @files', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const { path, cleanup } = await sizedVideo(64)
  const [host, ...guests] = await Promise.all([
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
  ])
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(path)
    await Promise.all(
      guests.map((guest, i) => guest.joinRoom(url, `成员${i + 1}`, true)),
    )
    await expect(host.page.getByRole('article')).toHaveCount(5)
    await host.openSharePicker()
    const picker = host.page.getByRole('dialog', { name: '分享影片' })
    await expect(
      picker.getByRole('button', { name: '邀请 0 位成员' }),
    ).toBeDisabled()
    await picker.getByLabel('邀请 成员1').check()
    await picker.getByLabel('邀请 成员2').check()
    await expect(picker.getByLabel('邀请 成员3')).toBeDisabled()
    await picker.getByRole('button', { name: '邀请 2 位成员' }).click()
    await expect(
      guests[0].page.getByRole('button', { name: '接受', exact: true }),
    ).toBeVisible()
    await expect(
      guests[2].page.getByRole('button', { name: '接受', exact: true }),
    ).toHaveCount(0)
    await host.openSharePicker()
    await expect(picker.getByText('已有邀请')).toHaveCount(2)
    await picker.getByLabel('邀请 成员3').check()
    await picker.getByLabel('邀请 成员4').check()
    await picker.getByRole('button', { name: '邀请 2 位成员' }).click()
    await Promise.all(
      guests.map(async guest => {
        await expect(
          guest.page.getByRole('log').getByRole('region', { name: '文件传输' }),
        ).toHaveCount(4)
        await expect(
          guest.page.getByRole('button', { name: '接受', exact: true }),
        ).toHaveCount(1)
      }),
    )
    await guests[3].page
      .getByRole('button', { name: '拒绝', exact: true })
      .click()
    await expect(
      host.page
        .getByRole('region', { name: '文件传输' })
        .filter({ hasText: '成员4' }),
    ).toContainText('分享已被拒绝')
    await Promise.all(guests.slice(0, 3).map(guest => guest.acceptTransfer()))
    await expect(
      host.page.getByText('等待发送槽位', { exact: true }),
    ).toBeVisible()
    await host.page
      .getByRole('textbox', { name: '聊天消息' })
      .fill('传输期间仍然可以聊天')
    await host.page.getByRole('button', { name: '发送消息' }).click()
    await host.page.getByRole('button', { name: '外观' }).click()
    await host.page.getByRole('switch', { name: '夜场模式' }).click()
    await host.page.keyboard.press('Escape')
    await expect(
      guests[0].page.getByText('传输期间仍然可以聊天', { exact: true }),
    ).toBeVisible()
    await Promise.all(
      guests.slice(0, 3).map(async (guest, i) => {
        await expect(
          guest.page
            .getByRole('region', { name: '文件传输' })
            .filter({ hasText: '成员' + (i + 1) })
            .getByRole('status'),
        ).toHaveText('视频传输完成', { timeout: 120_000 })
        await expect(guest.page.locator('video')).toHaveAttribute(
          'src',
          /^blob:/,
        )
      }),
    )
    await expect(host.page.getByText('4/5 可播放')).toBeVisible()
  } finally {
    await Promise.all([host.page.close(), ...guests.map(g => g.page.close())])
    await cleanup()
  }
})

test('P2P 接收过程中主动换片使旧传输结果失效 @files', async ({ browser }) => {
  test.setTimeout(120_000)
  const { path, cleanup } = await sizedVideo(132)
  const [host, guest] = await RoomHelper.openPair(browser)
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(path)
    await guest.joinRoom(url, '成员')
    await host.shareVideo()
    await guest.acceptTransfer()
    await guest.page.locator('#hidden-file-input').setInputFiles(videoPath)
    await guest.page.getByRole('button', { name: '确认打开' }).click()
    await expect(
      host.page.getByRole('region', { name: '文件传输' }).getByRole('status'),
    ).toHaveText('分享已取消')
    await expect(
      guest.page.getByRole('heading', { name: '房主选了本地视频' }),
    ).toBeVisible()
    const local = guest.page.locator('video')
    await expect(local).toHaveAttribute('src', /^blob:/)
    await expect
      .poll(() =>
        local.evaluate(async (v: HTMLVideoElement) => {
          const bytes = await (await fetch(v.src)).arrayBuffer()
          return bytes.byteLength
        }),
      )
      .toBe(original.byteLength)
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
    await cleanup()
  }
})

test('P2P P1-07 目标文件已提交后断线，重连仍说明本机已保存且未交付播放器 @files', async ({
  browser,
}) => {
  test.setTimeout(180_000)
  const { path, cleanup } = await sizedVideo(129)
  const [host, guest] = await RoomHelper.openPair(browser)
  let connectionCount = 0
  let interruptedAt = 0
  try {
    await guest.page.addInitScript(() => {
      Object.defineProperty(window, 'showOpenFilePicker', {
        value: async () => [
          await (
            await navigator.storage.getDirectory()
          ).getFileHandle('saved.mp4'),
        ],
      })
      Object.defineProperty(window, 'showSaveFilePicker', {
        value: async () =>
          (await navigator.storage.getDirectory()).getFileHandle('saved.mp4', {
            create: true,
          }),
      })
    })
    await guest.page.routeWebSocket(/\/socket\.io\//, client => {
      const server = client.connectToServer()
      connectionCount++
      client.onMessage(data => {
        if (
          typeof data === 'string' &&
          data.includes('"end_transfer"') &&
          data.includes('"completed"')
        ) {
          interruptedAt = performance.now()
          void Promise.all([server.close(), client.close()])
        } else server.send(data)
      })
    })
    const { url } = await host.createRoom('房主用户')
    await guest.joinRoom(url, '成员')
    await host.injectVideoFile(path)
    await host.shareVideo()
    const save = guest.page.getByRole('button', { name: '选择保存位置并接收' })
    await expect(save).toBeEnabled()
    const startedAt = performance.now()
    await save.click()
    await expect
      .poll(() => interruptedAt, {
        timeout: 120_000,
        message:
          '接收端尚未发出完成确认，未触发断线。请检查直连、收发和文件写入。',
      })
      .toBeGreaterThan(startedAt)
    console.log(
      `选择保存到拦截完成确认 ${Math.round(interruptedAt - startedAt)} ms`,
    )
    const card = guest.page.getByRole('region', { name: '文件传输' })
    await expect(card.getByRole('status')).toHaveText('本机已保存')
    await expect
      .poll(() => connectionCount, { timeout: 10_000 })
      .toBeGreaterThan(1)
    await expect(host.page.getByRole('article')).toHaveCount(2)
    await expect(card).toContainText('房间未确认')
    await expect(card).toContainText('自行打开')
    await expect(card).not.toContainText('传输失败')
    await expect(guest.page.locator('video[src^="blob:"]')).toHaveCount(0)
    await verifySavedFile(path, guest.page, 'saved.mp4')
    const reopen = card.getByRole('button', { name: '打开同一文件' })
    await reopen.click()
    await expect(
      guest.page.getByText('2/2 可播放', { exact: true }),
    ).toBeVisible({ timeout: 30000 })
    console.log(
      `拦截确认到重新匹配 ${Math.round(performance.now() - interruptedAt)} ms`,
    )
    await expect(reopen).toHaveCount(0)
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
    await cleanup()
  }
})
