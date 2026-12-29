import { test, expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { controlIce, observations } from '../fixtures/controlled-ice'
import { UdpNetwork } from '../fixtures/udp-network'
import { loginAdmin } from '../fixtures/auth-helper'
import { RoomHelper } from '../fixtures/room-helper'
import { rtcBrowserArgs } from '../fixtures/rtc-browser'

// This topology requires a single loopback source per ICE generation.
// The opt-in media flags bind sockets to physical interfaces instead.
if (rtcBrowserArgs.length)
  test.use({
    launchOptions: async ({ launchOptions }, run) => {
      await run({ ...launchOptions, args: [] })
    },
  })

const videoPath = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)
const expected = createHash('sha256')
  .update(readFileSync(videoPath))
  .digest('hex')

// The native pair has no room, Socket.IO, application sender or retry logic.
async function nativePair(page: Page, net: UdpNetwork) {
  await page.goto('/')
  await page.setContent('<input type="file">')
  await page.locator('input').setInputFiles(videoPath)
  await controlIce(page, await net.config('host'), await net.config('guest'))
  return page.evaluate(async open => {
    const bytes = await document
      .querySelector('input')!
      .files![0]!.arrayBuffer()
    const a = new RTCPeerConnection()
    const b = new RTCPeerConnection()
    const channel = a.createDataChannel('native')
    const complete = Promise.withResolvers<ArrayBuffer>()
    b.ondatachannel = ({ channel }) => {
      const parts: ArrayBuffer[] = []
      let length = 0
      channel.binaryType = 'arraybuffer'
      channel.onmessage = ({ data }) => {
        parts.push(data)
        length += data.byteLength
        if (length >= bytes.byteLength)
          complete.resolve(new Blob(parts).arrayBuffer())
      }
    }
    channel.onopen = () => {
      for (let i = 0; i < bytes.byteLength; i += 16384)
        channel.send(bytes.slice(i, i + 16384))
    }
    async function exchange(pc: RTCPeerConnection, peer: RTCPeerConnection) {
      const gathered = Promise.withResolvers<void>()
      pc.onicecandidate = e => {
        if (!e.candidate) gathered.resolve()
      }
      await pc.setLocalDescription()
      await gathered.promise
      await peer.setRemoteDescription(pc.localDescription!)
    }
    try {
      await exchange(a, b)
      await exchange(b, a)
      const result = await Promise.race([
        complete.promise,
        new Promise<null>(resolve =>
          setTimeout(() => resolve(null), open ? 10000 : 2000),
        ),
      ])
      if (!result) return channel.readyState
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', result))]
        .map(n => n.toString(16).padStart(2, '0'))
        .join('')
    } finally {
      a.close()
      b.close()
    }
  }, net.policy === 'open')
}

for (const policy of ['open', 'blocked', 'one-way'] as const) {
  test('P2P 原生 DataChannel UDP ' + policy, async ({ page }) => {
    const net = new UdpNetwork(policy)
    try {
      const result = await nativePair(page, net)
      const [host, guest] = await observations(page)
      console.log(policy, JSON.stringify({ host, guest }))
      expect(result).toBe(policy === 'open' ? expected : 'connecting')
      for (const round of [host![0]!, guest![0]!]) {
        expect(round.remote).toContain('srflx')
        if (policy === 'open') expect(round.selected).toBe('srflx')
        else {
          expect(round.sent).toBeGreaterThan(0)
          expect(round.responses).toBe(0)
        }
      }
      if (policy !== 'open') {
        expect(host![0]!.incoming).toBe(0)
        expect(guest![0]!.incoming > 0).toBe(policy === 'one-way')
      }
    } finally {
      net.close()
    }
  })
}

async function verifyFile(
  host: RoomHelper,
  guest: RoomHelper,
  timeout: number,
) {
  await expect(host.page.getByText('2/2 可播放')).toBeVisible({
    timeout,
  })
  const video = guest.page.locator('video')
  await expect(video).toHaveAttribute('src', /^blob:/)
  const hash = await video.evaluate(async (element: HTMLVideoElement) => {
    const bytes = await (await fetch(element.src)).arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return [...new Uint8Array(digest)]
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('')
  })
  expect(hash).toBe(expected)
}

for (const policy of [
  'open',
  'recover',
  'slow',
  'middle',
  'tail',
  'blocked',
  'one-way',
] as const) {
  test('P2P 房间 UDP ' + policy, async ({ browser }) => {
    test.setTimeout(95000)
    const net = new UdpNetwork(policy)
    const race = policy === 'middle' || policy === 'tail'
    const host = await RoomHelper.open(browser)
    const guest = await RoomHelper.open(browser)
    const pages = [host.page, guest.page]
    try {
      const { url } = await host.createRoom('房主用户')
      await host.injectVideoFile(videoPath)
      await guest.joinRoom(url, '成员')
      await controlIce(
        host.page,
        await net.config('host', policy === 'open' || race),
      )
      await controlIce(guest.page, await net.config('guest', policy === 'open'))
      await host.shareVideo()
      const start = Date.now()
      await guest.acceptTransfer()
      const fail = policy === 'blocked' || policy === 'one-way'
      if (fail) {
        const cards = pages.map(p =>
          p.getByRole('region', { name: '文件传输' }).first(),
        )
        for (const card of cards)
          await expect(card).toContainText('已等待至少 15 秒', {
            timeout: 25000,
          })
        for (const card of cards) {
          await expect(card).toContainText('两台设备暂时无法直连', {
            timeout: 40000,
          })
          await card.getByText('传输详情').click()
          await expect(card).toContainText('双方都发出了直连探测')
          await expect(card).toContainText('VPN 的局域网访问权限')
          await expect(card).toContainText('实际探测路径')
          await expect(card).toContainText(/按对端类型.*srflx [1-9]\d*\//)
          await expect(card).toContainText(/按对端地址族.*IPv4 [1-9]\d*\//)
          await expect(card).toContainText(/srflx 127\.0\.0\.1:\d+/)
          if (policy === 'one-way')
            await expect(card).toContainText(/入站 [1-9]\d* \/ 收应答 0/)
          else await expect(card).not.toContainText(/入站 [1-9]/)
          await expect(card).toContainText('各轮探测峰值')
          for (const round of ['首轮', '第 1 次重试', '第 2 次重试']) {
            const incoming = policy === 'blocked' ? '0' : '[1-9]\\d*'
            await expect(card).toContainText(
              new RegExp(
                round +
                  '\\s+发送端 · 发出 [1-9]\\d* / 收到对端 0 / 应答 0 / 连通 0.*\\s+接收端 · 发出 [1-9]\\d* / 收到对端 ' +
                  incoming +
                  ' / 应答 0 / 连通 0',
              ),
            )
          }
          await expect(card).toContainText('映射有变化')
          await expect(card).toContainText('已确认 0 /')
          await expect(card).toContainText('服务端转发 offer 是 / answer 是')
          await expect(card).toContainText('重试 2 次（末轮重叠连接）')
          await expect(card).toContainText(/首轮 \+0 · 发送端 \d+.*接收端 \d+/)
          await expect(card).toContainText(
            /第 2 次重试 \+\d+（重试后仍未连通）/,
          )
          await expect(card).toContainText(
            '发送端 第 2 次重试 / 接收端 第 2 次重试',
          )
          await expect(card).toContainText(
            /发送端 · 第 2 次重试 · ICE \w+\s+探测 [1-9]\d* 组，收到应答 0 组，连通 0 组\s+收到对端探测 0 组/,
          )
          await expect(card).toContainText(
            new RegExp(
              '接收端 · 第 2 次重试 · ICE \\w+\\s+探测 [1-9]\\d* 组，收到应答 0 组，连通 0 组\\s+收到对端探测 ' +
                (policy === 'blocked' ? '0' : '[1-9]\\d*') +
                ' 组',
            ),
          )
          await expect(
            card.getByRole('button', { name: '复制详情' }),
          ).toBeVisible()
        }
        expect(Date.now() - start).toBeGreaterThanOrEqual(44000)
        await expect(guest.page.locator('video')).toHaveCount(0)
        net.policy = 'open'
        await cards[0]!
          .getByRole('button', { name: '重新分享当前视频' })
          .click()
        await guest.acceptTransfer()
      }
      // The final retry can win after 42s. Allow time to verify and decode
      // after the 45s connection deadline, without changing normal cases.
      await verifyFile(host, guest, race ? 55_000 : 40_000)
      const logIds = new Set<string>()
      for (const page of pages) {
        if (policy === 'open' && page === guest.page)
          await page.setViewportSize({ width: 390, height: 844 })
        const card = page.getByRole('region', { name: '文件传输' }).last()
        await card.getByRole('button', { name: '传输详情' }).click()
        const winner =
          policy === 'tail'
            ? '备用连接（第 2 次重试）'
            : policy === 'middle' || policy === 'recover'
              ? '原连接（第 1 次重试）'
              : '原连接（首轮）'
        await expect(card).toContainText('文件通道 · ' + winner)
        await expect(card).toContainText(
          '备用连接 · ' + (race ? '已启动' : '未观察到启动'),
        )
        await expect(card).toContainText(/接收端首片 · \d+ ms/)
        await expect(card).toContainText(/任务编号 [0-9a-f]{20}/)
        logIds.add((await card.innerText()).match(/任务编号 [0-9a-f]{20}/)![0])
        for (const side of ['发送端', '接收端'])
          await expect(card).toContainText(
            new RegExp(side + '选中路径.*IPv4.*UDP.*(srflx|prflx)'),
          )
        await expect(card).toContainText(/127\.0\.0\.1:\d+/)
        await expect(card).toContainText('实际探测路径')
        await expect(card).toContainText('按对端类型')
        await expect(card).toContainText('收应答')
        if (policy === 'open') {
          await expect(card).not.toContainText('连通 0')
          const report = card.locator('.share-report')
          expect(
            await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
          ).toBe(true)
        }
        await expect(card).not.toContainText('未收到诊断')
      }
      expect(logIds.size).toBe(1)
      for (const side of ['host', 'guest'] as const) {
        const peers = await observations(
          side === 'host' ? host.page : guest.page,
        )
        expect(peers.map(p => p.length)).toEqual(
          fail ? [2, 1, 1] : race ? [2, 1] : policy === 'recover' ? [2] : [1],
        )
        const first = (fail ? peers.slice(0, -1) : peers).flat()
        const retry = fail ? peers.at(-1) : undefined
        if (policy === 'open') expect(net.lost[side]).toBeGreaterThan(0)
        const packets = net.stats(side)
        console.log(policy, side, JSON.stringify({ first, retry, packets }))
        expect(packets).toHaveLength(first.length + Number(fail))
        for (const [i, round] of first.entries()) {
          expect(round.local).toContain('srflx')
          if (fail || (policy === 'recover' && i === 0)) {
            expect(round.local).toContain('host')
            expect(round.remote).toEqual(
              expect.arrayContaining(['host', 'srflx']),
            )
            expect(round.connectedMs).toBeUndefined()
            expect(round.sent).toBeGreaterThan(0)
            expect(round.responses).toBe(0)
            expect(round.incoming > 0).toBe(
              policy === 'one-way' && side === 'guest',
            )
            expect(packets[i]!.checks).toBeGreaterThan(0)
            expect(packets[i]!.delivered > 0).toBe(
              policy === 'one-way' && side === 'host',
            )
            expect(packets[i]!.data).toBe(0)
          }
        }
        if (policy === 'slow') {
          expect(first[0]!.connectedMs).toBeGreaterThanOrEqual(21000)
          expect(
            (side === 'host' ? first[0]!.remote : first[0]!.local).filter(
              t => t === 'srflx',
            ),
          ).toHaveLength(2)
        }
        // A check reaching the peer before its trickled address is applied
        // can select prflx on this same UDP mapping.
        const winner = policy === 'middle' ? 1 : packets.length - 1
        const success = peers.flat()[winner]!
        if (race) {
          // Both retries must actually probe, but only the intended
          // generation may carry the file, even when the older one wins.
          for (const [i, path] of packets.entries()) {
            if (side === 'guest') expect(path.checks).toBeGreaterThan(0)
            if (i !== winner) {
              expect(path.data).toBe(0)
              expect(first[i]!.connectedMs).toBeUndefined()
            }
          }
          // connectedMs starts at creation of the individual peer. The
          // original peer's clock includes gathering before the first retry.
          expect(success.connectedMs).toBeGreaterThanOrEqual(
            policy === 'middle' ? 35_000 : 10_000,
          )
        }
        expect(success.selected).toMatch(/^(srflx|prflx)$/)
        expect(success.connectedMs).toBeDefined()
        expect(packets[winner]!.replies).toBeGreaterThan(0)
        expect(packets[winner]!.data).toBeGreaterThan(0)
      }
    } finally {
      net.close()
      await Promise.all(pages.map(page => page.close()))
    }
  })
}

test('P2P 复制任务编号查实时诊断，关房后从复制内容找回双方原始路径', async ({
  browser,
  page,
  context,
}) => {
  test.setTimeout(90_000)
  const net = new UdpNetwork('open')
  const host = await RoomHelper.open(browser)
  const guest = await RoomHelper.open(browser)
  try {
    const { roomId, url } = await host.createRoom('房主用户')
    await host.injectVideoFile(videoPath)
    await guest.joinRoom(url, '排查成员')
    await controlIce(host.page, await net.config('host', true))
    await controlIce(guest.page, await net.config('guest', true))
    await host.shareVideo()
    await guest.acceptTransfer()
    await verifyFile(host, guest, 40000)
    const card = guest.page.getByRole('region', { name: '文件传输' }).last()
    await card.getByRole('button', { name: '传输详情' }).click()
    await expect(card).toContainText(/任务编号 [a-f0-9]{20}/)
    const id = (await card.innerText()).match(/任务编号 ([a-f0-9]{20})/)![1]!
    await guest.page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write'])
    await guest.page.bringToFront()
    await card.getByRole('button', { name: '复制详情' }).click()
    await expect
      .poll(() => guest.page.evaluate(() => navigator.clipboard.readText()))
      .toContain('任务编号 ' + id)
    const cardReport = await guest.page.evaluate(() =>
      navigator.clipboard.readText(),
    )
    expect(cardReport).toContain('实际探测路径')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.bringToFront()
    await loginAdmin(page)
    const search = page.getByLabel('搜索实时房间')
    await search.fill(cardReport)
    await expect(search).toHaveValue(id)
    await page.getByRole('complementary').getByText(new RegExp(roomId)).click()
    const detail = page.getByRole('article')
    await expect(detail).toContainText('匹配的分享')
    await expect(detail.getByText(/实际探测路径/)).toBeVisible()
    const copyId = detail.getByRole('button', { name: '复制任务编号' })
    await copyId.click()
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(id)
    await detail.getByRole('button', { name: '复制诊断' }).click()
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toContain('实际探测路径')
    const report = await page.evaluate(() => navigator.clipboard.readText())
    expect(report).toContain('任务编号 ' + id)
    expect(report).toContain('发送端选中路径')
    expect(report).toContain('接收端选中路径')
    const address = report.match(/127\.0\.0\.1:\d+/)![0]
    await page.getByRole('button', { name: '强制关房' }).click()
    await page.getByRole('button', { name: '关房原因' }).click()
    await page.getByRole('option', { name: '房间故障', exact: true }).click()
    await page.getByRole('button', { name: '确认关闭' }).click()
    await expect(detail).toContainText('关房操作')
    await page.setViewportSize({ width: 375, height: 740 })
    await page.getByText('← 返回列表').click()
    const query = page.getByLabel('搜索历史房间')
    // The narrow layout keeps the list mounted while the detail is visible.
    // Click waits until the search field actually accepts user input.
    await query.click()
    await expect(query).toBeFocused()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      report,
    )
    await query.press('ControlOrMeta+v')
    await expect(query).toHaveValue(id)
    await page.getByRole('button', { name: '查询' }).click()
    await page.getByRole('complementary').getByText(new RegExp(roomId)).click()
    await expect(copyId).toHaveText(id)
    await expect(detail.getByText(/实际探测路径/)).toBeVisible()
    await expect(detail).toContainText(address)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(375)
    await detail.getByRole('button', { name: '查看全部分享' }).click()
    await expect(
      detail.getByRole('heading', { name: '影片分享' }),
    ).toBeVisible()
  } finally {
    net.close()
    await Promise.all([host.page.close(), guest.page.close()])
  }
})
