import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

for (const limit of [16 * 1024, 64 * 1024]) {
  test(`P2P 协商 ${limit} B 时边界文件逐字节一致`, async ({ page }) => {
    await page.goto('/')
    const results = await page.evaluate(async limit => {
      const path = '/src/features/transfer/FileSender.ts'
      const { FileSender } = await import(path)
      const source = new RTCPeerConnection({ iceServers: [] })
      const target = new RTCPeerConnection({ iceServers: [] })
      async function gather(
        pc: RTCPeerConnection,
        description: RTCSessionDescriptionInit,
      ) {
        await pc.setLocalDescription(description)
        if (pc.iceGatheringState !== 'complete')
          await new Promise<void>(resolve => {
            pc.onicegatheringstatechange = () => {
              if (pc.iceGatheringState === 'complete') resolve()
            }
          })
        return pc.localDescription!
      }
      try {
        const incoming = new Promise<RTCDataChannel>(resolve => {
          target.ondatachannel = event => resolve(event.channel)
        })
        const send = source.createDataChannel('file')
        const ready = new Promise<void>(resolve => {
          send.onopen = () => resolve()
        })
        await target.setRemoteDescription(
          await gather(source, await source.createOffer()),
        )
        const answer = await gather(target, await target.createAnswer())
        await source.setRemoteDescription({
          type: 'answer',
          sdp: answer.sdp.replace(
            /a=max-message-size:\d+/,
            'a=max-message-size:' + limit,
          ),
        })
        const recv = await incoming
        recv.binaryType = 'arraybuffer'
        await ready
        const checks = []
        for (const size of [1, limit, limit + 1, 256 * 1024]) {
          const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251)
          const parts: ArrayBuffer[] = []
          await new Promise<void>((resolve, reject) => {
            let count = 0
            recv.onmessage = ({ data }) => {
              parts.push(data)
              count += data.byteLength
              if (count >= size) resolve()
            }
            new FileSender(
              new File([bytes], 'sample'),
              send,
              source.sctp?.maxMessageSize,
              reject,
            ).start()
          })
          const digest = async (data: ArrayBuffer) =>
            Array.from(
              new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
            ).join(',')
          checks.push(
            (await digest(bytes.buffer)) ===
              (await digest(await new Blob(parts).arrayBuffer())),
          )
        }
        return { limit: source.sctp?.maxMessageSize, checks }
      } finally {
        source.close()
        target.close()
      }
    }, limit)
    expect(results).toEqual({ limit, checks: [true, true, true, true] })
  })
}

test('P2P 本地暂存回收保留其他标签页的活文件，关闭标签后释放', async ({
  context,
  page,
}) => {
  const peer = await context.newPage()
  await Promise.all([page.goto('/'), peer.goto('/')])
  const id = '0123456789abcdef0123456789abcdef'
  await page.evaluate(async id => {
    const module = '/src/features/transfer/indexedSink.ts'
    const { indexedSink } = await import(module)
    const sink = await indexedSink(
      { name: 'one', type: '', size: 1, sha256: '' },
      id,
    )
    await sink.append(Uint8Array.of(42).buffer)
    const file: File = await sink.finish()
    Object.defineProperty(window, 'liveTestFile', { value: file })
    Object.defineProperty(window, 'liveTestSink', { value: sink })
  }, id)
  const names = () =>
    peer.evaluate(async () =>
      (await indexedDB.databases()).map(entry => entry.name),
    )
  await peer.evaluate(async () => {
    const module = '/src/features/transfer/FileReceiver.ts'
    await (await import(module)).cleanTemporaryTransfers()
  })
  expect(await names()).toContain('local-party-incoming-' + id)
  expect(
    await page.evaluate(async () => {
      const file: File = Reflect.get(window, 'liveTestFile')
      return Array.from(new Uint8Array(await file.arrayBuffer()))
    }),
  ).toEqual([42])
  await page.close()
  await expect.poll(names).not.toContain('local-party-incoming-' + id)
})

test('P2P 无法列举数据库时，重新进房只回收遗留的接收库和对应标记', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'getDirectory', {
      value: undefined,
    })
    Object.defineProperty(indexedDB, 'databases', { value: undefined })
  })
  await page.goto('/')
  const id = 'a'.repeat(32)
  const incoming = 'local-party-incoming-' + id
  const unrelated = incoming.slice(0, -1) + 'g'
  await page.evaluate(
    async ({ id, unrelated }) => {
      const module = '/src/features/transfer/FileReceiver.ts'
      const { FileReceiver, MEMORY_TRANSFER_LIMIT } = await import(module)
      const receiver = await FileReceiver.open(
        {
          name: 'movie',
          type: '',
          size: MEMORY_TRANSFER_LIMIT + 1,
          sha256: '0'.repeat(64),
        },
        id,
      )
      await receiver.append(new ArrayBuffer(1024 ** 2))
      localStorage.setItem(unrelated, 'keep')
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(unrelated)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          open.result.close()
          resolve()
        }
      })
    },
    { id, unrelated },
  )
  const storage = () =>
    page.evaluate(
      async ({ incoming, unrelated }) => {
        // Only the test can enumerate the actual databases.
        const entries = await IDBFactory.prototype.databases.call(indexedDB)
        return [incoming, unrelated].map(name => ({
          exists: entries.some(entry => entry.name === name),
          marker: localStorage.getItem(name),
        }))
      },
      { incoming, unrelated },
    )
  const preserved = { exists: true, marker: 'keep' }
  expect(await storage()).toEqual([
    { exists: true, marker: expect.any(String) },
    preserved,
  ])

  // Navigating away abandons the receiver without calling dispose().
  await new RoomHelper(page).createRoom('房主')
  await expect
    .poll(storage)
    .toEqual([{ exists: false, marker: null }, preserved])
})

test('P2P IndexedDB 事务中止后不确认未提交的字节，退出接收释放暂存', async ({
  page,
}) => {
  await page.goto('/')
  const id = 'b'.repeat(32)
  const result = await page.evaluate(async id => {
    const module = '/src/features/transfer/FileReceiver.ts'
    const { FileReceiver, MEMORY_TRANSFER_LIMIT } = await import(module)
    Object.defineProperty(navigator.storage, 'getDirectory', {
      value: undefined,
    })
    const receiver = await FileReceiver.open(
      {
        name: 'movie',
        type: '',
        size: MEMORY_TRANSFER_LIMIT + 1,
        sha256: '0'.repeat(64),
      },
      id,
    )
    const acks: number[] = []
    const record = (bytes: number) => acks.push(bytes)
    const add = IDBObjectStore.prototype.add
    try {
      const block = new ArrayBuffer(1024 ** 2)
      await receiver.append(block)
      receiver.acknowledge(record)
      IDBObjectStore.prototype.add = function (value, key) {
        const request = add.call(this, value, key)
        // The request succeeds, but the transaction never commits.
        if (this.transaction.db.name === 'local-party-incoming-' + id)
          request.onsuccess = () => this.transaction.abort()
        return request
      }
      let error = ''
      try {
        await receiver.append(block)
      } catch (reason) {
        error = String(reason)
      }
      receiver.acknowledge(record)
      return { error, acks, received: receiver.bytesReceived }
    } finally {
      IDBObjectStore.prototype.add = add
      await receiver.dispose()
    }
  }, id)
  expect(result).toEqual({
    error: expect.stringContaining('无法写入浏览器临时存储'),
    acks: [1024 ** 2],
    received: 1024 ** 2,
  })
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await indexedDB.databases()).map(entry => entry.name),
      ),
    )
    .not.toContain('local-party-incoming-' + id)
})

test('P2P 选择保存位置后，校验失败保留目标文件原内容', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const module = '/src/features/transfer/FileReceiver.ts'
    const { FileReceiver } = await import(module)
    const handle = await (
      await navigator.storage.getDirectory()
    ).getFileHandle('existing', { create: true })
    const original = await handle.createWritable()
    await original.write('original')
    await original.close()
    const receiver = await FileReceiver.open(
      { name: 'movie', size: 1, type: '', sha256: '0'.repeat(64) },
      'unused',
      handle,
    )
    let message = ''
    try {
      await receiver.append(Uint8Array.of(42).buffer)
    } catch (error) {
      message = String(error)
    } finally {
      await receiver.dispose()
    }
    return { message, content: await (await handle.getFile()).text() }
  })
  expect(result.message).toContain('校验失败')
  expect(result.content).toBe('original')
})

test('P2P IndexedDB 慢速分片在 1 MiB 前确认已提交的字节，快路径仍合并', async ({
  page,
}) => {
  await page.goto('/')
  const progress = await page.evaluate(async () => {
    const path = '/src/features/transfer/indexedSink.ts'
    const { indexedSink } = await import(path)
    const size = 1024 ** 2
    const sink = await indexedSink(
      { name: 'slow.mp4', size: size * 2 + 2, type: 'video/mp4' },
      crypto.randomUUID(),
    )
    const now = performance.now.bind(performance)
    let elapsed = 0
    performance.now = () => elapsed
    try {
      const committed = []
      for (let i = 0; i < 4; i++)
        committed.push(await sink.append(new ArrayBuffer(size / 4)))
      // A 256 KiB chunk at 128 kbps takes 16.4 s. No 60 s stall between commits.
      for (let i = 0; i < 4; i++) {
        elapsed += 16_384
        committed.push(await sink.append(new ArrayBuffer(size / 4)))
      }
      committed.push(await sink.append(new ArrayBuffer(2)))
      const file = await sink.finish()
      return { committed, bytes: file.size }
    } finally {
      performance.now = now
      await sink.dispose()
    }
  })
  expect(progress.committed).toEqual([
    0, 0, 0, 1048576, 262144, 262144, 262144, 262144, 2,
  ])
  expect(progress.bytes).toBe(2097154)
})
