import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { emptyMedia } from '@local-party/shared'
import { SubtitlePicker } from '../SubtitlePicker'
import { useSubtitle } from '../useSubtitle'

const identity = {
  kind: 'file' as const,
  file: { fileName: 'a.mp4', fileHash: 'a'.repeat(64), fileSize: 100 },
}
const old = { name: '原轨.srt', content: 'WEBVTT' }
const source =
  '1\n00:00:01,000 --> 00:00:02,000\n第一句\n\n2\n00:00:03,000  -->  00:00:04,000\n第二句'
const emitWithAck = vi.fn()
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
    timeout: () => ({ emitWithAck }),
  }
  useAppStore.setState({
    currentUser: {
      id: 'host',
      username: '房主',
      clientId: 'member',
      roomId: 'ABCDE',
    },
    hostId: 'host',
    roomId: 'ABCDE',
    media: { ...emptyMedia(7), source: identity, subtitle: old },
    socket: socket as unknown as ReturnType<
      typeof useAppStore.getState
    >['socket'],
  })
  emitWithAck.mockResolvedValue({ success: true })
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

async function finishTrack() {
  await vi.advanceTimersByTimeAsync(0)
  const track = document.querySelector('video[hidden] track')
  expect(track).toBeInTheDocument()
  track?.dispatchEvent(new Event('load'))
}

it('P2-02 原生解析丢句时拒绝发布，保留旧轨，重选成功释放两次校验资源', async () => {
  const { result } = renderHook(() => useSubtitle(identity))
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
  await submit()
  expect(emitWithAck).toHaveBeenCalledExactlyOnceWith('sync_subtitle', {
    revision: 7,
    subtitle: {
      name: '完整.srt',
      content: expect.stringContaining('00:00:03.000 --> 00:00:04.000'),
    },
  })
  expect(toast.success).toHaveBeenCalledWith('字幕已同步')
  expect(revoke).toHaveBeenCalledTimes(2)
  expect(document.querySelector('video[hidden]')).toBeNull()
})

it('首句混入 VTT 头部时，不能把浏览器留下的第二句发布到房间', async () => {
  const { result } = renderHook(() => useSubtitle(identity))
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

it('P2-02 字幕输入可重选，无效行号和校验超时均不改变已有字幕', async () => {
  const { result } = renderHook(() => useSubtitle(identity))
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
  const { result } = renderHook(() => useSubtitle(identity))
  const pending = () =>
    result.current.handleUploadSubtitle(new File([source], '旧.srt'))
  const first = pending()
  await result.current.removeSubtitle()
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
  await result.current.removeSubtitle()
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

it('A5 旧字幕确认晚于换片时不给新片显示成功提示', async () => {
  const { result } = renderHook(() => useSubtitle(identity))
  let complete!: () => void
  emitWithAck.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        complete = () => resolve({ success: true })
      }),
  )
  const pending = result.current.handleUploadSubtitle(
    new File([source], '旧.srt'),
  )
  await finishTrack()
  await vi.advanceTimersByTimeAsync(0)
  expect(emitWithAck).toHaveBeenCalledOnce()
  act(() => useAppStore.setState({ media: emptyMedia(8) }))
  complete()
  await pending
  expect(toast.success).not.toHaveBeenCalled()
})
