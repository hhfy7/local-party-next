import { expect, test, type Page } from '@playwright/test'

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

for (const disk of [true, false]) {
  test(`P2P 0005 ${disk ? 'OPFS' : 'IndexedDB'} 事务中止与分段损坏回退到连续校验边界 @files`, async ({
    page,
  }) => {
    if (!disk)
      await page.addInitScript(() => {
        Object.defineProperty(navigator.storage, 'getDirectory', {
          value: undefined,
        })
      })
    await page.goto('/')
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
    expect(await open(page, true)).toBe(3 * MiB)
    await interrupt(page)
    if (disk) expect(await diskBytes(page)).toBe(3 * MiB)
    await page.evaluate(
      async ({ disk, id, size }) => {
        if (disk) {
          const root = await navigator.storage.getDirectory()
          const dir = await root.getDirectoryHandle('local-party-transfers')
          const handle = await dir.getFileHandle('resume-' + id)
          const writer = await handle.createWritable({ keepExistingData: true })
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
