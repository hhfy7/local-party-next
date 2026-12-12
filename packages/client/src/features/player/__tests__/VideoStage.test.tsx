import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRef, type ComponentProps } from 'react'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { VideoStage } from '../VideoStage'

function mount(overrides: Partial<ComponentProps<typeof VideoStage>> = {}) {
  const ref = createRef<HTMLVideoElement>()
  const props = {
    videoUrl: 'blob:local',
    onlineKey: null,
    subtitle: null,
    streamStatus: null,
    retryStream: vi.fn(),
    triggerResync: vi.fn(),
    followState: 'following' as const,
    cachedFileHandle: null,
    isReading: false,
    verificationFailed: false,
    verificationText: '',
    verificationFraction: 0,
    onCancelVerification: vi.fn(),
    onPick: vi.fn(),
    onRestore: vi.fn(),
    onLink: vi.fn(),
    ...overrides,
    ref,
  }
  const view = render(<VideoStage {...props} />)
  const video = ref.current
  if (!video) throw Error('缺少播放器')
  const paused = (value: boolean) => {
    Object.defineProperty(video, 'paused', { configurable: true, value })
    video.dispatchEvent(new Event(value ? 'pause' : 'play'))
  }
  const play = vi.fn(async () => paused(false))
  const pause = vi.fn(() => paused(true))
  Object.defineProperties(video, {
    play: { value: play },
    pause: { value: pause },
  })
  const renderState = (changes: Partial<ComponentProps<typeof VideoStage>>) =>
    view.rerender(<VideoStage {...props} {...changes} />)
  return { video, play, pause, renderState, props, unmount: view.unmount }
}
const button = (name: string) => screen.getByRole('button', { name })
const tracks = Object.assign(new EventTarget(), {
  length: 0,
  0: { mode: 'showing' },
})
beforeEach(() => {
  useAppStore.setState({
    hostId: 'host',
    currentUser: {
      id: 'host',
      username: '房主',
      clientId: 'member',
      roomId: 'room',
    },
  })
  vi.useFakeTimers()
  vi.spyOn(HTMLMediaElement.prototype, 'textTracks', 'get').mockReturnValue(
    tracks as unknown as TextTrackList,
  )
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  tracks.length = 0
  localStorage.removeItem('lp_subtitles_visible')
})

it('验证中的预览、已解码首帧和换址失败给出各自的入口，重试不重建播放器', () => {
  const { video, props, renderState } = mount({
    isReading: true,
    verificationText: '1 / 4',
    verificationFraction: 0.25,
  })
  const region = screen.getByRole('region', { name: '视频播放器' })
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25')
  fireEvent.click(button('取消验证'))
  expect(props.onCancelVerification).toHaveBeenCalledOnce()
  fireEvent.loadedMetadata(video)
  expect(video.preload).toBe('auto')
  expect(region).toHaveAttribute('data-frame-ready', 'false')
  fireEvent.loadedData(video)
  expect(region).toHaveAttribute('data-frame-ready', 'true')
  renderState({ isReading: false, verificationFailed: true })
  fireEvent.click(button('重新选择'))
  expect(props.onPick).toHaveBeenCalledOnce()
  renderState({
    isReading: false,
    streamStatus: 'refreshing',
    followState: 'paused',
  })
  expect(screen.getByRole('status')).toHaveTextContent('正在重新获取播放地址')
  expect(screen.queryByRole('button', { name: /追赶/ })).toBeNull()
  renderState({ isReading: false, streamStatus: 'failed' })
  fireEvent.click(button('重试'))
  expect(props.retryStream).toHaveBeenCalledOnce()
  expect(props.ref.current).toBe(video)
})

it('临时暂停后点播放恢复跟随，等待时不误报暂停，误选文件隐藏旧画面', () => {
  useAppStore.setState({ hostId: 'other' })
  const { renderState, props, play } = mount({ followState: 'paused' })
  expect(screen.getByRole('status')).toHaveTextContent('临时暂停')
  expect(screen.getByRole('progressbar', { name: '播放进度' })).toBeVisible()
  expect(screen.queryByLabelText('播放速度')).toBeNull()
  expect(screen.queryByRole('button', { name: /10 秒|追赶/ })).toBeNull()
  fireEvent.click(button('播放'))
  expect(play).not.toHaveBeenCalled()
  expect(props.triggerResync).toHaveBeenCalledOnce()
  renderState({ followState: 'waiting' })
  expect(screen.getByRole('status')).toHaveTextContent('缓冲等待')
  expect(screen.queryByRole('button', { name: /追赶/ })).toBeNull()
  renderState({ requiredVideo: '目标.mp4' })
  expect(screen.queryByRole('region', { name: '视频播放器' })).toBeNull()
  expect(screen.getByText(/目标.mp4/)).toBeVisible()
  fireEvent.click(button('打开同一文件'))
  expect(props.onPick).toHaveBeenCalledOnce()
})

it('空格只切换当前画面，按键修饰及控件上的按键不会误触播放，暂停后控制栏恢复', async () => {
  const { play, pause } = mount()
  const region = screen.getByRole('region', { name: '视频播放器' })
  fireEvent.keyDown(region, { key: ' ', ctrlKey: true })
  fireEvent.keyDown(button('静音'), { key: ' ' })
  expect(play).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.keyDown(region, { key: ' ' })
  })
  expect(play).toHaveBeenCalledOnce()
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(region).toHaveAttribute('data-idle', 'true')
  fireEvent.click(button('暂停'))
  expect(pause).toHaveBeenCalledOnce()
  expect(region).toHaveAttribute('data-idle', 'false')
})

it('播放中止不误报，真实拒绝可重试，卸载后丢弃延迟拒绝', async () => {
  const { play, unmount } = mount()
  const invoke = () =>
    act(async () => {
      fireEvent.click(button('播放'))
    })
  play.mockRejectedValueOnce(new DOMException('replaced', 'AbortError'))
  await invoke()
  expect(toast.error).not.toHaveBeenCalled()
  play.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'))
  await invoke()
  expect(toast.error).toHaveBeenCalledWith('暂时无法播放，请重试')
  let reject!: (e: Error) => void
  play.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail
      }),
  )
  await invoke()
  unmount()
  await act(async () => reject(new Error('disposed')))
  expect(toast.error).toHaveBeenCalledOnce()
})

it('双击两侧只跳转，单击延后切换播放，音量、静音和倍速写入媒体元素', async () => {
  const { play, video } = mount()
  const picture = screen.getByTitle(/中央双击/)
  vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 100),
  )
  for (const clientX of [90, 90, 10, 10]) fireEvent.click(picture, { clientX })
  expect(video.currentTime).toBe(0)
  fireEvent.click(button('前进 10 秒'))
  expect(video.currentTime).toBe(10)
  fireEvent.click(picture, { clientX: 50 })
  expect(play).not.toHaveBeenCalled()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(play).toHaveBeenCalledOnce()
  fireEvent.click(button('静音'))
  expect(video.muted).toBe(true)
  fireEvent.change(screen.getByRole('slider', { name: '音量' }), {
    target: { value: '0.5' },
  })
  expect(video.volume).toBe(0.5)
  expect(video.muted).toBe(false)
  fireEvent.change(screen.getByLabelText('播放速度'), {
    target: { value: '1.5' },
  })
  expect(video.playbackRate).toBe(1.5)
})

it('字幕开关随当前设备保存，同名换轨和卸载分别释放 Blob URL', () => {
  const original = Object.getOwnPropertyDescriptor(
    HTMLTrackElement.prototype,
    'track',
  )
  const release = vi.fn()
  tracks.length = 1
  Object.defineProperty(HTMLTrackElement.prototype, 'track', {
    configurable: true,
    get: () => tracks[0],
  })
  vi.stubGlobal('URL', {
    createObjectURL: vi
      .fn()
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:next'),
    revokeObjectURL: release,
  })
  try {
    const { renderState, unmount } = mount({
      subtitle: { name: 'a.srt', content: 'WEBVTT\n\nfirst' },
    })
    expect(button('显示字幕')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button('显示字幕'))
    act(() => {
      tracks.dispatchEvent(new Event('change'))
    })
    expect(button('显示字幕')).toHaveAttribute('aria-pressed', 'false')
    expect(localStorage.getItem('lp_subtitles_visible')).toBe('false')
    renderState({ subtitle: { name: 'a.srt', content: 'WEBVTT\n\nsecond' } })
    expect(release).toHaveBeenCalledExactlyOnceWith('blob:first')
    expect(tracks[0].mode).toBe('hidden')
    unmount()
    expect(release).toHaveBeenLastCalledWith('blob:next')
    expect(release).toHaveBeenCalledTimes(2)
  } finally {
    if (original)
      Object.defineProperty(HTMLTrackElement.prototype, 'track', original)
    else Reflect.deleteProperty(HTMLTrackElement.prototype, 'track')
  }
})
