import { expect, test, webkit, type Page } from '@playwright/test'

const scope = {
  instanceId: 'room',
  receiver: 'guest',
  sender: 'host',
  revision: 7,
}
const id = 'c'.repeat(32)
const MiB = 1024 ** 2

async function open(page: Page, continuing = false) {
  return page.evaluate(
    async ({ scope, id, continuing }) => {
      const path = '/src/features/transfer/FileReceiver.ts'
      const { FileReceiver } = await import(path)
      const store = '/src/features/transfer/resumeStore.ts'
      const previous =
        continuing && (await (await import(store)).findResume(scope))
      const receiver = await FileReceiver.open(
        {
          name: 'file.mp4',
          type: 'video/mp4',
          sha256: 'a'.repeat(64),
          size: 132 * 1024 ** 2,
        },
        id,
        undefined,
        undefined,
        {
          scope,
          transferId: continuing ? 'again' : 'initial',
          ...(continuing && {
            decision: { ...previous, id, action: 'continue' },
          }),
        },
      )
      Object.assign(window, { receiver })
      return receiver.bytesReceived as number
    },
    { scope, id, continuing },
  )
}

const append = (page: Page, size = MiB) =>
  page.evaluate(async length => {
    const receiver = Reflect.get(window, 'receiver')
    await receiver.append(new Uint8Array(length).fill(3).buffer)
    return receiver.bytesReceived as number
  }, size)

const interrupt = (page: Page) =>
  page.evaluate(async () => {
    await Reflect.get(window, 'receiver').dispose(true)
  })

const checkpoint = (page: Page) =>
  page.evaluate(async scope => {
    const path = '/src/features/transfer/resumeStore.ts'
    const { findResume } = await import(path)
    const result = await findResume(scope)
    return (
      result && {
        bytes: result.bytes,
        expires: result.expiresAt,
        disk: result.disk,
      }
    )
  }, scope)

async function diskBytes(page: Page) {
  return page.evaluate(async id => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('local-party-transfers')
    try {
      const file = await dir.getFileHandle('resume-' + id)
      return (await file.getFile()).size
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError')
        return null
      throw error
    }
  }, id)
}

test('P2P 0005 活动锁跨标签页保护，30 分钟从中断开始，无进度重试不续期 @files', async ({
  page,
  context,
}) => {
  await page.clock.install()
  await page.goto('/')
  expect(await open(page)).toBe(0)
  expect(await append(page)).toBe(MiB)
  await page.clock.fastForward(31 * 60_000)
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
  const peer = await context.newPage()
  await peer.goto('/')
  await expect(open(peer, true)).rejects.toThrow(/另一页面/)
  expect(await append(page)).toBe(2 * MiB)
  await interrupt(page)
  const saved = await checkpoint(page)
  expect(saved).toMatchObject({ bytes: 2 * MiB, disk: true })
  await page.clock.fastForward(29 * 60_000)
  expect(await open(page, true)).toBe(2 * MiB)
  await interrupt(page)
  expect(await checkpoint(page)).toEqual(saved)
  expect(await diskBytes(page)).toBe(2 * MiB)
  await page.clock.fastForward(61_000)
  await expect.poll(() => checkpoint(page)).toBeUndefined()
  expect(await diskBytes(page)).toBeNull()
  await expect(open(page, true)).rejects.toThrow(/失效/)
})

test('P2P 0005 到期删除遇到临时文件占用，不刷新也会补清 @files', async ({
  page,
}) => {
  await page.clock.install()
  await page.goto('/')
  await open(page)
  await append(page)
  await interrupt(page)
  await page.evaluate(id => {
    const proto = FileSystemDirectoryHandle.prototype
    const remove = proto.removeEntry
    proto.removeEntry = async function (name, options) {
      if (name !== 'resume-' + id) return remove.call(this, name, options)
      proto.removeEntry = remove
      Object.assign(window, { deletionAttempted: true })
      throw new DOMException('Busy', 'NoModificationAllowedError')
    }
  }, id)
  await page.clock.fastForward(30 * 60_000 + 1000)
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, 'deletionAttempted')))
    .toBe(true)
  expect(await diskBytes(page)).toBe(MiB)
  await page.clock.fastForward(61_000)
  await expect.poll(() => checkpoint(page)).toBeUndefined()
  expect(await diskBytes(page)).toBeNull()
})

test('P2P 0005 页面关闭期间到期，重开首页补清未交付的文件 @files', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await open(page)
  await append(page)
  await page.close()
  const next = await context.newPage()
  await next.clock.install({ time: new Date(Date.now() + 31 * 60_000) })
  await next.goto('/')
  await expect.poll(() => checkpoint(next)).toBeUndefined()
  expect(await diskBytes(next)).toBeNull()
})

// Linux WebKit's ephemeral contexts reject both OPFS handles and IndexedDB Blobs.
// Use a fresh, disposable profile for only these two recovery tests.
const recovery = test.extend({
  page: async ({ page, browserName, baseURL, launchOptions }, providePage) => {
    if (browserName !== 'webkit') return providePage(page)
    const context = await webkit.launchPersistentContext('', {
      ...launchOptions,
      ...(baseURL && { baseURL }),
    })
    try {
      await providePage(context.pages()[0] ?? (await context.newPage()))
    } finally {
      await context.close()
    }
  },
})

for (const disk of [true, false]) {
  const storage = disk ? 'OPFS' : 'IndexedDB'
  const title = `@webkit-diagnostics P2P 0005 ${storage} 事务中止与分段损坏回退到连续校验边界 @files`
  recovery(title, async ({ page }) => {
    if (!disk)
      await page.addInitScript(() => {
        // WebKit may replace navigator.storage between calls.
        Object.defineProperty(StorageManager.prototype, 'getDirectory', {
          value: undefined,
        })
      })
    await page.goto('/')
    if (!disk)
      expect(
        await page.evaluate(() => typeof navigator.storage.getDirectory),
      ).toBe('undefined')
    await open(page)
    for (let i = 1; i <= 3; i++) expect(await append(page)).toBe(i * MiB)
    // Fail the metadata transaction after the data write has begun.
    await page.evaluate(async () => {
      const original = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (value, key) {
        const result = original.call(this, value, key)
        if (this.name === 'files') this.transaction.abort()
        return result
      }
      try {
        await Reflect.get(window, 'receiver').append(new ArrayBuffer(1024 ** 2))
        throw new Error('expected a failed write')
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('临时存储'))
          throw error
      } finally {
        IDBObjectStore.prototype.put = original
      }
    })
    expect(await checkpoint(page)).toMatchObject({ bytes: 3 * MiB, disk })
    await interrupt(page)
    if (disk) expect(await diskBytes(page)).toBe(4 * MiB)
    const dialog = await showStorage(page)
    await expect(dialog).toContainText(`占用约 ${disk ? 4 : 3} MB`)
    await dialog.getByRole('button', { name: '关闭' }).click()
    if (!disk) {
      // A Blob may report the expected size while returning a short read.
      const first = await page.evaluate(async id => {
        const path = '/src/features/transfer/resumeStore.ts'
        const blob = await (await import(path)).block(id, 0)
        return (
          blob && {
            size: blob.size,
            read: (await blob.arrayBuffer()).byteLength,
          }
        )
      }, id)
      expect
        .soft(first, '中止下一笔事务后首块仍可完整读回')
        .toEqual({ size: MiB, read: MiB })
    }
    expect(await open(page, true)).toBe(3 * MiB)
    await interrupt(page)
    if (disk) expect(await diskBytes(page)).toBe(3 * MiB)
    await page.evaluate(
      async ({ disk, id, size }) => {
        if (disk) {
          const root = await navigator.storage.getDirectory()
          const dir = await root.getDirectoryHandle('local-party-transfers')
          const handle = await dir.getFileHandle('resume-' + id)
          const writer = await handle.createWritable({
            keepExistingData: true,
          })
          await writer.write({
            type: 'write',
            position: size + 42,
            data: new Uint8Array([0]),
          })
          await writer.close()
        } else {
          await new Promise<void>((resolve, reject) => {
            const request = indexedDB.open('local-party-resume')
            request.onsuccess = () => {
              const tx = request.result.transaction('blocks', 'readwrite')
              tx.objectStore('blocks').put(new Blob([new ArrayBuffer(size)]), [
                id,
                size,
              ])
              tx.oncomplete = () => resolve()
              tx.onabort = () => reject(tx.error)
              request.result.close()
            }
          })
        }
      },
      { disk, id, size: MiB },
    )
    expect(await open(page, true)).toBe(MiB)
    expect(await append(page)).toBe(2 * MiB)
    expect(await append(page, 123)).toBe(2 * MiB)
    await interrupt(page)
    await page.reload()
    expect(await open(page, true)).toBe(2 * MiB)
    await page.evaluate(async () => {
      await Reflect.get(window, 'receiver').dispose()
    })
    expect(await checkpoint(page)).toBeUndefined()
    if (disk) expect(await diskBytes(page)).toBeNull()
  })
}

test('P2P 0005 旧卡不能从头覆盖或删除另一页已推进的暂存 @files', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await open(page)
  await append(page)
  await interrupt(page)
  const remember = () =>
    page.evaluate(async scope => {
      const path = '/src/features/transfer/resumeStore.ts'
      const { findResume } = await import(path)
      return findResume(scope)
    }, scope)
  const old = await remember()
  const peer = await context.newPage()
  await peer.goto('/')
  expect(await open(peer, true)).toBe(MiB)
  await append(peer)
  await interrupt(peer)
  const actions = await page.evaluate(
    async ({ scope, id, old }) => {
      const storePath = '/src/features/transfer/resumeStore.ts'
      const receiverPath = '/src/features/transfer/FileReceiver.ts'
      const { discardResume } = await import(storePath)
      const { FileReceiver } = await import(receiverPath)
      const deleted = await discardResume(old)
      try {
        await FileReceiver.open(
          {
            name: 'file.mp4',
            type: 'video/mp4',
            size: old.size,
            sha256: old.sha256,
          },
          id,
          undefined,
          undefined,
          {
            scope,
            transferId: 'stale',
            decision: { ...old, action: 'restart' },
          },
        )
        return { deleted, restart: 'unexpected' }
      } catch (error) {
        return { deleted, restart: error instanceof Error ? error.message : '' }
      }
    },
    { scope, id, old },
  )
  expect(actions).toEqual({
    deleted: false,
    restart: expect.stringContaining('失效'),
  })
  expect(await remember()).toMatchObject({
    bytes: 2 * MiB,
    transferId: 'again',
  })
  expect(await diskBytes(page)).toBe(2 * MiB)
})

test('P2P 0005 暂存文件丢失时拒绝沿用旧进度，允许重新接收 @files', async ({
  page,
}) => {
  await page.goto('/')
  await open(page)
  await append(page)
  await interrupt(page)
  await page.evaluate(async id => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('local-party-transfers')
    await dir.removeEntry('resume-' + id)
  }, id)
  await expect(open(page, true)).rejects.toThrow(/没有可复用/)
  expect(await checkpoint(page)).toBeUndefined()
  expect(await open(page)).toBe(0)
  await interrupt(page)
  expect(await diskBytes(page)).toBeNull()
})

test('P2P 0005 进度库不可用时保留单页接收能力，续传不得悄悄从头写 @files', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name, version) {
      if (name === 'local-party-resume')
        throw new DOMException('Disabled', 'SecurityError')
      return original.call(this, name, version)
    }
  })
  await page.goto('/')
  expect(await open(page)).toBe(0)
  expect(await append(page, 100)).toBe(100)
  await interrupt(page)
  await expect(
    page.evaluate(
      async ({ scope, id }) => {
        const path = '/src/features/transfer/FileReceiver.ts'
        const { FileReceiver } = await import(path)
        await FileReceiver.open(
          {
            name: 'file.mp4',
            type: 'video/mp4',
            size: 132 * 1024 ** 2,
            sha256: 'a'.repeat(64),
          },
          id,
          undefined,
          undefined,
          {
            scope,
            transferId: 'later',
            decision: {
              id,
              transferId: 'old',
              bytes: 1024,
              action: 'continue',
            },
          },
        )
      },
      { scope, id },
    ),
  ).rejects.toThrow(/无法读取本机暂存/)
})

async function showStorage(page: Page) {
  const entry = page.getByText('本机临时存储', { exact: true })
  await expect(entry).toBeHidden()
  await page.getByRole('button', { name: '入房后会自动上报什么？' }).click()
  const dialog = page.getByRole('dialog', { name: '数据与隐私' })
  await expect(dialog.getByText('清理临时文件')).toBeHidden()
  await entry.click()
  await expect(dialog.getByText('重新统计')).toBeVisible()
  return dialog
}

for (const disk of [true, false]) {
  test(`P2P 0005 本机临时存储 ${disk ? '桌面 OPFS' : '手机宽度 IndexedDB'} 查占用、取消与确认清理 @files`, async ({
    page,
  }) => {
    if (!disk) {
      await page.setViewportSize({ width: 375, height: 812 })
      await page.addInitScript(() => {
        Object.defineProperty(navigator.storage, 'getDirectory', {
          value: undefined,
        })
      })
    }
    await page.goto('/')
    await open(page)
    await append(page)
    await interrupt(page)
    const saved = await checkpoint(page)
    const dialog = await showStorage(page)
    await expect(dialog).toContainText('视频暂存占用约 1 MB，其中 1 MB 可清理')
    const clean = dialog.getByText('清理临时文件')
    await clean.click()
    await expect(dialog).toContainText('预计释放约 1 MB')
    await expect(dialog).toContainText('未收完的视频需要从头接收')
    await dialog.getByText('取消').click()
    expect(await checkpoint(page)).toEqual(saved)
    await clean.click()
    await dialog.getByText('确认清理').click()
    await expect(dialog).toContainText('已清理约 1 MB')
    await expect(dialog).toContainText('视频暂存占用约 0 B，其中 0 B 可清理')
    await expect(clean).toBeDisabled()
    expect(await checkpoint(page)).toBeUndefined()
    if (disk) expect(await diskBytes(page)).toBeNull()
    else
      expect(
        await page.evaluate(async id => {
          const path = '/src/features/transfer/resumeStore.ts'
          return (await (await import(path)).blocks(id)).length
        }, id),
      ).toBe(0)
  })
}

test('P2P 0005 本机临时存储确认期间另一页恢复，跳过占用和已推进的暂存 @files', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await open(page)
  await append(page)
  await interrupt(page)
  const peer = await context.newPage()
  await peer.goto('/')
  const dialog = await showStorage(page)
  const clean = dialog.getByText('清理临时文件')
  const confirm = dialog.getByText('确认清理')
  await clean.click()
  expect(await open(peer, true)).toBe(MiB)
  await confirm.click()
  await expect(dialog).toContainText('已跳过')
  await expect(dialog).toContainText('视频暂存占用约 1 MB，其中 0 B 可清理')
  await expect(clean).toBeDisabled()
  await interrupt(peer)
  await dialog.getByText('重新统计').click()
  await clean.click()
  await open(peer, true)
  await append(peer)
  await interrupt(peer)
  await confirm.click()
  await expect(dialog).toContainText('已跳过')
  await expect(dialog).toContainText('视频暂存占用约 2 MB，其中 2 MB 可清理')
  expect(await diskBytes(page)).toBe(2 * MiB)
})

test('P2P 0005 本机临时存储删除失败保留记录，无法判断锁时不显示假零值 @files', async ({
  page,
}) => {
  await page.goto('/')
  await open(page)
  await append(page)
  await interrupt(page)
  const saved = await checkpoint(page)
  const dialog = await showStorage(page)
  await page.evaluate(() => {
    FileSystemDirectoryHandle.prototype.removeEntry = async () => {
      throw new DOMException('Busy', 'NoModificationAllowedError')
    }
  })
  await dialog.getByText('清理临时文件').click()
  await dialog.getByText('确认清理').click()
  await expect(dialog).toContainText('1 项清理失败')
  await expect(dialog).toContainText('其中 1 MB 可清理')
  expect(await checkpoint(page)).toEqual(saved)
  await page.evaluate(() => {
    navigator.locks.query = async () => {
      throw new DOMException('Disabled', 'SecurityError')
    }
  })
  await dialog.getByText('重新统计').click()
  await expect(dialog).toContainText('无法读取')
  await expect(dialog).not.toContainText('占用约')
  await expect(dialog.getByText('清理临时文件')).toBeDisabled()
})

test('P2P 0005 本机临时存储只清理识别出的闲置文件，保留其他文件和偏好 @files', async ({
  page,
}) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const dir = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('local-party-transfers', { create: true })
    for (const name of [
      'b'.repeat(32),
      'resume-not-a-temporary-id',
      'saved.mp4',
    ]) {
      const stream = await (
        await dir.getFileHandle(name, { create: true })
      ).createWritable()
      await stream.write(new Uint8Array(1024))
      await stream.close()
    }
    localStorage.setItem('test-pref', 'keep')
  })
  const dialog = await showStorage(page)
  await expect(dialog).toContainText('视频暂存占用约 1 KB，其中 1 KB 可清理')
  await expect(dialog).not.toContainText('无法读取')
  await dialog.getByText('清理临时文件').click()
  await expect(dialog).not.toContainText('未收完的视频')
  await dialog.getByText('确认清理').click()
  await expect(dialog).toContainText('已清理约 1 KB')
  await expect(dialog.getByText('清理临时文件')).toBeDisabled()
  expect(
    await page.evaluate(async () => {
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('local-party-transfers')
      const names = []
      for await (const name of dir.keys()) names.push(name)
      return { names: names.sort(), pref: localStorage.getItem('test-pref') }
    }),
  ).toEqual({ names: ['resume-not-a-temporary-id', 'saved.mp4'], pref: 'keep' })
})

test('P2P 0005 双击清理按钮右侧也不能触发确认删除 @files', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('local-party-transfers', {
      create: true,
    })
    const stream = await (
      await dir.getFileHandle('d'.repeat(32), { create: true })
    ).createWritable()
    await stream.write(new Uint8Array(1024))
    await stream.close()
  })
  const dialog = await showStorage(page)
  const clean = dialog.getByRole('button', { name: '清理临时文件' })
  const box = (await clean.boundingBox())!
  await clean.dblclick({ position: { x: box.width - 23, y: box.height / 2 } })
  const cancel = dialog.getByRole('button', { name: '取消' })
  if (await cancel.isVisible()) await cancel.click()
  await expect(clean).toBeEnabled()
  await expect(dialog).toContainText('其中 1 KB 可清理')
  await clean.click()
  await expect(cancel).toBeFocused()
  const confirm = await dialog
    .getByRole('button', { name: '确认清理' })
    .boundingBox()
  expect(confirm!.x).toBeGreaterThan(box.x + box.width)
})
