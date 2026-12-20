import { expect, test } from '@playwright/test'

test('P2P 0005 取消后物理删除失败，刷新后也不能用同一断点继续 @files', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const proto = FileSystemDirectoryHandle.prototype
    const remove = proto.removeEntry
    proto.removeEntry = async function (name, options) {
      if (name.startsWith('resume-')) {
        Object.assign(window, { attemptedRemoval: true })
        throw new DOMException('Busy', 'NoModificationAllowedError')
      }
      await remove.call(this, name, options)
    }
  })
  await page.goto('/')
  const saved = await page.evaluate(async () => {
    const path = '/src/features/transfer/FileReceiver.ts'
    const { FileReceiver } = await import(path)
    const scope = {
      instanceId: 'room',
      receiver: 'recipient',
      sender: 'host',
      revision: 1,
    }
    const file = {
      size: 132 * 1024 ** 2,
      sha256: 'e'.repeat(64),
      type: 'video/mp4',
      name: 'test.mp4',
    }
    const id = 'c'.repeat(32)
    const request = { scope, transferId: 'initial' }
    const receiver = await FileReceiver.open(
      file,
      id,
      undefined,
      undefined,
      request,
    )
    await receiver.append(new ArrayBuffer(1024 ** 2))
    const store = '/src/features/transfer/resumeStore.ts'
    const { findResume } = await import(store)
    const original = await findResume(scope)
    await receiver.dispose(false).catch(() => {})
    return { scope, file, original }
  })
  expect(saved.original).toMatchObject({ bytes: 1024 ** 2, disk: true })
  await page.reload()
  // Let the launch sweep finish before checking the refusal. A busy lock
  // alone would not prove that the cancellation survived the reload.
  await page.waitForFunction(
    async () =>
      Reflect.get(window, 'attemptedRemoval') &&
      !(await navigator.locks.query()).held?.length,
  )
  const result = await page.evaluate(async ({ scope, file, original }) => {
    const path = '/src/features/transfer/FileReceiver.ts'
    const { FileReceiver } = await import(path)
    const request = {
      scope,
      transferId: 'new',
      decision: { ...original, action: 'continue' },
    }
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('local-party-transfers')
    const orphan = await dir.getFileHandle('resume-' + original.id)
    const bytes = (await orphan.getFile()).size
    try {
      const receiver = await FileReceiver.open(
        file,
        'd'.repeat(32),
        undefined,
        undefined,
        request,
      )
      await receiver.dispose(true)
      return { bytes, reason: 'continued' }
    } catch (error) {
      return { bytes, reason: String(error) }
    }
  }, saved)
  expect(result.bytes).toBe(1024 ** 2)
  expect(result.reason).toContain('暂存已失效')
})
