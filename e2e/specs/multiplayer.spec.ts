import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import {
  test,
  expect,
  type BrowserContext,
  type WebSocketRoute,
} from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(
  new URL('../test-assets/small-video.mp4', import.meta.url),
)

test('含房主七人，第八位满房，房主离开时优先移交给已匹配的成员并保留影片', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const contexts: BrowserContext[] = []
  const newMember = async () => {
    const context = await browser.newContext()
    contexts.push(context)
    return new RoomHelper(await context.newPage())
  }
  try {
    const host = await newMember()
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(file)
    const join = async (i: number) => {
      const member = await newMember()
      await member.joinRoom(url, `成员${i}`, true)
      await expect(
        member.page.getByRole('textbox', { name: '聊天消息' }),
      ).toBeVisible()
      return member
    }
    // 每次只开两个页面，保证有未匹配成员早于成员 3 进房，最后再验证满房。
    const members = []
    for (let i = 1; i <= 6; i += 2) {
      members.push(...(await Promise.all([join(i), join(i + 1)])))
    }
    await expect(host.page.getByRole('article')).toHaveCount(7)
    await expect(host.page.getByText('7 人在线', { exact: true })).toBeVisible()
    const extra = await newMember()
    await extra.page.goto(url)
    await extra.page.getByLabel('你的昵称').fill('第八位')
    await extra.page.getByRole('button', { name: '进入房间' }).click()
    await expect(extra.page.getByRole('alert')).toContainText('上限7人')
    const [first, , matched] = members
    if (!first || !matched) throw new Error('缺少测试成员')
    await matched.injectVideoFile(file)
    await expect(host.page.getByText('2/7 可播放')).toBeVisible()
    const subtitle = {
      name: 'sample.vtt',
      mimeType: 'text/vtt',
      buffer: Buffer.from(
        'WEBVTT\n\n00:00:01.000 --> 00:00:10.000\n一起观影\n',
      ),
    }
    await host.page.getByLabel('选择字幕文件').setInputFiles(subtitle)
    await expect(matched.page.locator('video track')).toHaveAttribute(
      'src',
      /^blob:/,
    )
    const hostVideo = host.page.locator('video')
    await hostVideo.evaluate((v: HTMLVideoElement) => {
      v.currentTime = 8
      v.playbackRate = 1.75
    })
    await expect
      .poll(() =>
        matched.page
          .locator('video')
          .evaluate((v: HTMLVideoElement) => v.currentTime),
      )
      .toBeCloseTo(8, 1)
    await expect(matched.page.locator('video')).toHaveJSProperty(
      'playbackRate',
      1.75,
    )
    await host.page.getByRole('button', { name: '离开房间' }).click()
    await expect(host.page).not.toHaveURL(/\/room\//)
    await expect(
      matched.page.getByRole('article', { name: '成员3' }),
    ).toContainText('房主')
    await expect(matched.page.locator('video track')).toHaveAttribute(
      'src',
      /^blob:/,
    )
    await expect(matched.page.locator('video')).toHaveJSProperty(
      'playbackRate',
      1.75,
    )
    await expect(matched.page.locator('video')).toHaveJSProperty('paused', true)
    await expect(matched.page.getByRole('article')).toHaveCount(6)
    await extra.page.getByRole('button', { name: '进入房间' }).click()
    await expect(
      extra.page.getByRole('textbox', { name: '聊天消息' }),
    ).toBeVisible()
    await expect(matched.page.getByRole('article')).toHaveCount(7)
    await expect(
      first.page.getByRole('heading', { name: '房主选了本地视频' }),
    ).toBeVisible()
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})

// Both pages run on this machine. Schedule each pair against one wall clock
// so that transport and locator resolution do not add to every 500 ms period.
async function readFrame(at: number) {
  const delay = at - Date.now()
  if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
  const [v, extra] = document.querySelectorAll('video')
  if (!v || extra) throw new Error('采样时页面应只有一个播放器')
  return {
    at: Date.now(),
    time: v.currentTime,
    rate: v.playbackRate,
    readyState: v.readyState,
    paused: v.paused,
    seeking: v.seeking,
    seeks: v.dataset.seeks,
    firstSeekAt: Number(v.dataset.firstSeekAt ?? 0),
    waitingAt: Number(v.dataset.waitingAt ?? 0),
  }
}

async function readPair(a: RoomHelper, b: RoomHelper, at = 0) {
  const [host, guest] = await Promise.all([
    a.page.evaluate(readFrame, at),
    b.page.evaluate(readFrame, at),
  ])
  return { host, guest, drift: Math.abs(host.time - guest.time) }
}

test('1.75倍速稳定跟随十秒、无周期性硬 seek，房主跳转只更新成员的暂停画面', async ({
  browser,
}) => {
  test.setTimeout(60_000)
  const [host, guest] = await RoomHelper.openPair(browser)
  try {
    const { url } = await host.createRoom('房主用户')
    await host.injectVideoFile(file)
    await guest.joinRoom(url, '成员')
    await guest.injectVideoFile(file)
    const hv = host.page.locator('video'),
      gv = guest.page.locator('video')
    const maxDrift = 0.25
    const expectAligned = (timeout = 5000) =>
      expect
        .poll(
          async () => {
            const { host: a, guest: b, drift } = await readPair(host, guest)
            const playing = [a, b].every(
              v => !v.paused && !v.seeking && v.readyState >= 3,
            )
            return playing ? drift : Infinity
          },
          { timeout },
        )
        .toBeLessThanOrEqual(maxDrift)
    const measure = async (
      rate: number,
      afterBuffering = false,
    ): Promise<void> => {
      await hv.evaluate((v: HTMLVideoElement, rate) => {
        v.pause()
        v.currentTime = 2
        v.playbackRate = rate
      }, rate)
      await expect(gv).toHaveJSProperty('playbackRate', rate)
      await expect
        .poll(() => gv.evaluate((v: HTMLVideoElement) => v.currentTime))
        .toBeCloseTo(2, 1)
      await expect
        .poll(() =>
          gv.evaluate((v: HTMLVideoElement) => v.readyState >= 3 && !v.seeking),
        )
        .toBe(true)
      await hv.evaluate((v: HTMLVideoElement) => v.play())
      await expectAligned()
      // A brief host stall can start and end between two 500 ms readings.
      await hv.evaluate((v: HTMLVideoElement) => {
        delete v.dataset.waitingAt
        v.onwaiting = () => {
          if (!v.paused && !v.seeking && v.readyState < 3)
            v.dataset.waitingAt ??= String(Date.now())
        }
      })
      await gv.evaluate((v: HTMLVideoElement) => {
        v.dataset.seeks = '0'
        delete v.dataset.firstSeekAt
        v.onseeking = () => {
          v.dataset.seeks = String(Number(v.dataset.seeks) + 1)
          v.dataset.firstSeekAt ??= String(Date.now())
        }
      })
      const samples: Awaited<ReturnType<typeof readPair>>[] = []
      const start = Date.now()
      for (let i = 0; i < (rate === 1.75 ? 20 : 5); i++) {
        const pair = await readPair(host, guest, start + (i + 1) * 500)
        const { waitingAt } = pair.host
        if (waitingAt) {
          await writeFile(
            test
              .info()
              .outputPath(`buffering-${rate}-${Number(afterBuffering)}.json`),
            JSON.stringify({ rate, samples, interrupted: pair }, null, 2),
          )
          // Only the recovery seek is allowed. Keep all earlier failures.
          expect(samples.every(s => s.drift <= maxDrift)).toBe(true)
          expect(pair.guest.seeks).toBeDefined()
          if (pair.guest.seeks !== '0')
            expect(pair.guest.firstSeekAt).toBeGreaterThanOrEqual(waitingAt)
          expect(afterBuffering, '房主再次缓冲，无法取得连续稳态样本').toBe(
            false,
          )
          // Recovery can correct a one-second offset at up to 4% of base rate.
          // At 2x, closing 750 ms to reach the 250 ms limit takes ~9.4 s.
          await expectAligned(12_000)
          console.log(
            `rate ${rate}: host buffered, recovered, restarting steady sample`,
          )
          return measure(rate, true)
        }
        samples.push(pair)
      }
      const sorted = samples.map(s => s.drift).sort((a, b) => a - b)
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
      if (p95 === undefined) throw new Error('缺少漂移采样')
      console.log(`rate ${rate}: drift p95 ${Math.round(p95 * 1000)}ms`)
      const seeks = await gv.getAttribute('data-seeks')
      // As in the sync benchmark, matching two frozen clocks is not a pass.
      const advancing = (['host', 'guest'] as const).every(side => {
        const first = samples[0]![side]
        const last = samples[samples.length - 1]![side]
        return (
          last.time - first.time > ((last.at - first.at) / 1000) * rate * 0.5
        )
      })
      if (!advancing || p95 > maxDrift || seeks !== '0')
        await writeFile(
          test.info().outputPath('playback-drift.json'),
          JSON.stringify({ rate, p95, seeks, advancing, samples }, null, 2),
        )
      expect(advancing, '两端媒体时钟都应随播放推进').toBe(true)
      expect(p95).toBeLessThanOrEqual(maxDrift)
      expect(seeks).toBe('0')
      await hv.evaluate((v: HTMLVideoElement) => v.pause())
      await expect(gv).toHaveJSProperty('paused', true)
    }
    for (const rate of [1, 1.25, 1.75, 2]) await measure(rate)
    await hv.evaluate((v: HTMLVideoElement) => v.play())
    await expect(gv).toHaveJSProperty('paused', false)
    await guest.page.getByRole('button', { name: '暂停', exact: true }).click()
    const paused = guest.page.getByText(/临时暂停 · 点击播放/)
    await expect(paused).toBeVisible()
    const held = await gv.evaluate((v: HTMLVideoElement) => v.currentTime)
    await expect(
      guest.page.getByRole('progressbar', { name: '播放进度' }),
    ).toBeVisible()
    await expect(guest.page.getByLabel('播放速度')).toHaveCount(0)
    await guest.page
      .getByRole('region', { name: '视频播放器' })
      .press('ArrowRight')
    await host.page.getByRole('button', { name: '播放速度' }).click()
    await host.page.getByRole('option', { name: '1.25×', exact: true }).click()
    await expect(gv).toHaveJSProperty('playbackRate', 1.25)
    await expect(gv).toHaveJSProperty('paused', true)
    await expect(gv).toHaveJSProperty('currentTime', held)
    const slider = host.page.getByRole('slider', { name: '播放进度' })
    const box = (await slider.boundingBox())!
    await host.page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2)
    await host.page.mouse.down()
    await host.page.mouse.move(
      box.x + box.width * 0.4,
      box.y + box.height / 2,
      { steps: 6 },
    )
    await expect(paused).toBeVisible()
    await host.page.mouse.up()
    await expect
      .poll(() => gv.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeCloseTo(12, 0)
    const frame = await gv.evaluate((v: HTMLVideoElement) => v.currentTime)
    await expect
      .poll(() => hv.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(frame + 1)
    await expect(paused).toBeVisible()
    await expect(gv).toHaveJSProperty('paused', true)
    await expect(gv).toHaveJSProperty('currentTime', frame)
    await guest.page.getByRole('button', { name: '播放', exact: true }).click()
    await expect(gv).toHaveJSProperty('paused', false)
    await expect(paused).toHaveCount(0)
    await expect
      .poll(() => gv.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(frame + 1)
  } finally {
    await Promise.all([host.page.close(), guest.page.close()])
  }
})

test('P1-01 / P1-02 四方核对误选文件不进入广播、快照，接任重连也不发布', async ({
  browser,
}) => {
  test.setTimeout(60_000)
  const contexts: BrowserContext[] = []
  const packets = new Map<string, string[]>()
  const connections: WebSocketRoute[] = []
  async function open(name: string) {
    const context = await browser.newContext()
    contexts.push(context)
    const page = await context.newPage()
    const messages: string[] = []
    packets.set(name, messages)
    // Socket.IO may return the first snapshot on the polling transport.
    page.on('response', async response => {
      if (
        response.url().includes('transport=polling') &&
        response.request().method() === 'GET' &&
        response.ok()
      )
        messages.push(await response.text())
    })
    await page.routeWebSocket(/\/socket\.io\//, client => {
      const upstream = client.connectToServer()
      if (name === '乙') connections.push(client, upstream)
      upstream.onMessage(data => {
        messages.push(String(data))
        client.send(data)
      })
    })
    return new RoomHelper(page)
  }
  try {
    const a = await open('甲')
    const { url } = await a.createRoom('甲')
    await a.injectVideoFile(file)
    const b = await open('乙')
    const c = await open('丙')
    await b.joinRoom(url, '乙', true)
    await c.joinRoom(url, '丙', true)
    await expect(
      c.page.getByText('small-video.mp4', { exact: false }).first(),
    ).toBeVisible()
    const buffer = Buffer.concat([
      await readFile(file),
      Buffer.from([0, 0, 0, 9, 102, 114, 101, 101, 1]),
    ])
    const name = 'private-selection.mp4'
    await b.page
      .locator('#hidden-file-input')
      .setInputFiles({ name, mimeType: 'video/mp4', buffer })
    await expect(
      b.page.getByRole('heading', { name: '房主选了本地视频' }),
    ).toBeVisible()
    await expect(b.page.locator('video')).toHaveJSProperty('paused', true)
    const d = await open('丁')
    await d.joinRoom(url, '丁', true)
    await expect(d.page.getByRole('article')).toHaveCount(4)
    await d.page.getByRole('button', { name: '离开房间' }).click()
    await expect(a.page.getByRole('article')).toHaveCount(3)
    const digest = createHash('sha256').update(buffer).digest('hex')
    for (const [key, peer] of [
      ['甲', a],
      ['丙', c],
      ['丁', d],
    ] as const) {
      const data = packets.get(key)?.join('\n') ?? ''
      expect(data).toContain('small-video.mp4')
      expect.soft(data.includes(name), key + ' 收到私有文件名').toBe(false)
      expect.soft(data.includes(digest), key + ' 收到私有摘要').toBe(false)
      expect
        .soft(
          data.includes('"fileSize":' + buffer.length),
          key + ' 收到私有大小',
        )
        .toBe(false)
      await expect.soft(peer.page.getByTitle(new RegExp(name))).toHaveCount(0)
    }
    await a.page.getByRole('button', { name: '离开房间' }).click()
    await expect(c.page.getByRole('article', { name: '乙' })).toContainText(
      '房主',
    )
    await expect(
      c.page.getByRole('heading', { name: '等待房主选片' }),
    ).toBeVisible()
    await Promise.all(connections.slice(0, 2).map(socket => socket.close()))
    await expect.poll(() => connections.length).toBeGreaterThanOrEqual(4)
    await expect(c.page.getByRole('article', { name: '乙' })).toContainText(
      '房主',
    )
    await b.page.getByRole('textbox', { name: '聊天消息' }).fill('重入完成')
    await b.page.getByRole('button', { name: '发送消息' }).click()
    await expect(c.page.getByText('重入完成')).toBeVisible()
    await expect(
      c.page.getByRole('heading', { name: '等待房主选片' }),
    ).toBeVisible()
    expect(packets.get('丙')?.join('\n').includes(name)).toBe(false)
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})

test('P1-08 成员本地暂停仍匹配，解码异常后移交给下一位可播放成员', async ({
  browser,
}) => {
  const peers = await Promise.all([
    RoomHelper.open(browser),
    RoomHelper.open(browser),
    RoomHelper.open(browser),
  ])
  const [host, first, next] = peers
  try {
    const { url } = await host.createRoom('甲')
    await host.injectVideoFile(file)
    // Joining order determines succession. File matching is independent.
    await first.joinRoom(url, '乙', true)
    await next.joinRoom(url, '丙', true)
    await Promise.all([first.injectVideoFile(file), next.injectVideoFile(file)])
    await expect(host.page.getByText('3/3 可播放')).toBeVisible()
    await host.page.locator('video').evaluate((v: HTMLVideoElement) => v.play())
    const firstVideo = first.page.locator('video')
    await expect(firstVideo).toHaveJSProperty('paused', false)
    const pause = first.page.getByRole('button', { name: '暂停', exact: true })
    await pause.click()
    const card = host.page.getByRole('article', { name: '乙' })
    await Promise.all(
      peers.map(async peer => {
        await expect(
          peer.page.getByRole('article', { name: '甲' }),
        ).toContainText('播放中')
        await expect(
          peer.page.getByRole('article', { name: '乙' }),
        ).toContainText('临时暂停')
        await expect(peer.page.getByRole('log')).not.toContainText('暂停了视频')
      }),
    )
    const frozen = await firstVideo.evaluate(
      (v: HTMLVideoElement) => v.currentTime,
    )
    const hv = host.page.locator('video')
    await expect
      .poll(() => hv.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(frozen + 1)
    await expect(firstVideo).toHaveJSProperty('currentTime', frozen)
    await first.page.getByRole('button', { name: '播放', exact: true }).click()
    await Promise.all(
      peers.map(peer =>
        expect(peer.page.getByRole('article', { name: '乙' })).toContainText(
          '跟随房主',
        ),
      ),
    )
    const samples: Awaited<ReturnType<typeof readPair>>[] = []
    try {
      await expect
        .poll(async () => {
          const pair = await readPair(host, first)
          samples.push(pair)
          return pair.guest.paused || pair.guest.seeking ? Infinity : pair.drift
        })
        .toBeLessThan(0.25)
    } catch (error) {
      await writeFile(
        test.info().outputPath('resync-drift.json'),
        JSON.stringify({ frozen, samples }, null, 2),
      )
      throw error
    }
    await pause.click()
    await expect(card).toContainText('临时暂停')
    await expect(host.page.getByText('3/3 可播放')).toBeVisible()
    await firstVideo.evaluate(v => {
      Object.defineProperty(v, 'error', { value: { code: 3 } })
      v.dispatchEvent(new Event('error'))
    })
    await expect(card).toContainText('加载异常')
    await expect(host.page.getByText('2/3 可播放')).toBeVisible()
    await expect(
      host.page.getByRole('button', { name: /分享影片/ }),
    ).toHaveCount(0)
    await expect(next.page.locator('video')).toHaveJSProperty('paused', false)
    await host.page.getByRole('button', { name: '离开房间' }).click()
    await expect(next.page.getByRole('article', { name: '丙' })).toContainText(
      '房主',
    )
    await expect(next.page.locator('video')).toHaveJSProperty('paused', true)
  } finally {
    await Promise.all(peers.map(peer => peer.page.close()))
  }
})

test('@webkit-core 播放中房主后退，正在跟随的成员在片尾前暂停', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const guest = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('小林')
    await host.injectVideoFile(file)
    await guest.joinRoom(url, '小安', true)
    await guest.injectVideoFile(file)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await page.getByRole('button', { name: '播放', exact: true }).click()
    const video = guest.page.locator('video')
    await expect(video).toHaveJSProperty('paused', false)
    const progress = () =>
      video.evaluate((v: HTMLVideoElement) => v.currentTime)
    const start = await progress()
    await expect.poll(progress).toBeGreaterThan(start + 0.25)

    await page.goBack()
    await expect(guest.page.getByText(/房主暂时离线/)).toBeVisible()
    await expect(video).toHaveJSProperty('paused', true)
    await expect(video).toHaveJSProperty('ended', false)
  } finally {
    await guest.page.close()
  }
})

test('误后退、刷新与主动离开分别处理，原片校验后可暂停移交和归还', async ({
  page,
  browser,
}) => {
  test.setTimeout(60000)
  const host = new RoomHelper(page)
  const guest = await RoomHelper.open(browser)
  const peer = guest.page
  try {
    const { url } = await host.createRoom('小林')
    await host.injectVideoFile(file)
    await guest.joinRoom(url, '小安', true)
    await expect(
      page.getByRole('button', { name: '移交房主给小安' }),
    ).toBeDisabled()
    await guest.injectVideoFile(file)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    await page
      .locator('video:not([hidden])')
      .evaluate((v: HTMLVideoElement) => {
        v.playbackRate = 1.5
        v.currentTime = 8
      })
    const atEight = async () => {
      await expect
        .poll(() =>
          peer
            .locator('video:not([hidden])')
            .evaluate((v: HTMLVideoElement) => v.currentTime),
        )
        .toBeCloseTo(8, 1)
      await expect(peer.locator('video:not([hidden])')).toHaveJSProperty(
        'playbackRate',
        1.5,
      )
      await expect(peer.locator('video:not([hidden]) track')).toHaveAttribute(
        'src',
        /^blob:/,
      )
    }
    await atEight()
    await page.goBack()
    await expect(peer.getByText(/房主暂时离线/)).toBeVisible()
    await expect(peer.getByText(/已暂停在 00:08/)).toBeVisible()
    await page.getByRole('button', { name: /回到房间/ }).click()
    const resume = page.getByRole('button', { name: '重新打开原文件' })
    await expect(resume).toBeVisible()
    await expect(peer.getByText(/房主暂时离线/)).toHaveCount(0)
    await page.reload()
    await expect(resume).toBeVisible()
    await page.evaluate(() =>
      Reflect.deleteProperty(Window.prototype, 'showOpenFilePicker'),
    )
    await page.evaluate(() =>
      Reflect.deleteProperty(window, 'showOpenFilePicker'),
    )
    const reopen = async (path: string) => {
      const chooser = page.waitForEvent('filechooser')
      await resume.click()
      await (await chooser).setFiles(path)
    }
    await reopen('e2e/test-assets/portrait.mp4')
    await expect(page.getByText(/文件与房间影片不匹配/)).toBeVisible()
    await atEight()
    await reopen(file)
    await expect(page.getByText('2/2 可播放')).toBeVisible()
    await expect(page.locator('video:not([hidden])')).toHaveJSProperty(
      'paused',
      true,
    )
    await expect
      .poll(() =>
        page
          .locator('video:not([hidden])')
          .evaluate((v: HTMLVideoElement) => v.currentTime),
      )
      .toBeCloseTo(8, 1)
    for (const [sender, name] of [
      [page, '小安'],
      [peer, '小林'],
    ] as const) {
      const row = sender.getByRole('article', { name })
      await row.getByRole('button', { name: '移交房主给' + name }).click()
      await expect(sender.getByRole('dialog')).toHaveCount(0)
      await expect(
        row.getByRole('button', { name: '确认移交' }),
      ).toBeInViewport({ ratio: 1 })
      await row.getByRole('button', { name: '确认移交' }).click()
      await expect(sender.getByRole('article', { name })).toContainText('房主')
      await expect(sender.getByText('2/2 可播放')).toBeVisible()
      await atEight()
    }
    await page.getByRole('button', { name: '离开房间' }).click()
    await expect(peer.getByRole('article', { name: '小安' })).toContainText(
      '房主',
    )
    await page.getByRole('button', { name: /回到房间/ }).click()
    await expect(page.getByRole('article', { name: '小安' })).toContainText(
      '房主',
    )
  } finally {
    await peer.close()
  }
})
