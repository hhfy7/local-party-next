import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { assert, afterEach, beforeEach, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import {
  emptyMedia,
  SUBTITLE_CHUNK_BYTES,
  type SubtitleUpload,
} from '@local-party/shared'
import { SubtitlePicker } from '../SubtitlePicker'
import { readSubtitle } from '../subtitle'
import { useSubtitle } from '../useSubtitle'
import { downloadSubtitle, uploadSubtitle } from '../subtitleTransfer'

const identity = {
  kind: 'file' as const,
  file: { fileName: 'a.mp4', fileHash: 'a'.repeat(64), fileSize: 100 },
}
const old = { name: '原轨.srt', content: 'WEBVTT' }
const source =
  '1\n00:00:01,000 --> 00:00:02,000\n第一句\n\n2\n00:00:03,000  -->  00:00:04,000\n第二句'
const emitWithAck = vi.fn()
const read = vi.fn()
async function mountSubtitle() {
  const hook = renderHook(() => useSubtitle(identity))
  await act(async () => {})
  return hook
}
const revoke = vi.fn()
const originalTrack = Object.getOwnPropertyDescriptor(
  HTMLTrackElement.prototype,
  'track',
)
let cueCount = 2

beforeEach(() => {
  vi.useFakeTimers()
  const socket = {
    id: 'host',
    connected: true,
    timeout: () => ({
      emitWithAck: (event: string, data: unknown) =>
        event === 'read_subtitle' ? read(data) : emitWithAck(event, data),
    }),
  }
  useAppStore.setState({
    currentUser: {
      id: 'host',
      username: '房主',
      alias: 'A',
      clientId: 'member',
      roomId: 'ABCDE',
    },
    hostId: 'host',
    roomId: 'ABCDE',
    connected: true,
    media: {
      ...emptyMedia(7),
      source: identity,
      subtitle: { name: old.name, version: 'old', size: 6, gzip: false },
    },
    socket: socket as unknown as ReturnType<
      typeof useAppStore.getState
    >['socket'],
  })
  read.mockResolvedValue({
    success: true,
    chunk: new TextEncoder().encode(old.content),
  })
  emitWithAck.mockResolvedValue({ success: true, version: 'next' })
  vi.stubGlobal('URL', {
    createObjectURL: () => 'blob:validation',
    revokeObjectURL: revoke,
  })
  // jsdom has no WebVTT parser. The browser regression checks actual cues.
  Object.defineProperty(HTMLTrackElement.prototype, 'track', {
    configurable: true,
    get: () => ({ mode: 'hidden', cues: { length: cueCount } }),
  })
})
afterEach(() => {
  cleanup()
  if (originalTrack)
    Object.defineProperty(HTMLTrackElement.prototype, 'track', originalTrack)
  else Reflect.deleteProperty(HTMLTrackElement.prototype, 'track')
  cueCount = 2
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each(['UTF-16LE', 'UTF-16BE'])(
  '读取带 %s 字节序标记的中文字幕，保留中文和代理对，转换两段时间轴',
  async encoding => {
    const text = '\uFEFF' + source.replace('第一句', '第一句 🎬')
    const bytes = new DataView(new ArrayBuffer(text.length * 2))
    for (let i = 0; i < text.length; i++)
      bytes.setUint16(2 * i, text.charCodeAt(i), encoding === 'UTF-16LE')
    const reading = readSubtitle(new File([bytes.buffer], '双语.srt'), 'srt')
    await finishTrack()
    await expect(reading).resolves.toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n第一句 🎬\n\n2\n00:00:03.000 --> 00:00:04.000\n第二句',
    )
  },
)

async function finishTrack() {
  await vi.advanceTimersByTimeAsync(0)
  const track = document.querySelector('video[hidden] track')
  expect(track).toBeInTheDocument()
  track?.dispatchEvent(new Event('load'))
}

it('P2-02 原生解析丢句时拒绝发布，保留旧轨，重选成功释放两次校验资源', async () => {
  const { result } = await mountSubtitle()
  const submit = async () => {
    const upload = result.current.handleUploadSubtitle(
      new File([source], '完整.srt'),
    )
    await finishTrack()
    await upload
  }
  cueCount = 1
  await submit()
  expect(emitWithAck).not.toHaveBeenCalled()
  expect(result.current.subtitle).toEqual(old)
  expect(toast.error).toHaveBeenCalledOnce()
  cueCount = 2
  await act(submit)
  expect(emitWithAck).toHaveBeenCalledExactlyOnceWith('sync_subtitle', {
    revision: 7,
    subtitle: {
      name: '完整.srt',
      size: expect.any(Number),
      offset: 0,
      gzip: false,
      version: null,
      chunk: expect.anything(),
    },
  })
  const call = emitWithAck.mock.calls[0]
  assert.isDefined(call)
  expect(new TextDecoder().decode(call[1].subtitle.chunk)).toContain(
    '00:00:03.000 --> 00:00:04.000',
  )
  expect(toast.success).toHaveBeenCalledWith('字幕已发布', undefined)
  expect(revoke).toHaveBeenCalledTimes(2)
  expect(document.querySelector('video[hidden]')).toBeNull()
})

it('首句混入 VTT 头部时，不能把浏览器留下的第二句发布到房间', async () => {
  const { result } = await mountSubtitle()
  const text =
    'WEBVTT\n00:00:xx.000 --> 00:00:03.000\n第一句\n\n00:00:04.000 --> 00:00:07.000\n第二句'
  cueCount = 1
  const upload = result.current.handleUploadSubtitle(
    new File([text], '损坏.vtt'),
  )
  await vi.advanceTimersByTimeAsync(0)
  document
    .querySelector('video[hidden] track')
    ?.dispatchEvent(new Event('load'))
  await upload
  expect(emitWithAck).not.toHaveBeenCalled()
  expect(result.current.subtitle).toEqual(old)
  expect(toast.error).toHaveBeenCalledWith('字幕第 2 行前缺少空行')
  expect(toast.success).not.toHaveBeenCalled()
})

it.each([
  [
    '错头.vtt',
    'WEBVTTX\n\n00:01.000 --> 00:02.000\n第一句',
    '字幕第 1 行缺少 WEBVTT 文件头',
  ],
  ['空白.srt', '\r\n\r\n', '字幕没有可用的对白'],
  ['空白.ass', '[Events]\n', '字幕没有可用的对白'],
])('%s 直接指出文件问题，保留原轨且不请求上传', async (name, text, message) => {
  const { result } = await mountSubtitle()
  const uploading = result.current.handleUploadSubtitle(new File([text], name))
  await vi.advanceTimersByTimeAsync(0)
  document
    .querySelector('video[hidden] track')
    ?.dispatchEvent(new Event('error'))
  await uploading
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(message)
  expect(revoke).not.toHaveBeenCalled()
  expect(emitWithAck).not.toHaveBeenCalled()
  expect(result.current.subtitle).toEqual(old)
})

it('P2-02 字幕输入可重选，无效行号和校验超时均不改变已有字幕', async () => {
  const { result } = await mountSubtitle()
  render(
    <SubtitlePicker
      name={old.name}
      onSelect={result.current.handleUploadSubtitle}
    />,
  )
  const input = screen.getByLabelText('选择字幕文件')
  const open = vi.spyOn(input, 'click')
  fireEvent.click(screen.getByRole('button', { name: '更换字幕 · 原轨.srt' }))
  expect(open).toHaveBeenCalledOnce()
  fireEvent.change(input, {
    target: {
      files: [new File([source.replace('00:00:04,000', '损坏')], 'a.srt')],
    },
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(toast.error).toHaveBeenCalledWith('字幕第 6 行的时间无效')
  fireEvent.change(input, { target: { files: [new File([source], 'a.srt')] } })
  await vi.advanceTimersByTimeAsync(3001)
  expect(input).toHaveValue('')
  expect(revoke).toHaveBeenCalledOnce()
  expect(result.current.subtitle).toEqual(old)
  expect(emitWithAck).not.toHaveBeenCalled()
})

it('移除或换片时旧解析不提交，移除失败显示错误', async () => {
  const { result } = await mountSubtitle()
  const pending = () =>
    result.current.handleUploadSubtitle(new File([source], '旧.srt'))
  const first = pending()
  await act(() => result.current.removeSubtitle())
  expect(emitWithAck).toHaveBeenCalledWith('sync_subtitle', {
    revision: 7,
    subtitle: null,
  })
  await finishTrack()
  await first
  emitWithAck.mockResolvedValueOnce({
    success: false,
    code: 'forbidden',
    error: '无权移除',
  })
  await act(() => result.current.removeSubtitle())
  expect(toast.error).toHaveBeenCalledWith('无权移除')
  const second = pending()
  act(() => useAppStore.setState({ media: emptyMedia(8) }))
  await finishTrack()
  await second
  expect(emitWithAck).toHaveBeenCalledTimes(2)
  expect(result.current.subtitle).toBeNull()
  await pending()
  expect(toast.error).toHaveBeenCalledWith('请先完成当前视频的验证')
})

it('房主先收到新字幕快照时等待上传确认，复用本地原文，不再读取首块', async () => {
  const { result } = await mountSubtitle()
  let confirm!: () => void
  emitWithAck.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        confirm = () => resolve({ success: true, version: 'new' })
      }),
  )
  const publishing = result.current.handleUploadSubtitle(
    new File([source], '新轨.srt'),
  )
  await finishTrack()
  const { media } = useAppStore.getState()
  await act(async () =>
    useAppStore.setState({
      media: {
        ...media,
        subtitle: { ...media.subtitle!, name: '新轨.srt', version: 'new' },
      },
    }),
  )
  expect(read).toHaveBeenCalledTimes(1)
  await act(async () => {
    confirm()
    await publishing
  })
  expect(result.current.subtitle?.content).toContain('第二句')
  expect(read).toHaveBeenCalledTimes(1)
})

it('未压缩时按字节切分，跨块汉字无损还原，后续块使用首块回执版本', async () => {
  vi.stubGlobal('CompressionStream', undefined)
  const socket = useAppStore.getState().socket!
  const content =
    'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n'.padEnd(
      SUBTITLE_CHUNK_BYTES - 1,
      'a',
    ) + '字'
  const track = { name: '跨块.vtt', content }
  const size = SUBTITLE_CHUNK_BYTES + 2
  const version = await uploadSubtitle(socket, 7, track, () => true)
  expect(version).toBe('next')
  const chunks: SubtitleUpload[] = emitWithAck.mock.calls.map(
    ([, data]) => data.subtitle,
  )
  expect(chunks.map(c => [c.offset, c.version, c.chunk.byteLength])).toEqual([
    [0, null, SUBTITLE_CHUNK_BYTES],
    [SUBTITLE_CHUNK_BYTES, 'next', 2],
  ])
  const info = { name: track.name, size, gzip: false, version: 'next' }
  for (const chunk of chunks) {
    expect(chunk).toMatchObject({ size, gzip: false })
    read.mockResolvedValueOnce({ success: true, chunk: chunk.chunk })
  }
  await expect(
    downloadSubtitle(socket, 7, info, new AbortController().signal),
  ).resolves.toEqual(track)
  expect(read.mock.calls).toEqual([
    [{ revision: 7, version: 'next', offset: 0 }],
    [{ revision: 7, version: 'next', offset: SUBTITLE_CHUNK_BYTES }],
  ])
})

it('字幕恰好一块时保留原文，超过一块且压缩有效时按压缩长度读取并解压', async () => {
  const socket = useAppStore.getState().socket!
  const track = {
    name: '压缩.vtt',
    content: 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n'.padEnd(
      SUBTITLE_CHUNK_BYTES,
      'a',
    ),
  }
  await uploadSubtitle(socket, 7, track, () => true)
  expect(emitWithAck.mock.calls[0]?.[1].subtitle).toMatchObject({
    gzip: false,
    size: SUBTITLE_CHUNK_BYTES,
  })
  const large = { ...track, content: track.content + '字' }
  await uploadSubtitle(socket, 7, large, () => true)
  expect(emitWithAck).toHaveBeenCalledTimes(2)
  const packet: SubtitleUpload = emitWithAck.mock.calls[1]?.[1].subtitle
  expect(packet.gzip).toBe(true)
  expect(packet.size).toBe(packet.chunk.byteLength)
  expect(packet.size).toBeLessThan(SUBTITLE_CHUNK_BYTES)
  read.mockResolvedValueOnce({ success: true, chunk: packet.chunk })
  const info = {
    name: track.name,
    size: packet.size,
    gzip: true,
    version: 'next',
  }
  await expect(
    downloadSubtitle(socket, 7, info, new AbortController().signal),
  ).resolves.toEqual(large)
})

it('换片时旧字幕首块仍在途，迟到的首块不能触发下一次下载或显示重试', async () => {
  const { media } = useAppStore.getState()
  useAppStore.setState({
    media: {
      ...media,
      subtitle: { ...media.subtitle!, size: SUBTITLE_CHUNK_BYTES + 10 },
    },
  })
  let finish!: () => void
  read.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () =>
          resolve({
            success: true,
            chunk: new Uint8Array(SUBTITLE_CHUNK_BYTES),
          })
      }),
  )
  const { result } = await mountSubtitle()
  expect(result.current.downloading).toBe(true)
  act(() => useAppStore.setState({ media: emptyMedia(8) }))
  await act(async () => finish())
  expect(read).toHaveBeenCalledOnce()
  expect(result.current.subtitle).toBeNull()
  expect(result.current.retrySubtitle).toBeNull()
})

it('上传中途被拒后停止发送，保留原字幕并显示原因', async () => {
  vi.stubGlobal('CompressionStream', undefined)
  const { result } = await mountSubtitle()
  emitWithAck
    .mockResolvedValueOnce({ success: true, version: 'new' })
    .mockResolvedValueOnce({
      success: false,
      code: 'invalid_media',
      error: '当前影片或字幕无效',
    })
  const upload = result.current.handleUploadSubtitle(
    new File([source + '字'.repeat(SUBTITLE_CHUNK_BYTES)], '长字幕.srt'),
  )
  await finishTrack()
  await upload
  expect(emitWithAck).toHaveBeenCalledTimes(2)
  expect(result.current.subtitle).toEqual(old)
  expect(toast.error).toHaveBeenCalledWith('当前影片或字幕无效')
  expect(toast.success).not.toHaveBeenCalled()
})

it('字幕分块缺失时允许原地重试，保留当前播放器', async () => {
  read.mockResolvedValueOnce({ success: true, chunk: new Uint8Array(1) })
  const { result } = await mountSubtitle()
  expect(result.current.subtitle).toBeNull()
  expect(result.current.retrySubtitle).toBeTypeOf('function')
  await act(async () => result.current.retrySubtitle!())
  expect(result.current.subtitle).toEqual(old)
  expect(result.current.downloading).toBe(false)
  expect(read).toHaveBeenCalledTimes(2)
})

it('按版本拉取，旧轨迟到不能覆盖同名新轨，未匹配不下载', async () => {
  let finish!: () => void
  read.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () => resolve({ success: true, chunk: new Uint8Array(6) })
      }),
  )
  const { result } = await mountSubtitle()
  expect(read).toHaveBeenCalledTimes(1)
  const media = useAppStore.getState().media
  await act(async () =>
    useAppStore.setState({
      media: { ...media, subtitle: { ...media.subtitle!, version: 'new' } },
    }),
  )
  expect(result.current.subtitle).toEqual(old)
  await act(async () => finish())
  expect(result.current.subtitle).toEqual(old)
  await act(async () =>
    useAppStore.setState({ media: { ...media, source: null } }),
  )
  expect(result.current.subtitle).toBeNull()
  expect(read).toHaveBeenCalledTimes(2)
})

it('A5 换片后旧字幕首块才确认，不再发送余块或给新片显示成功提示', async () => {
  vi.stubGlobal('CompressionStream', undefined)
  const { result } = await mountSubtitle()
  let complete!: () => void
  emitWithAck.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        complete = () => resolve({ success: true, version: 'previous' })
      }),
  )
  const pending = result.current.handleUploadSubtitle(
    new File([source + '字'.repeat(SUBTITLE_CHUNK_BYTES)], '旧.srt'),
  )
  await finishTrack()
  await vi.advanceTimersByTimeAsync(0)
  expect(emitWithAck).toHaveBeenCalledOnce()
  expect(emitWithAck.mock.calls[0]?.[1].subtitle.size).toBeGreaterThan(
    SUBTITLE_CHUNK_BYTES,
  )
  act(() => useAppStore.setState({ media: emptyMedia(8) }))
  complete()
  await pending
  expect(emitWithAck).toHaveBeenCalledOnce()
  expect(toast.success).not.toHaveBeenCalled()
})

it('上传确认丢失但新版本已广播时按服务端版本下载，不把本地候选当作已发布内容', async () => {
  const { result } = await mountSubtitle()
  let timeout!: () => void
  emitWithAck.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        timeout = () => reject(new Error('timeout'))
      }),
  )
  const publishing = result.current.handleUploadSubtitle(
    new File([source], '新轨.srt'),
  )
  await finishTrack()
  const bytes = new TextEncoder().encode(
    'WEBVTT\n\n00:01.000 --> 00:02.000\n已发布',
  )
  read.mockResolvedValueOnce({ success: true, chunk: bytes })
  await act(async () =>
    useAppStore.setState(({ media }) => ({
      media: {
        ...media,
        subtitle: {
          name: '新轨.srt',
          version: 'confirmed',
          size: bytes.length,
          gzip: false,
        },
      },
    })),
  )
  expect(result.current.subtitle).toBeNull()
  expect(read).toHaveBeenCalledOnce()
  await act(async () => {
    timeout()
    await publishing
  })
  expect(read).toHaveBeenLastCalledWith({
    revision: 7,
    version: 'confirmed',
    offset: 0,
  })
  expect(result.current.subtitle?.content).toBe(new TextDecoder().decode(bytes))
  expect(toast.success).not.toHaveBeenCalled()
})

it('原生解析先报错再迟到 load，不能发布或重复释放，随后可以重选同名 ASS 发布对白', async () => {
  const { result } = await mountSubtitle()
  const ass = new File(
    [
      [
        '[Script Info]',
        'Title: 测试',
        '[Events]',
        '',
        'Format: Start, End, Text',
        'Dialogue: 0:00:00.00,0:00:03.00,',
        'Dialogue: 0:00:00.20,0:00:01.35,正文, 保留逗号',
        'Dialogue: 0:00:01.50,0:00:02.00,尾句',
      ].join('\r\n'),
    ],
    '重选.ASS',
  )
  const first = result.current.handleUploadSubtitle(ass)
  await vi.advanceTimersByTimeAsync(0)
  const track = document.querySelector('video[hidden] track')!
  track.dispatchEvent(new Event('error'))
  track.dispatchEvent(new Event('load'))
  await first
  expect(emitWithAck).not.toHaveBeenCalled()
  expect(revoke).toHaveBeenCalledOnce()
  expect(result.current.subtitle).toEqual(old)
  const second = result.current.handleUploadSubtitle(ass)
  await finishTrack()
  await second
  expect(emitWithAck).toHaveBeenCalledOnce()
  const upload: SubtitleUpload = emitWithAck.mock.lastCall![1].subtitle
  expect(new TextDecoder().decode(upload.chunk)).toBe(
    'WEBVTT\n\n00:00:00.200 --> 00:00:01.350\n正文, 保留逗号\n\n00:00:01.500 --> 00:00:02.000\n尾句\n',
  )
  expect(toast.success).toHaveBeenCalledWith('ASS 对白已发布', undefined)
  expect(revoke).toHaveBeenCalledTimes(2)
})

it('无效长度和离线不请求字幕，分块之间掉线也不继续读取或展示半条字幕', async () => {
  const { socket, media } = useAppStore.getState()
  assert(socket && media.subtitle)
  const get = (size: number) =>
    downloadSubtitle(
      socket,
      7,
      { ...media.subtitle!, size },
      new AbortController().signal,
    )
  await expect(get(0)).rejects.toThrow(/size/)
  await expect(get(500001)).rejects.toThrow(/size/)
  expect(read).not.toHaveBeenCalled()
  read.mockImplementationOnce(async () => {
    socket.connected = false
    return { success: true, chunk: new Uint8Array(SUBTITLE_CHUNK_BYTES) }
  })
  await expect(get(SUBTITLE_CHUNK_BYTES + 1)).rejects.toThrow(/Offline/)
  expect(read).toHaveBeenCalledOnce()
})
