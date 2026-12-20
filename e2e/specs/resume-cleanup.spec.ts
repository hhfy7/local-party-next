import { expect, test, type Page } from '@playwright/test'

const modulePath = '/src/features/transfer/resumeStore.ts'
const record = {
  id: 'a'.repeat(32),
  transferId: 'previous',
  instanceId: 'screening',
  revision: 4,
  sender: 'host',
  receiver: 'guest',
  size: 8192,
  sha256: 'b'.repeat(64),
  disk: true,
  bytes: 1024,
  expiresAt: 0,
}

// Keep the foreground page alive and avoid relying on navigation or focus
// events for a retry. Start the site's cleaner only after placing the fixtures.
async function blank(page: Page) {
  await page.clock.install()
  await page.route('**/cleanup-test', route =>
    route.fulfill({ contentType: 'text/html', body: '<main></main>' }),
  )
  await page.goto('/cleanup-test')
}

const current = (page: Page) =>
  page.evaluate(
    async ({ modulePath, record }) => {
      const store = await import(modulePath)
      return store.findResume(record)
    },
    { modulePath, record },
  )

test('P2P 0005 首次枚举失败时不删孤立文件，恢复后定时回收无主分块与文件 @files', async ({
  page,
}) => {
  await blank(page)
  await page.evaluate(
    async ({ modulePath, record }) => {
      const store = await import(modulePath)
      const dir = await store.diskDirectory()
      await store.diskFile(record, true)
      await dir.getFileHandle('saved.mp4', { create: true })
      await store.saveResume(
        { ...record, id: 'b'.repeat(32), disk: false },
        { offset: 0, size: 1024, digest: 'hash' },
        new Blob([new Uint8Array(1024)]),
      )
      await store.saveResume({
        ...record,
        id: 'c'.repeat(32),
        expiresAt: Date.now() + store.RESUME_TTL,
      })
      const proto = IDBObjectStore.prototype
      const get = proto.getAll
      proto.getAll = function () {
        proto.getAll = get
        Object.assign(window, { attempted: true })
        throw new Error('Unavailable')
      }
      const cleanup = await import(
        modulePath.replace('resumeStore', 'resumeCleanup')
      )
      cleanup.startResumeCleanup()
    },
    { modulePath, record },
  )
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, 'attempted')))
    .toBe(true)
  const remaining = () =>
    page.evaluate(
      async ({ modulePath, record }) => {
        const store = await import(modulePath)
        const dir = await store.diskDirectory()
        const names = []
        for await (const name of dir.keys()) names.push(name)
        const id = 'b'.repeat(32)
        return [
          names.sort(),
          (await store.blocks(id)).length,
          (await store.segments(id)).length,
          (await store.findResume(record))?.id,
        ]
      },
      { modulePath, record },
    )
  expect(await remaining()).toEqual([
    ['resume-' + record.id, 'saved.mp4'],
    1,
    1,
    'c'.repeat(32),
  ])
  await page.clock.fastForward(61_000)
  await expect.poll(remaining).toEqual([['saved.mp4'], 0, 0, 'c'.repeat(32)])
})

test('P2P 0005 提前清理删除失败，旧断点失效且无须等待 30 分钟 @files', async ({
  page,
}) => {
  await blank(page)
  await page.evaluate(
    async ({ modulePath, record }) => {
      const store = await import(modulePath)
      await store.saveResume({
        ...record,
        expiresAt: Date.now() + store.RESUME_TTL,
      })
      await store.diskFile(record, true)
      const proto = FileSystemDirectoryHandle.prototype
      const remove = proto.removeEntry
      proto.removeEntry = async function () {
        proto.removeEntry = remove
        Object.assign(window, { attempted: true })
        throw new DOMException('busy', 'NoModificationAllowedError')
      }
      const cleanup = await import(
        modulePath.replace('resumeStore', 'resumeCleanup')
      )
      cleanup.startResumeCleanup()
      cleanup.forgetResumes(record.instanceId, record.receiver)
    },
    { modulePath, record },
  )
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, 'attempted')))
    .toBe(true)
  const old = await current(page)
  expect(old?.expiresAt ?? 0).toBe(0)
  await page.clock.fastForward(61_000)
  await expect.poll(() => current(page)).toBeUndefined()
})

for (const bytes of [0, record.size]) {
  test(`P2P 0005 另一页关闭释放 ${bytes ? '播放中' : '零进度'} 的锁后自动回收 @files`, async ({
    page,
    context,
  }) => {
    await blank(page)
    const peer = await context.newPage()
    await blank(peer)
    await page.evaluate(async modulePath => {
      const locks = navigator.locks
      const request = locks.request.bind(locks)
      Object.defineProperty(locks, 'request', {
        value: (...args: unknown[]) => {
          if (String(args[0]).includes('resume:'))
            Object.assign(window, { checked: true })
          return Reflect.apply(request, locks, args)
        },
      })
      const cleanup = await import(
        modulePath.replace('resumeStore', 'resumeCleanup')
      )
      cleanup.startResumeCleanup()
    }, modulePath)
    await peer.evaluate(
      async ({ modulePath, record, bytes }) => {
        const store = await import(modulePath)
        store.observeOtherTabs()
        const unlock = await store.lockResume(record)
        if (!unlock) throw new Error('missing lock')
        await store.saveResume({ ...record, bytes })
        await store.diskFile(record, true)
      },
      { modulePath, record, bytes },
    )
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, 'checked')))
      .toBe(true)
    expect(await current(page)).toMatchObject({ bytes })
    await peer.close()
    await page.clock.fastForward(61_000)
    await expect.poll(() => current(page)).toBeUndefined()
  })
}

test('P2P 0005 孤立文件仅在索引可读且所有接收页释放后允许清理，恢复索引后仍受保护 @files', async ({
  page,
}) => {
  await blank(page)
  const state = await page.evaluate(
    async ({ modulePath, record }) => {
      const store = await import(modulePath)
      const { inspectTemporaryStorage, clearTemporaryStorage } = await import(
        modulePath.replace('resumeStore', 'temporaryFiles')
      )
      const handle = await store.diskFile(record, true)
      const stream = await handle.createWritable()
      await stream.write(new Uint8Array(record.bytes))
      await stream.close()
      const release = await store.lockResume(record)
      const busy = await inspectTemporaryStorage()
      release()
      await navigator.locks.request(store.orphanLock, () => {})
      const idle = await inspectTemporaryStorage()
      await store.saveResume({
        ...record,
        expiresAt: Date.now() + store.RESUME_TTL,
      })
      const changed = await clearTemporaryStorage(idle)
      const size = (await handle.getFile()).size
      await store.saveResume({
        ...record,
        id: 'c'.repeat(32),
        expiresAt: Date.now() + store.RESUME_TTL,
      })
      const deleted = await clearTemporaryStorage(
        await inspectTemporaryStorage(),
      )
      return [
        busy.reclaimable,
        idle.reclaimable,
        changed.skipped,
        size,
        deleted.removed,
      ]
    },
    { modulePath, record },
  )
  expect(state).toEqual([0, 1024, 1, 1024, 1024])
})
