import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rtcBrowserArgs } from '../fixtures/rtc-browser.ts'
import { chromium, expect, test, type Page } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import { sizedVideo, testVideo } from '../fixtures/sized-video'

const MiB = 1024 ** 2
const card = (page: Page) =>
  page.getByRole('region', { name: '文件传输' }).last()

// Count actual file payloads, independently of both the progress UI and ACKs.
async function watchWire(host: Page) {
  await host.evaluate(() => {
    const send = RTCDataChannel.prototype.send
    const transfers: { offset: number; sent: number; consistent: boolean }[] =
      []
    Object.assign(window, { transfers })
    RTCDataChannel.prototype.send = function (
      this: RTCDataChannel,
      data: unknown,
    ) {
      const result = Reflect.apply(send, this, [data])
      if (data === 'select')
        transfers.push({ offset: 0, sent: 0, consistent: true })
      if (data instanceof ArrayBuffer) {
        const wire = transfers.at(-1)!
        const offset = Number(new DataView(data).getBigUint64(0))
        if (!wire.sent) wire.offset = offset
        wire.consistent &&= offset === wire.offset + wire.sent
        wire.sent += data.byteLength - 8
      }
      return result
    }
  })
}

async function holdProgress(page: Page, after = 0) {
  await page.evaluate(threshold => {
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (
      this: RTCDataChannel,
      data: unknown,
    ) {
      if (typeof data === 'string' && /^\d+$/.test(data)) {
        Object.assign(window, { committed: Number(data) })
        if (Number(data) >= threshold) {
          Object.assign(window, {
            releaseProgress: () => {
              RTCDataChannel.prototype.send = send
              Reflect.apply(send, this, [data])
            },
          })
          return
        }
      }
      return Reflect.apply(send, this, [data])
    }
  }, after)
}

async function pausedAfter(page: Page, start = 0) {
  const committed = () =>
    page.evaluate(() => Number(Reflect.get(window, 'committed') ?? 0))
  await expect
    .poll(committed, { timeout: 20_000 })
    .toBeGreaterThan(start + 3 * MiB)
  return committed()
}

for (const storage of ['OPFS', 'IndexedDB']) {
  test(`P2P 0005 ${storage} 刷新和误关标签后再次受邀，按已提交位置续传 @files`, async ({
    browser,
  }) => {
    test.setTimeout(150_000)
    const { path, size, cleanup } = await sizedVideo(132, 37)
    const host = await RoomHelper.open(browser)
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    })
    if (storage === 'IndexedDB')
      await context.addInitScript(() => {
        Object.defineProperty(navigator.storage, 'getDirectory', {
          value: undefined,
        })
      })
    let guest = new RoomHelper(await context.newPage())
    try {
      const { url } = await host.createRoom('房主用户')
      await guest.joinRoom(url, '成员', true)
      await host.injectVideoFile(path)
      await watchWire(host.page)
      await holdProgress(guest.page)
      await host.shareVideo()
      await guest.acceptTransfer()
      let offset = await pausedAfter(guest.page)
      await guest.page.reload()
      await expect(card(guest.page)).toContainText('本机已暂存', {
        timeout: 20_000,
      })
      await expect(
        card(guest.page).getByRole('button', { name: '继续接收' }),
      ).toHaveCount(0)
      await expect(card(host.page)).not.toContainText('本机已暂存')
      const retry = host.page
        .getByRole('button', { name: '重新分享当前视频' })
        .last()
      if (storage === 'OPFS') {
        // A second interrupted attempt must extend the same prefix.
        await holdProgress(guest.page)
        await retry.click()
        await card(guest.page).getByRole('button', { name: '继续接收' }).click()
        const next = await pausedAfter(guest.page, offset)
        expect(next).toBeGreaterThan(offset)
        offset = next
      }
      await guest.page.close()
      guest = new RoomHelper(await context.newPage())
      await guest.joinRoom(url, '成员', true)
      await expect(card(guest.page)).toContainText('本机已暂存', {
        timeout: 20_000,
      })
      const saved = await onlyRecord(guest.page)
      expect(saved.disk).toBe(storage === 'OPFS')
      expect(saved.bytes).toBeGreaterThanOrEqual(offset)
      offset = saved.bytes
      if (storage === 'IndexedDB') {
        await host.page.getByRole('button', { name: '清空聊天记录' }).click()
        await host.page
          .getByRole('dialog', { name: '清空聊天记录？' })
          .getByRole('button', { name: '确定' })
          .click()
        await expect(card(guest.page)).toHaveCount(0)
        await host.shareVideo()
      } else await retry.click()
      const offer = card(guest.page)
      await expect(offer).toContainText('还需接收')
      const restart = offer.getByRole('button', { name: '从头接收' })
      const keep = offer.getByRole('button', { name: '保留暂存' })
      await restart.press('Enter')
      await expect(offer.getByRole('alert')).toContainText('将删除')
      await expect(keep).toBeFocused()
      await keep.press('Escape')
      await expect(restart).toBeFocused()

      // On a bottom-aligned chat the new confirm button can move under
      // the right half of the original button between two taps.
      await restart.scrollIntoViewIfNeeded()
      const box = (await restart.boundingBox())!
      const tap = () =>
        guest.page.touchscreen.tap(
          box.x + box.width * 0.8,
          box.y + box.height / 2,
        )
      await tap()
      await tap()
      if (await keep.isVisible()) await keep.tap()
      await expect(restart).toBeVisible()
      expect(await onlyRecord(guest.page)).toEqual(saved)

      const percent = String(Math.floor((100 * offset) / size))
      const ring = offer.getByRole('progressbar')
      await expect(ring).toHaveAttribute('aria-valuenow', percent)
      const phases = await offer.evaluateHandle(el => {
        const values: Record<string, string | null> = {}
        const observer = new MutationObserver(() => {
          const phase = el.dataset.phase!
          if (phase === 'transferring') observer.disconnect()
          else
            values[phase] =
              el
                .querySelector('[role=progressbar]')
                ?.getAttribute('aria-valuenow') ?? null
        })
        observer.observe(el, {
          attributes: true,
          attributeFilter: ['data-phase'],
        })
        return values
      })
      await offer.getByRole('button', { name: '继续接收' }).press('Enter')
      await expect(offer).toContainText('本次新增', { timeout: 20_000 })
      await expect(offer).toBeFocused()
      expect(await phases.evaluate(values => values)).toMatchObject({
        preparing: percent,
        connecting: percent,
      })
      await expect(offer.getByRole('status')).toHaveText('视频传输完成', {
        timeout: 90_000,
      })
      await expect(host.page.getByText('2/2 可播放')).toBeVisible()
      const wire = await host.page.evaluate(() =>
        Reflect.get(window, 'transfers').at(-1),
      )
      expect(wire).toEqual({ offset, sent: size - offset, consistent: true })
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(path)) hash.update(chunk)
      const actual = await guest.page
        .locator('video')
        .evaluate(async (video: HTMLVideoElement) => {
          const digest = await crypto.subtle.digest(
            'SHA-256',
            await (await fetch(video.src)).arrayBuffer(),
          )
          return Array.from(new Uint8Array(digest), byte =>
            byte.toString(16).padStart(2, '0'),
          ).join('')
        })
      expect(actual).toBe(hash.digest('hex'))
      console.log(storage, wire)
      await guest.page.getByRole('button', { name: /^成员 ·/ }).click()
      const notice = guest.page.getByText('场次与诊断说明')
      const storageEntry = guest.page.getByText('本机临时存储', { exact: true })
      await expect(storageEntry).toBeHidden()
      await notice.click()
      const clean = guest.page.getByRole('button', { name: '清理临时文件' })
      await expect(clean).toBeHidden()
      await storageEntry.click()
      await expect(
        guest.page.getByText('视频暂存占用约 132 MB，其中 0 B 可清理。'),
      ).toBeVisible()
      await expect(clean).toBeDisabled()
      await expect(guest.page.locator('video')).toHaveJSProperty('paused', true)
      await notice.click()
      await notice.click()
      await expect(clean).toBeHidden()
    } finally {
      await context.close()
      await host.page.close()
      await cleanup()
    }
  })
}

type Progress = { id: string; bytes: number; disk: boolean }
const storedProgress = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Progress[]>((resolve, reject) => {
        const request = indexedDB.open('local-party-resume')
        request.onsuccess = () => {
          const db = request.result
          const files = db.transaction('files').objectStore('files').getAll()
          files.onsuccess = () =>
            resolve(
              files.result.map(({ id, bytes, disk }) => ({
                id,
                bytes,
                disk,
              })),
            )
          files.onerror = () => reject(files.error)
          db.close()
        }
        request.onerror = () => reject(request.error)
      }),
  )

async function onlyRecord(page: Page) {
  const records = await storedProgress(page)
  expect(records).toHaveLength(1)
  return records[0]!
}

const countRecords = async (page: Page) => (await storedProgress(page)).length

test('P2P 0005 邀请前暂存已被浏览器清理，分享卡直接提供普通接收 @files', async ({
  browser,
}) => {
  test.setTimeout(90_000)
  const { path, size, cleanup } = await sizedVideo(129)
  const host = await RoomHelper.open(browser)
  const guest = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('房主用户')
    await guest.joinRoom(url, '成员')
    await host.injectVideoFile(path)
    await watchWire(host.page)
    await holdProgress(guest.page)
    await host.shareVideo()
    await guest.acceptTransfer()
    await pausedAfter(guest.page)
    await guest.page.reload()
    const offer = card(guest.page)
    await expect(offer).toContainText('本机已暂存', { timeout: 20_000 })
    const { id } = await onlyRecord(guest.page)
    await guest.page.evaluate(async id => {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('local-party-transfers')
      await dir.removeEntry('resume-' + id)
    }, id)
    await host.page.getByRole('button', { name: '重新分享当前视频' }).click()
    await expect(offer.getByRole('alert')).toContainText('暂存已丢失')
    await expect(offer.getByRole('button', { name: '继续接收' })).toHaveCount(0)
    // Only the restart position and the replacement of the missing file
    // matter here. The export test below already checks a full restart.
    await holdProgress(guest.page)
    await guest.acceptTransfer()
    const written = await pausedAfter(guest.page)
    const replacement = await onlyRecord(guest.page)
    expect(replacement.id).not.toBe(id)
    expect(replacement.bytes).toBeGreaterThanOrEqual(written)
    const wire = await host.page.evaluate(() =>
      Reflect.get(window, 'transfers').at(-1),
    )
    expect(wire).toMatchObject({ offset: 0, consistent: true })
    expect(wire.sent).toBeGreaterThanOrEqual(written)
    expect(wire.sent).toBeLessThan(size)
    await offer.getByRole('button', { name: '取消传输' }).click()
    await expect.poll(() => countRecords(guest.page)).toBe(0)
  } finally {
    await host.page.close()
    await guest.page.close()
    await cleanup()
  }
})

test('P2P 0005 房主刷新后核对原件再邀请，拒绝保留进度，接收者可以主动删除 @files', async ({
  browser,
}) => {
  test.setTimeout(75_000)
  const { path, cleanup } = await sizedVideo(129)
  const host = await RoomHelper.open(browser)
  const guest = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('房主用户')
    await guest.joinRoom(url, '成员')
    await host.injectVideoFile(path)
    await holdProgress(guest.page)
    await host.shareVideo()
    await guest.acceptTransfer()
    await pausedAfter(guest.page)
    await host.page.reload()
    const reopen = host.page.getByRole('button', { name: '重新打开原文件' })
    await expect(reopen).toBeVisible()
    await host.page.evaluate(() => {
      Reflect.deleteProperty(Window.prototype, 'showOpenFilePicker')
      Reflect.deleteProperty(window, 'showOpenFilePicker')
    })
    const picker = host.page.waitForEvent('filechooser')
    await reopen.click()
    await (await picker).setFiles(path)
    await expect(card(guest.page)).toContainText('本机已暂存')
    await host.shareVideo()
    await expect(card(guest.page)).toContainText('继续接收')
    await card(guest.page).getByRole('button', { name: '拒绝' }).click()
    await expect(card(guest.page)).toContainText('分享已被拒绝')
    await host.shareVideo()
    await expect(card(guest.page)).toContainText('继续接收')
    // A temporary failure to reopen OPFS must not take the checkpoint
    // away from the interrupted card if this invitation is then rejected.
    await guest.page.evaluate(() => {
      const original = window.Worker
      window.Worker = new Proxy(original, {
        construct() {
          window.Worker = original
          throw new DOMException('Blocked', 'SecurityError')
        },
      })
    })
    await card(guest.page).getByRole('button', { name: '继续接收' }).click()
    await expect(card(guest.page).getByRole('alert')).toContainText(
      '无法读取本机暂存',
    )
    await card(guest.page).getByRole('button', { name: '拒绝' }).click()
    await expect(card(guest.page)).toContainText('分享已被拒绝')
    await expect(
      guest.page.getByRole('button', { name: '删除暂存' }),
    ).toBeVisible()
    await guest.page.getByRole('button', { name: '删除暂存' }).click()
    await guest.page.getByRole('button', { name: '确认删除' }).click()
    await expect.poll(() => countRecords(guest.page)).toBe(0)
    await host.shareVideo()
    await expect(
      card(guest.page).getByRole('button', { name: '接受', exact: true }),
    ).toBeVisible()
    await expect(card(guest.page)).not.toContainText('继续接收')
  } finally {
    await guest.page.close()
    await host.page.close()
    await cleanup()
  }
})

test('P2P 0005 取消、从头接收和主动离房不再保留旧进度 @files', async ({
  browser,
}) => {
  test.setTimeout(90_000)
  const { path, cleanup } = await sizedVideo(129)
  const host = await RoomHelper.open(browser)
  const guest = await RoomHelper.open(browser)
  try {
    await guest.page.setViewportSize({ width: 320, height: 568 })
    const { url } = await host.createRoom('房主用户')
    await guest.joinRoom(url, '成员')
    await host.injectVideoFile(path)
    await watchWire(host.page)
    const receive = async () => {
      await holdProgress(guest.page)
      await host.shareVideo()
      await guest.acceptTransfer()
      await pausedAfter(guest.page)
    }
    await receive()
    await card(guest.page).getByRole('button', { name: '取消传输' }).click()
    await expect.poll(() => countRecords(guest.page)).toBe(0)
    await guest.page.reload()
    await expect(
      guest.page.getByRole('button', { name: '离开房间' }),
    ).toBeVisible()
    await receive()
    await guest.page.reload()
    await expect(card(guest.page)).toContainText('本机已暂存', {
      timeout: 15_000,
    })
    await holdProgress(guest.page)
    await host.shareVideo()
    // A click would auto-scroll a hidden button and mask a lost bottom anchor.
    await expect(
      card(guest.page).getByRole('button', { name: '继续接收' }),
    ).toBeInViewport({ ratio: 0.99 })
    await card(guest.page).getByRole('button', { name: '从头接收' }).click()
    await card(guest.page).getByRole('button', { name: '确认从头接收' }).click()
    await pausedAfter(guest.page)
    expect(
      await host.page.evaluate(
        () => Reflect.get(window, 'transfers').at(-1).offset,
      ),
    ).toBe(0)
    await guest.page.reload()
    await expect(card(guest.page)).toContainText('本机已暂存', {
      timeout: 15_000,
    })
    await guest.page.getByRole('button', { name: '离开房间' }).click()
    await expect.poll(() => countRecords(guest.page)).toBe(0)
  } finally {
    await host.page.close()
    await guest.page.close()
    await cleanup()
  }
})

const largeTransfers =
  process.env.P2P_LARGE === '1'
    ? [
        { gib: 4, extra: 1, after: 3 },
        { gib: 8, extra: 0, after: 5 },
      ]
    : []
for (const { gib, extra, after } of largeTransfers) {
  const name = gib + ' GiB' + (extra ? ' + 1 B' : '')
  test(`P2P 0005 ${name} 影片在 ${after} GiB 后刷新，只传剩余内容并核对导出文件 @files`, async ({
    browser,
  }) => {
    test.setTimeout(32 * 60_000)
    const { path, size, cleanup } = await sizedVideo(gib * 1024, extra)
    const profile = await chromium.launchPersistentContext('', {
      args: rtcBrowserArgs,
      channel: 'chromium',
    })
    const host = await RoomHelper.open(browser)
    const guest = new RoomHelper(await profile.newPage())
    const threshold = after * 1024 * MiB
    const cdp = await profile.newCDPSession(guest.page)
    let peak = 0
    const measure = async () => {
      const sample = await cdp.send('Runtime.getHeapUsage')
      peak = Math.max(peak, sample.backingStorageSize)
      const target = card(guest.page)
      const label = await target.getByRole('status').textContent()
      if (label === '传输失败' || label === '分享已取消')
        throw new Error(await target.innerText())
      return label
    }
    try {
      const { url } = await host.createRoom('房主用户')
      await guest.joinRoom(url, '成员', true)
      await host.injectVideoFile(path, 210_000)
      await watchWire(host.page)
      await holdProgress(guest.page, threshold)
      await host.shareVideo()
      const start = Date.now()
      await guest.acceptTransfer()
      await expect
        .poll(
          async () => {
            await measure()
            return guest.page.evaluate(() =>
              Number(Reflect.get(window, 'committed') ?? 0),
            )
          },
          { timeout: 12 * 60_000, intervals: [1000] },
        )
        .toBeGreaterThanOrEqual(threshold)
      await guest.page.reload()
      await expect(card(guest.page)).toContainText('本机已暂存', {
        timeout: 20_000,
      })
      const { bytes: offset, disk } = await onlyRecord(guest.page)
      expect(disk).toBe(true)
      expect(offset).toBeGreaterThanOrEqual(threshold)
      expect(offset).toBeLessThanOrEqual(threshold + 4 * MiB)
      console.log(
        '中断时已落盘 (B)',
        offset,
        '初次接收耗时 (ms)',
        Date.now() - start,
      )
      await host.page.getByRole('button', { name: '重新分享当前视频' }).click()
      const offer = card(guest.page)
      const resume = Date.now()
      await offer.getByRole('button', { name: '继续接收' }).click()
      await expect(offer).toContainText('本次新增', { timeout: 120_000 })
      const verified = Date.now()
      await expect
        .poll(measure, { timeout: 5 * 60_000, intervals: [1000] })
        .toBe('视频传输完成')
      await expect(host.page.getByText('2/2 可播放')).toBeVisible()
      const wire = await host.page.evaluate(() =>
        Reflect.get(window, 'transfers').at(-1),
      )
      expect(wire).toEqual({ offset, sent: size - offset, consistent: true })
      console.log('续传', {
        size,
        ...wire,
        peak,
        verifyAndConnectMs: verified - resume,
        remainingMs: Date.now() - verified,
      })
      // Exercise the browser download path without opening a native picker.
      await guest.page.evaluate(() => {
        Object.defineProperty(window, 'showSaveFilePicker', {
          value: undefined,
        })
      })
      const downloading = guest.page.waitForEvent('download', {
        timeout: 60_000,
      })
      await guest.page.getByRole('button', { name: '保存视频' }).click()
      const download = await downloading
      const hash = async (file: string) => {
        const digest = createHash('sha256')
        for await (const chunk of createReadStream(file)) digest.update(chunk)
        return digest.digest('hex')
      }
      expect(await hash((await download.path())!)).toBe(await hash(path))
    } finally {
      await cdp.detach()
      await host.page.close()
      await profile.close()
      await cleanup()
    }
  })
}

test('P2P 0005 两名成员并行接收，一人刷新再中断，另一人独立完成，换片清理旧断点 @files', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  const { path, cleanup } = await sizedVideo(129)
  const host = await RoomHelper.open(browser)
  const first = await RoomHelper.open(browser)
  const second = await RoomHelper.open(browser)
  const firstCard = (page: Page) =>
    page.getByRole('region', { name: /文件传输，分享给 成员甲/ }).last()
  try {
    const { url } = await host.createRoom('房主用户')
    await first.joinRoom(url, '成员甲')
    await second.joinRoom(url, '成员乙')
    await host.injectVideoFile(path)
    await host.openSharePicker()
    const picker = host.page.getByRole('dialog', { name: '分享影片' })
    await picker.getByLabel('邀请 成员甲').check()
    await picker.getByLabel('邀请 成员乙').check()
    await picker.getByRole('button', { name: '邀请 2 位成员' }).click()
    await Promise.all([holdProgress(first.page), holdProgress(second.page)])
    await Promise.all([first.acceptTransfer(), second.acceptTransfer()])
    const [offset] = await Promise.all([
      pausedAfter(first.page),
      pausedAfter(second.page),
    ])
    await first.page.reload()
    await expect(firstCard(first.page)).toContainText('本机已暂存', {
      timeout: 20_000,
    })
    await expect(firstCard(second.page)).not.toContainText('本机已暂存')
    await expect(firstCard(host.page)).not.toContainText('本机已暂存')
    await holdProgress(first.page)
    await firstCard(host.page)
      .getByRole('button', { name: '重新分享当前视频' })
      .click()
    await firstCard(first.page)
      .getByRole('button', { name: '继续接收' })
      .click()
    await pausedAfter(first.page, offset)
    await first.page.reload()
    await expect(firstCard(first.page)).toContainText('本机已暂存', {
      timeout: 20_000,
    })
    await second.page.evaluate(() => Reflect.get(window, 'releaseProgress')())
    await expect(
      second.page.getByRole('region', { name: /文件传输，分享给 成员乙/ }),
    ).toContainText('视频传输完成', { timeout: 60_000 })
    await expect(host.page.getByText('2/3 可播放')).toBeVisible()
    expect((await onlyRecord(first.page)).bytes).toBeGreaterThan(offset)
    await host.injectVideoFile(testVideo)
    await expect.poll(() => countRecords(first.page)).toBe(0)
    await expect(first.page.getByText(/本机已暂存/)).toHaveCount(0)
  } finally {
    await Promise.all([
      host.page.close(),
      first.page.close(),
      second.page.close(),
    ])
    await cleanup()
  }
})

test('P2P 0005 误后退保留暂存，被房主移除后自动清除 @files', async ({
  browser,
}) => {
  test.setTimeout(60_000)
  const { path, cleanup } = await sizedVideo(129)
  const host = await RoomHelper.open(browser)
  const guest = await RoomHelper.open(browser)
  try {
    const { url } = await host.createRoom('房主用户')
    await guest.joinRoom(url, '成员')
    await host.injectVideoFile(path)
    await holdProgress(guest.page)
    await host.shareVideo()
    await guest.acceptTransfer()
    const bytes = await pausedAfter(guest.page)
    await host.page.goBack()
    await expect(guest.page.getByText(/房主暂时离线/)).toBeVisible()
    await host.page.getByRole('button', { name: /回到房间/ }).click()
    await expect(card(guest.page)).toContainText('本机已暂存', {
      timeout: 15_000,
    })
    expect((await onlyRecord(guest.page)).bytes).toBeGreaterThanOrEqual(bytes)
    await host.page.getByRole('button', { name: '移除成员 成员' }).click()
    await host.page.getByRole('button', { name: '确认移除' }).click()
    await expect.poll(() => countRecords(guest.page)).toBe(0)
  } finally {
    await guest.page.close()
    await host.page.close()
    await cleanup()
  }
})

test('P2P 0005 从首页清理本机临时存储，另一页的邀请立即回到普通接收 @files', async ({
  browser,
}) => {
  test.setTimeout(90_000)
  const { path, size, cleanup } = await sizedVideo(129)
  const host = await RoomHelper.open(browser)
  const context = await browser.newContext()
  const guest = new RoomHelper(await context.newPage())
  try {
    const { url } = await host.createRoom('房主用户')
    await guest.joinRoom(url, '成员')
    await host.injectVideoFile(path)
    await watchWire(host.page)
    await holdProgress(guest.page)
    await host.shareVideo()
    await guest.acceptTransfer()
    await pausedAfter(guest.page)
    await guest.page.reload()
    const offer = card(guest.page)
    await expect(offer).toContainText('本机已暂存', { timeout: 20_000 })
    await host.page
      .getByRole('button', { name: '重新分享当前视频' })
      .last()
      .click()
    await expect(offer).toContainText('继续接收')
    const home = await context.newPage()
    await home.goto('/')
    await home.getByRole('button', { name: '入房后会自动上报什么？' }).click()
    await home.getByText('本机临时存储').click()
    await home.getByRole('button', { name: '清理临时文件' }).click()
    await home.getByRole('button', { name: '确认清理' }).click()
    await expect(home.getByText(/已清理约/)).toBeVisible()
    await expect(
      offer.getByRole('button', { name: '接受', exact: true }),
    ).toBeVisible()
    await expect(offer).not.toContainText('继续接收')
    await guest.acceptTransfer()
    await expect(offer.getByRole('status')).toHaveText('视频传输完成', {
      timeout: 60_000,
    })
    expect(
      await host.page.evaluate(() => Reflect.get(window, 'transfers').at(-1)),
    ).toEqual({ offset: 0, sent: size, consistent: true })
    // Keep an export open through player teardown. Use a sandbox destination
    // outside the transfer directory, without touching the user's file system.
    await guest.page.evaluate(() => {
      Object.defineProperty(window, 'showSaveFilePicker', {
        value: async () => {
          const root = await navigator.storage.getDirectory()
          const file = await root.getFileHandle('saved.mp4', { create: true })
          await new Promise<void>(finishExport =>
            Object.assign(window, { finishExport }),
          )
          return file
        },
      })
    })
    await guest.page.getByRole('button', { name: '保存视频' }).click()
    await guest.page.waitForFunction(
      () => !!Reflect.get(window, 'finishExport'),
    )
    await guest.page.getByRole('button', { name: '离开房间' }).click()
    await guest.page
      .getByRole('button', { name: '入房后会自动上报什么？' })
      .click()
    await guest.page.getByText('本机临时存储').click()
    await expect(
      guest.page.getByText(/视频暂存占用约 129 MB，其中 0 B 可清理/),
    ).toBeVisible()
    await expect(guest.page.getByText('清理临时文件')).toBeDisabled()
    await guest.page.evaluate(() => Reflect.get(window, 'finishExport')())
    await expect.poll(() => countRecords(guest.page)).toBe(0)
    await guest.page.getByText('重新统计').click()
    await expect(guest.page.getByText(/视频暂存占用约 0 B/)).toBeVisible()
    expect(
      await guest.page.evaluate(async () => {
        const root = await navigator.storage.getDirectory()
        return (await (await root.getFileHandle('saved.mp4')).getFile()).size
      }),
    ).toBe(size)
  } finally {
    await context.close()
    await host.page.close()
    await cleanup()
  }
})
