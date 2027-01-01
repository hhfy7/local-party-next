// @vitest-environment node
import {
  assert,
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { readVideoIdentity } from '../videoIdentity'

describe('readVideoIdentity', () => {
  const file = new File(['abc'], 'movie.mp4')

  function setup() {
    const postMessage = vi.fn()
    const Worker = vi.fn(
      class {
        postMessage = postMessage
        terminate = vi.fn()
        onmessage!: (event: MessageEvent) => void
        onerror!: () => void
      },
    )
    vi.stubGlobal('Worker', Worker)
    const controller = new AbortController()
    const progress = vi.fn()
    const read = () => readVideoIdentity(file, controller.signal, progress)
    return { Worker, postMessage, controller, progress, read }
  }

  afterEach(() => vi.unstubAllGlobals())

  it('进度不结束验证，收到完整身份后释放 Worker，随后取消不会重复释放', async () => {
    const { Worker, postMessage, controller, progress, read } = setup()
    const result = read()
    const worker = Worker.mock.instances[0]
    assert.isDefined(worker)
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(file)
    worker.onmessage(new MessageEvent('message', { data: { bytes: 2 } }))
    expect(progress).toHaveBeenCalledExactlyOnceWith(2)
    expect(worker.terminate).not.toHaveBeenCalled()

    const identity = {
      fileName: file.name,
      fileSize: file.size,
      fileHash: 'a'.repeat(64),
    }
    worker.onmessage(new MessageEvent('message', { data: { identity } }))
    await expect(result).resolves.toEqual(identity)
    expect(worker.terminate).toHaveBeenCalledOnce()
    controller.abort()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it.each([
    ['读取失败', '视频已移走'],
    ['Worker 运行失败', '无法计算视频身份'],
    ['发送失败', '无法发送文件'],
  ])('%s时返回错误并释放 Worker', async (stage, message) => {
    const { Worker, postMessage, controller, read } = setup()
    if (stage === '发送失败')
      postMessage.mockImplementationOnce(() => {
        throw new Error(message)
      })
    const result = read()
    const worker = Worker.mock.instances[0]
    assert.isDefined(worker)
    if (stage === '读取失败')
      worker.onmessage(
        new MessageEvent('message', { data: { error: message } }),
      )
    if (stage === 'Worker 运行失败') worker.onerror()
    await expect(result).rejects.toThrow(message)
    expect(worker.terminate).toHaveBeenCalledOnce()
    controller.abort()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('验证中取消会立即终止 Worker 并保留取消原因', async () => {
    const { Worker, controller, read } = setup()
    const result = read()
    controller.abort(new Error('已换片'))
    await expect(result).rejects.toBe(controller.signal.reason)
    expect(Worker.mock.instances[0]?.terminate).toHaveBeenCalledOnce()
  })

  it('已经取消的选择不会再启动 Worker', async () => {
    const { Worker, controller, read } = setup()
    controller.abort()
    await expect(read()).rejects.toBe(controller.signal.reason)
    expect(Worker).not.toHaveBeenCalled()
  })
})

describe('视频身份 Worker', () => {
  const chunk = 4 * 1024 ** 2
  // 只替换消息端口，分片读取和增量 SHA-256 运行实际的 Worker 代码。
  const port = {
    postMessage: vi.fn(),
    onmessage: vi.fn<(event: MessageEvent<File>) => Promise<void>>(),
  }
  async function verify(file: File) {
    port.postMessage.mockClear()
    await port.onmessage(new MessageEvent('message', { data: file }))
    return port.postMessage.mock.calls.map(([message]) => message)
  }

  beforeAll(async () => {
    vi.stubGlobal('self', port)
    await import('../videoIdentity.worker')
  })
  afterAll(() => vi.unstubAllGlobals())
  afterEach(() => vi.restoreAllMocks())

  it('跨 4 MiB 分片只改最后一个字节，两次摘要都与独立计算一致', async () => {
    const bytes = new Uint8Array(chunk + 1)
    bytes[0] = 4
    bytes[chunk - 1] = 7
    for (const last of [0, 1]) {
      bytes[chunk] = last
      const file = new File([bytes], 'movie.mp4')
      const messages = await verify(file)
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const fileHash = Array.from(new Uint8Array(digest), byte =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
      expect(messages).toContainEqual({ bytes: file.size })
      expect(messages.filter(m => !('bytes' in m))).toEqual([
        { identity: { fileName: file.name, fileSize: file.size, fileHash } },
      ])
    }
  })

  it('第二块读取失败时只报告错误，不交付部分文件的摘要', async () => {
    const file = new File([new Uint8Array(chunk + 1)], 'movie.mp4')
    const first = file.slice(0, chunk)
    const last = file.slice(chunk)
    vi.spyOn(last, 'arrayBuffer').mockRejectedValue(new Error('读取失败'))
    vi.spyOn(file, 'slice').mockReturnValueOnce(first).mockReturnValueOnce(last)
    const messages = await verify(file)
    expect(messages.filter(m => !('bytes' in m))).toEqual([
      { error: '无法读取视频文件' },
    ])
  })
})
