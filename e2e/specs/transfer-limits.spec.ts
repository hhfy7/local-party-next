import { test, expect } from '@playwright/test'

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
