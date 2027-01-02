import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { createRef, type ComponentProps } from 'react'
import {
  emptyMedia,
  onlineSessionKey,
  type RoomMedia,
} from '@local-party/shared'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { exitPageFullscreen, usePlayerFullscreen } from '../usePlayerFullscreen'
import { VideoPlayer } from '../VideoPlayer'
import { PlayerControls } from '../PlayerControls'
import { VideoStage } from '../VideoStage'
import { RoomAppearance } from '@/features/room/RoomAppearance'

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
    onReopen: vi.fn(),
    onChange: vi.fn(),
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
    videoWidth: { configurable: true, value: 640 },
    videoHeight: { configurable: true, value: 360 },
  })
  const renderState = (changes: Partial<ComponentProps<typeof VideoStage>>) =>
    view.rerender(<VideoStage {...props} {...changes} />)
  return { video, play, pause, renderState, props, unmount: view.unmount }
}

// jsdom queues volumechange and ratechange as tasks outside the VM.
// Yield to those tasks as well as the player's fake clock.
async function advanceMediaClock(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

const button = (name: string) => screen.getByRole('button', { name })
function browserFeature(target: object, key: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, value })
  onTestFinished(() => {
    if (original) Object.defineProperty(target, key, original)
    else Reflect.deleteProperty(target, key)
  })
}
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
      alias: 'A',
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

it('房主回到原舞台看见保留的房间进度，匹配原片和换片是两个操作', () => {
  const { renderState, props } = mount()
  act(() =>
    useAppStore.setState({
      media: {
        ...emptyMedia(2),
        source: {
          kind: 'file',
          file: {
            fileName: '山间来信.mp4',
            fileSize: 1,
            fileHash: 'a'.repeat(64),
          },
        },
        playback: {
          revision: 2,
          sequence: 3,
          lastSeek: null,
          kind: 'waiting',
          state: 'waiting',
          timestamp: 2912,
          rate: 1.5,
          sampledAt: 0,
        },
      },
    }),
  )
  renderState({ videoUrl: null, requiredVideo: '山间来信.mp4' })
  expect(
    screen.getByRole('heading', { name: '继续看《山间来信》' }),
  ).toBeVisible()
  expect(screen.getByText(/已保留进度.*48:32/)).toBeVisible()
  fireEvent.click(button('重新打开原文件'))
  expect(props.onReopen).toHaveBeenCalledOnce()
  expect(props.onPick).not.toHaveBeenCalled()
  expect(props.onChange).not.toHaveBeenCalled()
  fireEvent.click(button('更换影片'))
  expect(props.onChange).toHaveBeenCalledOnce()
})

it('原片校验失败后重选仍然只匹配，不隐式切到换片', () => {
  useAppStore.setState({
    media: {
      ...emptyMedia(2),
      source: {
        kind: 'file',
        file: { fileName: '原片.mp4', fileSize: 1, fileHash: 'a'.repeat(64) },
      },
    },
  })
  const { props } = mount({ verificationFailed: true })
  fireEvent.click(button('重新选择'))
  expect(props.onReopen).toHaveBeenCalledOnce()
  expect(props.onPick).not.toHaveBeenCalled()
})

it('本地文件可播放音轨但未解码出画面时提示兼容性，尺寸迟到后自动撤下', () => {
  const { video } = mount()
  browserFeature(video, 'videoWidth', 0)
  browserFeature(video, 'readyState', 4)
  fireEvent.canPlay(video)
  expect(screen.getByText(/没有读到视频画面/)).toBeVisible()
  browserFeature(video, 'videoWidth', 216)
  fireEvent.resize(video)
  expect(screen.queryByText(/没有读到视频画面/)).toBeNull()
  expect(video.closest('.cinema-player')).toHaveAttribute(
    'data-frame-ready',
    'true',
  )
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
  browserFeature(video, 'readyState', 2)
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
  expect(screen.queryByLabelText(/^播放速度/)).toBeNull()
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
  fireEvent.click(button('打开同一份视频'))
  expect(props.onPick).toHaveBeenCalledOnce()
})

it('等待房主时空格不能起播，成员两侧双击也不会跳转或触发单击', () => {
  useAppStore.setState({ hostId: 'other' })
  const { video, play, props } = mount()
  expect(button('等待房主播放')).toBeDisabled()
  const player = screen.getByRole('region', { name: '视频播放器' })
  fireEvent.keyDown(player, { key: ' ' })
  expect(props.triggerResync).not.toHaveBeenCalled()
  act(() =>
    useAppStore.setState(({ media }) => ({
      media: {
        ...media,
        playback: {
          revision: media.revision,
          sequence: 1,
          kind: 'play',
          state: 'playing',
          timestamp: 20,
          rate: 1.5,
          lastSeek: null,
          sampledAt: 0,
        },
      },
    })),
  )
  expect(screen.getByText('1.5×')).toBeVisible()
  const picture = screen.getByTitle(/中央双击/)
  vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 100),
  )
  video.currentTime = 20
  fireEvent.click(picture, { clientX: 90 })
  fireEvent.click(picture, { clientX: 90 })
  act(() => {
    vi.advanceTimersByTime(300)
  })
  expect(video.currentTime).toBe(20)
  expect(props.triggerResync).not.toHaveBeenCalled()
  fireEvent.click(button('播放'))
  expect(props.triggerResync).toHaveBeenCalledOnce()
  expect(play).not.toHaveBeenCalled()
})

it('缺少 loadeddata 时按实际解码状态显示首帧，清空媒体后重新等待', () => {
  const { video } = mount()
  const player = screen.getByRole('region', { name: '视频播放器' })
  const ready = vi.spyOn(video, 'readyState', 'get').mockReturnValue(1)
  fireEvent.timeUpdate(video)
  expect(player).toHaveAttribute('data-frame-ready', 'false')
  ready.mockReturnValue(2)
  fireEvent.seeked(video)
  expect(player).toHaveAttribute('data-frame-ready', 'true')
  fireEvent.emptied(video)
  expect(player).toHaveAttribute('data-frame-ready', 'false')
  fireEvent.timeUpdate(video)
  expect(player).toHaveAttribute('data-frame-ready', 'true')
})

it('解码后首次揭幕，同片换址不重复，连播只淡入并取消旧片手势', () => {
  const { video, renderState, play, props } = mount({
    videoUrl: 'https://test.bilivideo.com/1.mp4',
    onlineKey: 'episode-1',
    seriesStart: 1,
  })
  const player = screen.getByRole('region', { name: '视频播放器' })
  expect(player).toHaveAttribute('data-reveal', 'opening')
  fireEvent.loadedData(video)
  renderState({ videoUrl: 'https://test.bilivideo.com/1.mp4?v=2' })
  fireEvent.emptied(video)
  expect(player).toHaveAttribute('data-frame-ready', 'false')
  expect(player).toHaveAttribute('data-reveal', 'none')
  fireEvent.loadedData(video)
  expect(player).toHaveAttribute('data-frame-ready', 'true')
  fireEvent.click(button('前进 10 秒'))
  expect(screen.getByText('+10 s')).toBeVisible()
  fireEvent.click(screen.getByTitle(/中央双击/))
  renderState({
    videoUrl: 'https://test.bilivideo.com/2.mp4',
    onlineKey: 'episode-2',
  })
  expect(props.ref.current).toBe(video)
  expect(screen.queryByText('+10 s')).toBeNull()
  expect(player).toHaveAttribute('data-frame-ready', 'false')
  expect(player).toHaveAttribute('data-reveal', 'episode')
  fireEvent.emptied(video)
  fireEvent.loadedData(video)
  expect(player).toHaveAttribute('data-frame-ready', 'true')
  expect(player).toHaveAttribute('data-reveal', 'episode')
  act(() => {
    vi.advanceTimersByTime(500)
  })
  expect(play).not.toHaveBeenCalled()
})

it('移交和归还保留同一集已解码的画面，房主重连后主动重选仍重新加载', () => {
  const host = useAppStore.getState().currentUser!
  const guest = {
    ...host,
    id: 'other',
    alias: 'B',
    clientId: 'friend',
    username: '小林',
  }
  const url = 'https://test.bilivideo.com/1.mp4'
  const media: RoomMedia = {
    ...emptyMedia(1),
    source: {
      kind: 'online',
      player: 'native',
      provider: { id: 'bilibili', name: '哔哩哔哩' },
      videoId: 'BV1WJyFzvEzD',
      title: '影片',
      part: { id: 'p1', label: 'P1', durationSeconds: 720 },
      stream: { url, version: 1 },
    },
  }
  useAppStore.setState({ media, users: [host, guest] })
  const { props, video, renderState } = mount({
    videoUrl: url,
    onlineKey: onlineSessionKey(media),
  })
  fireEvent.loadedData(video)
  const player = screen.getByRole('region', { name: '视频播放器' })
  function advance(revision: number) {
    const next = { ...media, revision }
    act(() => useAppStore.setState({ media: next }))
    renderState({ onlineKey: onlineSessionKey(next) })
  }
  for (const [index, user] of [guest, host].entries()) {
    act(() => useAppStore.setState({ hostId: user.id }))
    advance(index + 2)
    expect(props.ref.current).toBe(video)
    expect(player).toHaveAttribute('data-frame-ready', 'true')
    expect(player).toHaveAttribute('data-reveal', 'none')
  }
  const reconnected = { ...host, id: 'new-socket' }
  act(() =>
    useAppStore.setState({
      hostId: reconnected.id,
      currentUser: reconnected,
      users: [reconnected, guest],
    }),
  )
  advance(4)
  expect(props.ref.current).not.toBe(video)
  expect(screen.getByRole('region', { name: '视频播放器' })).toHaveAttribute(
    'data-frame-ready',
    'false',
  )
})

function episode(url: string): NonNullable<RoomMedia['source']> {
  return {
    kind: 'online',
    player: 'native',
    provider: { id: 'bilibili', name: '哔哩哔哩' },
    videoId: 'BV1WJyFzvEzD',
    title: '影片',
    part: { id: 'p1', label: 'P1', durationSeconds: 720 },
    stream: { url, version: 1 },
    series: { index: 0, total: 3, nextTitle: '下集', startRevision: 1 },
  }
}

it('连播提示隐去后，只有标题区域捕获轻触，边界内外均不暂停', async () => {
  const url = 'https://test.bilivideo.com/1.mp4'
  useAppStore.setState({ media: { ...emptyMedia(1), source: episode(url) } })
  const { play, pause, video } = mount({
    videoUrl: url,
    onlineKey: '1',
    seriesStart: 1,
  })
  fireEvent.loadedData(video)
  const picture = screen.getByTitle(/中央双击/)
  browserFeature(picture, 'setPointerCapture', vi.fn())
  await act(play)
  for (const clientY of [51, 52]) {
    act(() => {
      vi.advanceTimersByTime(3100)
    })
    const point = { clientX: 100, clientY, pointerType: 'touch' }
    fireEvent.pointerDown(picture, point)
    fireEvent.click(picture, point)
    act(() => {
      vi.advanceTimersByTime(350)
    })
    expect(picture.setPointerCapture).toHaveBeenCalledTimes(1)
    expect(pause).not.toHaveBeenCalled()
  }
})

it('连播等房主、自己缓冲、断线只提示一次，字幕重试独立可用', () => {
  const url = 'https://test.bilivideo.com/1.mp4'
  useAppStore.setState({
    hostId: 'other',
    media: {
      ...emptyMedia(1),
      source: episode(url),
      playback: {
        revision: 1,
        sequence: 1,
        lastSeek: null,
        state: 'waiting',
        kind: 'waiting',
        timestamp: 8,
        rate: 1,
        sampledAt: 0,
      },
    },
  })
  const retry = vi.fn()
  const { video, renderState } = mount({
    videoUrl: url,
    onlineKey: 'episode-1',
    seriesStart: 1,
    followState: 'waiting',
    subtitleDownload: { retry },
  })
  fireEvent.loadedData(video)
  expect(screen.getByText(/等待房主/)).toBeVisible()
  expect(screen.queryByText(/缓冲/)).toBeNull()
  fireEvent.click(button('字幕加载失败，点击重试'))
  expect(retry).toHaveBeenCalledOnce()
  act(() =>
    useAppStore.setState(({ media }) => ({
      media: { ...media, playback: { ...media.playback!, state: 'playing' } },
    })),
  )
  expect(screen.getByText(/缓冲/)).toBeVisible()
  expect(screen.queryByText(/等待房主/)).toBeNull()
  renderState({ followState: 'offline' })
  expect(screen.getByText('连接中断')).toBeVisible()
  expect(screen.queryByText(/缓冲|等待房主/)).toBeNull()
})

it('本地解码失败可重新选片，旧错误不带入新片，在线故障走换址流程', () => {
  const { video, props, renderState } = mount()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.defineProperty(video, 'error', { value: { code: 3 } })
  fireEvent.error(video)
  expect(screen.getByRole('status')).toHaveTextContent('解码失败')
  fireEvent.click(button('重新选择'))
  expect(props.onPick).toHaveBeenCalledOnce()
  renderState({ videoUrl: 'blob:next' })
  expect(screen.queryByRole('status')).toBeNull()
  renderState({
    onlineKey: 'online',
    videoUrl: 'https://test.bilivideo.com/movie.mp4',
  })
  fireEvent.error(props.ref.current!)
  expect(screen.queryByRole('button', { name: '重新选择' })).toBeNull()
})

it.each([
  { state: HTMLMediaElement.NETWORK_LOADING, delay: 15000 },
  { state: HTMLMediaElement.NETWORK_IDLE, delay: 3000 },
])(
  '暂停进房等待 $delay 毫秒再提示，点击只加载本机，换片不保留旧提示',
  ({ state, delay }) => {
    const url = 'https://test.bilivideo.com/movie.mp4'
    useAppStore.setState({
      connected: true,
      hostId: 'other',
      media: {
        ...emptyMedia(1),
        source: {
          kind: 'online',
          player: 'native',
          provider: { id: 'bilibili', name: '哔哩哔哩' },
          videoId: 'BV1WJyFzvEzD',
          title: '影片',
          part: { id: 'p1', label: 'P1', durationSeconds: 720 },
          stream: { url, version: 1 },
        },
        playback: {
          revision: 1,
          sequence: 1,
          lastSeek: null,
          state: 'paused',
          kind: 'pause',
          timestamp: 306,
          rate: 1,
          sampledAt: Date.now(),
        },
      },
    })
    const { video, play, props, renderState } = mount({
      videoUrl: url,
      onlineKey: 'first',
    })
    const load = vi.spyOn(video, 'load').mockImplementation(() => {})
    Object.defineProperty(video, 'networkState', {
      value: state,
    })
    act(() => {
      vi.advanceTimersByTime(delay - 1)
    })
    expect(screen.queryByText('点击加载画面')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByText('房主已暂停 · 05:06')).toBeVisible()
    // The browser can finish decoding between render and click.
    browserFeature(video, 'readyState', 2)
    fireEvent.click(button('点击加载画面'))
    expect(load).not.toHaveBeenCalled()
    browserFeature(video, 'readyState', 0)
    fireEvent.click(button('点击加载画面'))
    expect(button('正在加载画面…')).toBeDisabled()
    expect(load).toHaveBeenCalledOnce()
    expect(play).not.toHaveBeenCalled()
    expect(props.triggerResync).not.toHaveBeenCalled()
    renderState({ onlineKey: 'second' })
    expect(screen.queryByText('房主已暂停 · 05:06')).toBeNull()
    fireEvent.loadedData(props.ref.current!)
    act(() => {
      vi.advanceTimersByTime(16000)
    })
    expect(screen.queryByText('点击加载画面')).toBeNull()
  },
)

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

function pictureTap(pointerType: 'touch' | 'mouse', clientX = 50) {
  const picture = screen.getByTitle(/中央双击/)
  const point = {
    pointerType,
    clientX,
    clientY: 60,
    isPrimary: true,
    button: 0,
  }
  fireEvent.pointerDown(picture, point)
  fireEvent.pointerUp(picture, point)
  fireEvent.click(picture, point)
}

it('触屏单点只收放底栏，中央双击才暂停或播放，播放中两秒自动隐藏', async () => {
  const { play, pause, video, props } = mount()
  const panel = screen.getByRole('region', { name: '视频播放器' })
  vi.spyOn(
    screen.getByTitle(/中央双击/),
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(0, 0, 100, 100))
  await act(play)
  const single = async () => {
    pictureTap('touch')
    await act(() => vi.advanceTimersByTime(300))
  }
  await single()
  expect(panel).toHaveAttribute('data-idle', 'true')
  expect(pause).not.toHaveBeenCalled()
  await single()
  expect(panel).toHaveAttribute('data-idle', 'false')
  await act(() => vi.advanceTimersByTime(1699))
  expect(panel).toHaveAttribute('data-idle', 'false')
  await act(() => vi.advanceTimersByTime(1))
  expect(panel).toHaveAttribute('data-idle', 'true')
  pictureTap('touch')
  pictureTap('touch')
  expect(pause).toHaveBeenCalledOnce()
  expect(panel).toHaveAttribute('data-idle', 'false')
  await single()
  expect(panel).toHaveAttribute('data-idle', 'true')
  await single()
  expect(panel).toHaveAttribute('data-idle', 'false')
  expect(video.paused).toBe(true)
  expect(play).toHaveBeenCalledOnce()
  pictureTap('touch')
  pictureTap('touch')
  await act(() => vi.advanceTimersByTime(350))
  expect(play).toHaveBeenCalledTimes(2)
  expect(pause).toHaveBeenCalledOnce()
  expect(props.triggerResync).not.toHaveBeenCalled()
})

it('混合设备按每次输入区分手指和鼠标，两者不合并成双击', async () => {
  const { play, pause, video } = mount()
  vi.spyOn(
    screen.getByTitle(/中央双击/),
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(0, 0, 100, 100))
  await act(play)
  pictureTap('mouse', 90)
  pictureTap('touch', 90)
  await act(() => vi.advanceTimersByTime(350))
  expect(video.currentTime).toBe(0)
  expect(pause).not.toHaveBeenCalled()
  pictureTap('mouse')
  await act(() => vi.advanceTimersByTime(300))
  expect(pause).toHaveBeenCalledOnce()
})

it('控制栏隐去后，轨道只唤醒，轨道上方的渐变仍是可单击的画面', async () => {
  const { play, pause } = mount()
  const picture = screen.getByTitle(/中央双击/)
  const controls = screen.getByRole('group', { name: '播放控制' })
  vi.spyOn(controls, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 86, 356, 114),
  )
  vi.spyOn(
    controls.querySelector('.player-timeline')!,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(8, 106, 340, 44))
  browserFeature(picture, 'setPointerCapture', vi.fn())
  const tapAfterIdle = (clientY: number) => {
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    const point = { pointerType: 'touch', clientX: 178, clientY }
    fireEvent.pointerDown(picture, point)
    fireEvent.click(picture, point)
    act(() => {
      vi.advanceTimersByTime(300)
    })
  }
  await act(play)
  tapAfterIdle(128)
  expect(pause).not.toHaveBeenCalled()
  tapAfterIdle(100)
  expect(picture.setPointerCapture).toHaveBeenCalledTimes(1)
  expect(pause).not.toHaveBeenCalled()
})

it('跨区点按只保留最后一次，操作控件撤下未决单击，换集清空后恢复播放键', async () => {
  const { play, pause, video } = mount()
  const player = screen.getByRole('region', { name: '视频播放器' })
  const picture = screen.getByTitle(/中央双击/)
  vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 100),
  )
  fireEvent.click(picture, { clientX: 10 })
  fireEvent.click(picture, { clientX: 90 })
  act(() => {
    vi.advanceTimersByTime(299)
  })
  expect(video.currentTime).toBe(0)
  expect(play).not.toHaveBeenCalled()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  expect(play).toHaveBeenCalledOnce()
  fireEvent.click(picture, { clientX: 50 })
  fireEvent.click(button('静音'))
  act(() => {
    vi.advanceTimersByTime(300)
  })
  fireEvent.keyDown(player, { key: ' ', repeat: true })
  expect(pause).not.toHaveBeenCalled()
  browserFeature(video, 'paused', true)
  fireEvent.emptied(video)
  expect(button('播放')).toBeVisible()
})

it('双点以第二次按下判定，抬手较晚或被滚动取消都不会误播', async () => {
  const { play, video } = mount()
  const picture = screen.getByTitle(/中央双击/)
  vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 100),
  )
  const point = {
    clientX: 90,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
  }
  const beginDoubleTap = () => {
    fireEvent.pointerDown(picture, point)
    fireEvent.click(picture, point)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    fireEvent.pointerDown(picture, point)
  }
  beginDoubleTap()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(150)
  })
  fireEvent.pointerUp(picture, point)
  fireEvent.click(picture, point)
  expect(video.currentTime).toBe(10)
  beginDoubleTap()
  fireEvent.pointerCancel(picture, point)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500)
  })
  expect(video.currentTime).toBe(10)
  expect(play).not.toHaveBeenCalled()
})

it('房主移交期间不执行原身份尚未判定的画面单击', async () => {
  const { play, props } = mount()
  fireEvent.click(screen.getByTitle(/中央双击/))
  act(() => useAppStore.setState({ hostId: 'other' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(play).not.toHaveBeenCalled()
  expect(props.triggerResync).not.toHaveBeenCalled()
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
  await advanceMediaClock(300)
  expect(play).toHaveBeenCalledOnce()
  fireEvent.click(button('静音'))
  expect(video.muted).toBe(true)
  await advanceMediaClock()
  const volume = screen.getByRole('slider', { name: '音量' })
  expect(volume).toHaveValue('0')
  expect(button('取消静音')).toBeVisible()
  fireEvent.change(volume, { target: { value: '0.5' } })
  expect(video.volume).toBe(0.5)
  expect(video.muted).toBe(false)
  await advanceMediaClock()
  expect(volume).toHaveValue('0.5')
  expect(button('静音')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '播放速度 1×' }))
  fireEvent.click(screen.getByRole('option', { name: '1.5×' }))
  expect(video.playbackRate).toBe(1.5)
})

it('字幕开关随当前设备保存，同名换轨和卸载分别释放 Blob URL', () => {
  const release = vi.fn()
  tracks.length = 1
  browserFeature(HTMLTrackElement.prototype, 'track', tracks[0])
  vi.stubGlobal('URL', {
    createObjectURL: vi
      .fn()
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:next'),
    revokeObjectURL: release,
  })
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
})

it('中央双击进入全屏，长按 F 只退出一次，浏览器拒绝时可重试', async () => {
  const { play } = mount()
  const player = screen.getByRole('region', { name: '视频播放器' })
  const picture = screen.getByTitle(/中央双击/)
  vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 100),
  )
  const enter = vi.fn().mockResolvedValue(undefined)
  const exit = vi
    .fn()
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValue(undefined)
  browserFeature(document, 'fullscreenEnabled', true)
  browserFeature(document, 'exitFullscreen', exit)
  Object.assign(player, { requestFullscreen: enter })
  fireEvent.click(picture, { clientX: 50 })
  fireEvent.click(picture, { clientX: 50 })
  expect(enter).toHaveBeenCalledOnce()
  browserFeature(document, 'fullscreenElement', player)
  fireEvent(document, new Event('fullscreenchange'))
  await act(async () => {
    fireEvent.keyDown(player, { key: 'F' })
    fireEvent.keyDown(player, { key: 'F', repeat: true })
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(play).not.toHaveBeenCalled()
  expect(exit).toHaveBeenCalledOnce()
  expect(toast.error).toHaveBeenCalledExactlyOnceWith('当前无法切换全屏')
  fireEvent.click(button('退出全屏'))
  expect(exit).toHaveBeenCalledTimes(2)
})

function fullscreenPlayer(pointer: 'coarse' | 'fine' = 'coarse') {
  const view = mount({
    onlineKey: 'episode-1',
    seriesStart: 1,
    videoUrl: 'https://test.bilivideo.com/1.mp4',
  })
  const panel = screen.getByRole('region', { name: '视频播放器' })
  const lock = vi.fn<ScreenOrientation['lock']>().mockResolvedValue(undefined)
  const unlock = vi.fn()
  browserFeature(window.screen, 'orientation', { lock, unlock })
  browserFeature(navigator, 'maxTouchPoints', 5)
  browserFeature(window, 'matchMedia', (query: string) => ({
    matches:
      query === `(pointer: ${pointer})` || query === '(orientation: portrait)',
  }))
  browserFeature(document, 'fullscreenEnabled', true)
  browserFeature(
    panel,
    'requestFullscreen',
    vi.fn().mockResolvedValue(undefined),
  )
  const change = (element: Element | null) => {
    browserFeature(document, 'fullscreenElement', element)
    fireEvent(document, new Event('fullscreenchange'))
  }
  return { ...view, panel, lock, unlock, change }
}

it('触屏横片仅在本播放器确认系统全屏后锁定横屏，系统返回时释放', () => {
  const { video, panel, lock, unlock, change } = fullscreenPlayer()
  fireEvent.loadedMetadata(video)
  fireEvent.click(button('全屏'))
  expect(panel.requestFullscreen).toHaveBeenCalledOnce()
  expect(lock).not.toHaveBeenCalled()
  change(document.body)
  expect(lock).not.toHaveBeenCalled()
  change(panel)
  expect(lock).toHaveBeenCalledExactlyOnceWith('landscape')
  fireEvent.resize(video)
  change(panel)
  expect(lock).toHaveBeenCalledOnce()
  expect(unlock).not.toHaveBeenCalled()
  change(null)
  expect(unlock).toHaveBeenCalledOnce()
  expect(button('全屏')).toBeVisible()
})

it('全屏中等到横片尺寸有效才锁定，切到竖片、清空和卸载都释放', () => {
  const { video, panel, lock, unlock, change, unmount } = fullscreenPlayer()
  const resize = (width: number, height: number) => {
    browserFeature(video, 'videoWidth', width)
    browserFeature(video, 'videoHeight', height)
    fireEvent.resize(video)
  }
  change(panel)
  resize(0, 0)
  resize(640, 0)
  resize(640, 640)
  resize(360, 640)
  expect(lock).not.toHaveBeenCalled()
  resize(640, 360)
  expect(lock).toHaveBeenCalledExactlyOnceWith('landscape')
  resize(360, 640)
  expect(unlock).toHaveBeenCalledOnce()
  resize(800, 450)
  video.removeAttribute('src')
  fireEvent.emptied(video)
  expect(unlock).toHaveBeenCalledTimes(2)
  video.src = 'https://test.bilivideo.com/2.mp4'
  fireEvent.loadedMetadata(video)
  expect(lock).toHaveBeenCalledTimes(3)
  unmount()
  expect(unlock).toHaveBeenCalledTimes(3)
})

it('同片换址等待元数据时保留竖片布局和网页全屏，连播下一集不沿用旧尺寸', () => {
  const { video, panel, renderState, props, lock } = fullscreenPlayer()
  browserFeature(video, 'videoWidth', 270)
  browserFeature(video, 'videoHeight', 480)
  fireEvent.loadedMetadata(video)
  // StreamRecovery renews the existing element's URL without a new session.
  video.src = 'https://test.bilivideo.com/renewed.mp4'
  fireEvent.emptied(video)
  expect(panel).toHaveAttribute('data-portrait', 'true')
  fireEvent.click(button('全屏'))
  expect(panel.requestFullscreen).not.toHaveBeenCalled()
  expect(panel).toHaveAttribute('data-page-fullscreen', 'true')
  fireEvent.click(button('退出全屏'))
  renderState({
    onlineKey: 'episode-2',
    videoUrl: 'https://test.bilivideo.com/2.mp4',
  })
  expect(props.ref.current).toBe(video)
  expect(panel).toHaveAttribute('data-portrait', 'false')
  expect(lock).not.toHaveBeenCalled()
})

it('同一横片换址不重复申请，连播切集时先释放再等新片尺寸', () => {
  const { video, panel, change, renderState, lock, unlock } = fullscreenPlayer()
  fireEvent.loadedMetadata(video)
  change(panel)
  video.src = 'https://test.bilivideo.com/renewed.mp4'
  fireEvent.emptied(video)
  fireEvent.loadedMetadata(video)
  expect(lock).toHaveBeenCalledOnce()
  expect(unlock).not.toHaveBeenCalled()
  renderState({
    onlineKey: 'episode-2',
    videoUrl: 'https://test.bilivideo.com/2.mp4',
  })
  expect(unlock).toHaveBeenCalledOnce()
  expect(lock).toHaveBeenCalledOnce()
  fireEvent.loadedMetadata(video)
  expect(lock).toHaveBeenCalledTimes(2)
})

it('触屏电脑以鼠标为主时不请求横屏', () => {
  const { video, panel, lock, unlock, change } = fullscreenPlayer('fine')
  fireEvent.loadedMetadata(video)
  change(panel)
  expect(button('退出全屏')).toBeVisible()
  change(null)
  expect(lock).not.toHaveBeenCalled()
  expect(unlock).not.toHaveBeenCalled()
})

it('手机缺少屏幕方向接口时仍可进入和退出横片全屏', () => {
  const { video, panel, change } = fullscreenPlayer()
  browserFeature(window.screen, 'orientation', undefined)
  fireEvent.loadedMetadata(video)
  change(panel)
  expect(button('退出全屏')).toBeVisible()
  change(null)
  expect(button('全屏')).toBeVisible()
  expect(toast.error).not.toHaveBeenCalled()
})

it('锁定横屏被拒绝或同步抛错时保留系统全屏，下次进入可重试', async () => {
  const { video, panel, lock, unlock, change } = fullscreenPlayer()
  const denied = new DOMException('blocked', 'SecurityError')
  lock.mockRejectedValueOnce(denied).mockImplementationOnce(() => {
    throw denied
  })
  fireEvent.loadedMetadata(video)
  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => change(panel))
    expect(button('退出全屏')).toBeVisible()
    expect(panel).toHaveAttribute('data-page-fullscreen', 'false')
    change(null)
  }
  expect(unlock).not.toHaveBeenCalled()
  change(panel)
  expect(lock).toHaveBeenCalledTimes(3)
  unlock.mockImplementationOnce(() => {
    throw denied
  })
  change(null)
  expect(unlock).toHaveBeenCalledOnce()
  expect(button('全屏')).toBeVisible()
  expect(toast.error).not.toHaveBeenCalled()
})

it('退出时取消尚未完成的方向锁，迟到的拒绝不干扰下一次全屏', async () => {
  const { video, panel, lock, unlock, change } = fullscreenPlayer()
  let cancel!: () => void
  lock.mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        cancel = () => reject(new DOMException('cancelled', 'AbortError'))
      }),
  )
  fireEvent.loadedMetadata(video)
  change(panel)
  change(null)
  expect(unlock).toHaveBeenCalledOnce()
  change(panel)
  await act(async () => cancel())
  expect(lock).toHaveBeenCalledTimes(2)
  expect(unlock).toHaveBeenCalledOnce()
  change(null)
  expect(unlock).toHaveBeenCalledTimes(2)
})

it('手机网页控件可移到画面外，播放不中断，成员沿用跟播权限，视频全屏改用网页全屏', async () => {
  useAppStore.setState({
    media: {
      ...emptyMedia(1),
      source: {
        kind: 'online',
        player: 'native',
        provider: { id: 'bilibili', name: '哔哩哔哩' },
        videoId: 'BV1WJyFzvEzD',
        title: '影片',
        part: { id: 'p1', label: 'P1', durationSeconds: 720 },
        stream: { url: 'https://test.bilivideo.com/1.mp4', version: 1 },
      },
    },
  })
  const { video, play, pause, props } = mount({
    videoUrl: 'https://test.bilivideo.com/1.mp4',
    onlineKey: 'online',
  })
  const player = screen.getByRole('region', { name: '视频播放器' })
  expect(video).toHaveAttribute('playsinline')
  expect(video).toHaveAttribute('webkit-playsinline')
  expect(video).toHaveAttribute('x5-playsinline')
  expect(video).toHaveAttribute('x5-video-player-type', 'h5-page')
  expect(video.controls).toBe(false)
  fireEvent.loadedData(video)
  video.currentTime = 18
  await act(async () => {
    fireEvent.click(button('播放'))
    await vi.advanceTimersByTimeAsync(3200)
  })
  expect(player).toHaveAttribute('data-idle', 'true')
  render(<RoomAppearance />)
  fireEvent.click(button('外观'))
  const dock = screen.getByText('播放控件固定在画面下方')
  expect(dock).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(dock)
  expect(dock).toHaveAttribute('aria-pressed', 'true')
  expect(player).toHaveAttribute('data-controls-below', 'true')
  expect(player).toHaveAttribute('data-idle', 'false')
  expect(player).toHaveAttribute('data-frame-ready', 'true')
  expect(video.currentTime).toBe(18)
  expect(props.ref.current).toBe(video)
  expect(pause).not.toHaveBeenCalled()
  expect(play).toHaveBeenCalledOnce()
  const takeOver = vi.fn()
  browserFeature(document, 'fullscreenEnabled', false)
  browserFeature(video, 'webkitEnterFullscreen', takeOver)
  fireEvent.click(button('全屏'))
  expect(takeOver).not.toHaveBeenCalled()
  expect(player).toHaveAttribute('data-page-fullscreen', 'true')
  fireEvent.click(button('退出全屏'))
  fireEvent.click(button('暂停'))
  expect(pause).toHaveBeenCalledOnce()
  act(() => useAppStore.setState({ hostId: 'other' }))
  expect(button('等待房主播放')).toBeDisabled()
  expect(screen.queryByLabelText(/^播放速度/)).toBeNull()
  fireEvent.click(dock)
  expect(player).toHaveAttribute('data-controls-below', 'false')
  expect(props.ref.current).toBe(video)
})

it('没有标准全屏接口时使用视频原生接口，均不可用时提示用户', () => {
  const { video } = mount()
  fireEvent.click(button('全屏'))
  expect(toast.error).toHaveBeenCalledExactlyOnceWith('当前浏览器无法进入全屏')
  const enter = vi.fn()
  Object.assign(video, { webkitEnterFullscreen: enter })
  fireEvent.click(button('全屏'))
  expect(enter).toHaveBeenCalledOnce()
  expect(toast.error).toHaveBeenCalledOnce()
})

it('竖持触屏播放竖片时绕开系统旋转，返回手势退出后释放监听，横持时照常全屏', () => {
  const { video } = mount()
  const player = screen.getByRole('region', { name: '视频播放器' })
  const enter = vi.fn()
  let portrait = true
  const destroy = vi.fn()
  const back = new EventTarget()
  browserFeature(
    window,
    'CloseWatcher',
    class {
      constructor() {
        return Object.assign(back, { destroy })
      }
    },
  )
  browserFeature(navigator, 'maxTouchPoints', 5)
  browserFeature(window, 'matchMedia', (query: string) => ({
    matches: query === '(orientation: portrait)' && portrait,
  }))
  browserFeature(document, 'fullscreenEnabled', true)
  browserFeature(player, 'requestFullscreen', enter)
  browserFeature(video, 'videoWidth', 720)
  browserFeature(video, 'videoHeight', 1280)
  fireEvent.loadedMetadata(video)
  fireEvent.click(button('全屏'))
  expect(enter).not.toHaveBeenCalled()
  expect(player).toHaveAttribute('data-page-fullscreen', 'true')
  act(() => {
    back.dispatchEvent(new Event('close'))
  })
  expect(player).toHaveAttribute('data-page-fullscreen', 'false')
  expect(destroy).toHaveBeenCalledOnce()
  portrait = false
  fireEvent.click(button('全屏'))
  expect(enter).toHaveBeenCalledOnce()
})

it('原生竖片不交给仅支持视频全屏的浏览器，退出后按新画面尺寸切回横片', () => {
  const { video } = mount()
  const takeOver = vi.fn()
  browserFeature(document, 'fullscreenEnabled', false)
  browserFeature(video, 'webkitEnterFullscreen', takeOver)
  browserFeature(video, 'videoWidth', 720)
  browserFeature(video, 'videoHeight', 1280)
  fireEvent.loadedMetadata(video)
  fireEvent.click(button('全屏'))
  expect(takeOver).not.toHaveBeenCalled()
  expect(button('退出全屏')).toBeVisible()
  act(() => exitPageFullscreen())
  browserFeature(video, 'videoWidth', 1920)
  fireEvent.resize(video)
  fireEvent.click(button('全屏'))
  expect(takeOver).toHaveBeenCalledOnce()
})

it('画中画请求失败后仍可进入，已有画中画时改为退出', async () => {
  browserFeature(document, 'pictureInPictureEnabled', true)
  const { video } = mount()
  const enter = vi
    .fn()
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValue(undefined)
  Object.assign(video, { requestPictureInPicture: enter })
  await act(async () => {
    fireEvent.click(button('画中画'))
  })
  expect(toast.error).toHaveBeenCalledExactlyOnceWith('当前无法切换画中画')
  fireEvent.click(button('画中画'))
  const exit = vi.fn().mockResolvedValue(undefined)
  browserFeature(document, 'pictureInPictureElement', video)
  browserFeature(document, 'exitPictureInPicture', exit)
  fireEvent.click(button('画中画'))
  expect(enter).toHaveBeenCalledTimes(2)
  expect(exit).toHaveBeenCalledOnce()
})

it('投屏入口跟随设备可用性，换片时连迟到的旧订阅也会释放', async () => {
  let available!: (value: boolean) => void
  let subscribed!: (id: number) => void
  const remote = {
    watchAvailability: vi.fn((notify: typeof available) => {
      available = notify
      return new Promise<number>(resolve => {
        subscribed = resolve
      })
    }),
    cancelWatchAvailability: vi.fn().mockResolvedValue(undefined),
    prompt: vi.fn().mockResolvedValue(undefined),
  }
  browserFeature(HTMLVideoElement.prototype, 'remote', remote)
  const { renderState, unmount } = mount()
  const first = subscribed
  const oldDevice = available
  renderState({ videoUrl: 'blob:new' })
  await act(async () => {
    oldDevice(true)
    first(8)
  })
  expect(screen.queryByRole('button', { name: '投屏' })).toBeNull()
  expect(remote.cancelWatchAvailability).toHaveBeenCalledExactlyOnceWith(8)
  await act(async () => {
    subscribed(9)
    available(true)
  })
  fireEvent.click(button('投屏'))
  expect(remote.prompt).toHaveBeenCalledOnce()
  act(() => available(false))
  expect(screen.queryByRole('button', { name: '投屏' })).toBeNull()
  unmount()
  expect(remote.cancelWatchAvailability.mock.calls).toEqual([[8], [9]])
})

it('空场房主问句随本机时段与确认在场的其他人更新，移交后显示成员提示', () => {
  const me = useAppStore.getState().currentUser!
  const guest = { ...me, id: 'other', alias: 'B', clientId: 'guest' }
  const third = { ...me, id: 'third', alias: 'C', clientId: 'third' }
  const afternoon = new Date()
  afternoon.setDate(afternoon.getDate() + 1)
  afternoon.setHours(15, 0, 0, 0)
  vi.advanceTimersByTime(afternoon.getTime() - Date.now())
  useAppStore.setState({
    users: [
      { ...me, id: 'old' },
      { ...guest, awaitingReceipt: true },
    ],
  })
  const { unmount, renderState } = mount()
  renderState({ videoUrl: null })
  const title = () => screen.getByRole('heading', { level: 2 }).textContent
  expect(title()).toBe('下午看什么？')
  act(() => useAppStore.setState({ users: [me, guest] }))
  expect(title()).toBe('下午一起看什么？')
  act(() => useAppStore.setState({ users: [me, guest, third] }))
  act(() => useAppStore.setState({ users: [me, third] }))
  expect(title()).toBe('下午一起看什么？')
  act(() => {
    vi.advanceTimersByTime(3 * 3600000 - 1)
  })
  expect(title()).toBe('下午一起看什么？')
  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(title()).toBe('今晚一起看什么？')
  act(() => useAppStore.setState({ users: [me] }))
  expect(title()).toBe('今晚看什么？')
  act(() => useAppStore.setState({ hostId: guest.id, users: [me, guest] }))
  expect(title()).toBe('等待房主选片')
  unmount()
})

it('空场跨午夜和早午分界，后台恢复时直接校准时间和当前人数', () => {
  const evening = new Date()
  evening.setDate(evening.getDate() + 1)
  evening.setHours(23, 59, 59, 999)
  vi.advanceTimersByTime(evening.getTime() - Date.now())
  const { renderState } = mount()
  renderState({ videoUrl: null })
  const title = () => screen.getByRole('heading', { level: 2 }).textContent
  const until = (hour: number) => {
    const next = new Date()
    next.setHours(hour, 0, 0, 0)
    act(() => {
      vi.advanceTimersByTime(next.getTime() - Date.now())
    })
  }
  expect(title()).toBe('今晚看什么？')
  until(24)
  expect(title()).toBe('现在看什么？')
  until(5)
  expect(title()).toBe('上午看什么？')
  until(11)
  expect(title()).toBe('中午看什么？')
  until(14)
  expect(title()).toBe('下午看什么？')
  let hidden = true
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  fireEvent(document, new Event('visibilitychange'))
  const me = useAppStore.getState().currentUser!
  act(() =>
    useAppStore.setState({
      users: [me, { ...me, id: 'friend', alias: 'A', clientId: 'another' }],
    }),
  )
  until(20)
  hidden = false
  fireEvent(document, new Event('visibilitychange'))
  expect(title()).toBe('今晚一起看什么？')
})
it('暂停和继续只有底栏一个播放入口，跳过秒数保留到下一次播放操作', async () => {
  const { video, play, pause } = mount()
  const picture = screen.getByTitle(/中央双击/)
  const panel = screen.getByRole('region', { name: '视频播放器' })
  const check = (action: string) => {
    expect(button(action)).toBeEnabled()
    expect(panel.querySelector('.player-play-mark')).toBeNull()
    expect(picture).toBeEmptyDOMElement()
  }
  check('播放')
  await act(async () => fireEvent.click(button('播放')))
  check('暂停')
  fireEvent.click(picture)
  await act(() => vi.advanceTimersByTime(300))
  check('播放')
  await act(() => vi.advanceTimersByTime(500))
  check('播放')
  fireEvent.click(button('前进 10 秒'))
  expect(screen.getByText('+10 s')).toBeVisible()
  expect(video.currentTime).toBe(10)
  await act(async () => fireEvent.keyDown(panel, { key: ' ' }))
  check('暂停')
  fireEvent.click(button('后退 10 秒'))
  expect(screen.getByText('−10 s')).toBeVisible()
  await act(() => vi.advanceTimersByTime(440))
  check('暂停')
  expect(play).toHaveBeenCalledTimes(2)
  expect(pause).toHaveBeenCalledOnce()
})

it.each(['后台', '失焦', '清空', '外部开播', '外部暂停'])(
  '%s撤销待判定的单击，回到画面可再次操作',
  async reason => {
    const { play, pause, video } = mount()
    const picture = screen.getByTitle(/中央双击/)
    if (reason === '外部暂停') await act(play)
    fireEvent.click(picture)
    if (reason === '后台') {
      browserFeature(document, 'hidden', true)
      fireEvent(document, new Event('visibilitychange'))
      browserFeature(document, 'hidden', false)
      fireEvent(document, new Event('visibilitychange'))
    } else if (reason === '失焦') fireEvent(window, new Event('blur'))
    else if (reason === '清空') fireEvent.emptied(video)
    else if (reason === '外部开播') await act(play)
    else
      act(() => {
        pause()
      })
    play.mockClear()
    pause.mockClear()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350)
    })
    expect(play).not.toHaveBeenCalled()
    expect(pause).not.toHaveBeenCalled()
    fireEvent.click(picture)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350)
    })
    expect(video.paused ? pause : play).toHaveBeenCalledOnce()
  },
)

it.each(['offline', 'refreshing', 'failed'] as const)(
  '片源处于 %s 时取消旧手势，阻止误播放和跳转，出帧后恢复操作',
  async streamStatus => {
    const { video, play, renderState } = mount()
    const picture = screen.getByTitle(/中央双击/)
    const panel = screen.getByRole('region', { name: '视频播放器' })
    fireEvent.durationChange(video)
    const timeline = screen.getByRole('slider', { name: '播放进度' })
    fireEvent.keyDown(timeline, { key: 'ArrowRight' })
    fireEvent.click(picture)
    renderState({ streamStatus })
    expect(button('播放')).toBeDisabled()
    expect(button('前进 10 秒')).toBeDisabled()
    expect(button('后退 10 秒')).toBeDisabled()
    expect(button('播放速度 1×')).toBeDisabled()
    expect(button('静音')).toBeEnabled()
    expect(button('全屏')).toBeEnabled()
    expect(timeline).toBeDisabled()
    fireEvent.keyUp(timeline, { key: 'ArrowRight' })
    fireEvent.keyDown(panel, { key: ' ' })
    fireEvent.click(picture, { clientX: 90 })
    fireEvent.click(picture, { clientX: 90 })
    expect(video.currentTime).toBe(0)
    fireEvent.click(picture)
    renderState({ streamStatus: null })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350)
    })
    expect(play).not.toHaveBeenCalled()
    expect(timeline).toBeEnabled()
    await act(async () => fireEvent.click(button('播放')))
    expect(play).toHaveBeenCalledOnce()
  },
)

it.each(['暂停', '换址', '换集', '身份变化', '断流'] as const)(
  '未决播放请求在%s后失败不误报或覆盖当前控件',
  async reason => {
    const { play, video, renderState } = mount({
      onlineKey: 'episode',
      seriesStart: 1,
    })
    let fail!: (error: Error) => void
    play.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        }),
    )
    fireEvent.click(button('播放'))
    if (reason === '暂停') {
      browserFeature(video, 'paused', false)
      fireEvent.play(video)
      fireEvent.click(button('暂停'))
    } else if (reason === '身份变化')
      act(() => useAppStore.setState({ hostId: 'other' }))
    else if (reason === '断流') renderState({ streamStatus: 'refreshing' })
    else
      renderState({
        videoUrl: 'blob:next',
        onlineKey: reason === '换集' ? 'episode-2' : 'episode',
      })
    await act(async () => fail(new Error('stale')))
    expect(toast.error).not.toHaveBeenCalled()
    expect(play).toHaveBeenCalledOnce()
    expect(screen.getByTitle(/中央双击/)).toBeEmptyDOMElement()
  },
)

it.each(['拒绝', '不支持'] as const)(
  '触屏横片系统全屏%s时可网页放大和返回，不申请方向锁',
  async reason => {
    const { panel, video, lock } = fullscreenPlayer()
    fireEvent.loadedMetadata(video)
    if (reason === '拒绝')
      browserFeature(
        panel,
        'requestFullscreen',
        vi.fn().mockRejectedValue(new Error('blocked')),
      )
    else browserFeature(document, 'fullscreenEnabled', false)
    await act(async () => fireEvent.click(button('全屏')))
    expect(panel).toHaveAttribute('data-page-fullscreen', 'true')
    expect(lock).not.toHaveBeenCalled()
    fireEvent.click(button('退出全屏'))
    expect(panel).toHaveAttribute('data-page-fullscreen', 'false')
    expect(toast.error).not.toHaveBeenCalled()
  },
)

it.each([true, false])('播放授权被拦时全屏内可主动恢复，房主 %s', host => {
  const { change, panel, props, play, renderState } = fullscreenPlayer()
  if (!host) act(() => useAppStore.setState({ hostId: 'other' }))
  renderState({ followState: 'blocked' })
  change(panel)
  expect(
    screen.getByText(host ? '等待你继续播放' : '等待播放授权'),
  ).toBeVisible()
  fireEvent.click(button(host ? '点一下继续播放' : '点击播放并追赶'))
  expect(props.triggerResync).toHaveBeenCalledOnce()
  expect(play).not.toHaveBeenCalled()
  change(null)
  expect(screen.queryByRole('button', { name: /继续播放|追赶/ })).toBeNull()
})

it('网页全屏时弹窗优先接收 Esc，弹窗关闭后 Esc 返回房间', () => {
  const { video, panel } = fullscreenPlayer()
  browserFeature(document, 'fullscreenEnabled', false)
  fireEvent.loadedMetadata(video)
  fireEvent.click(button('全屏'))
  const dialog = document.createElement('dialog')
  document.body.append(dialog)
  dialog.open = true
  fireEvent.keyDown(document, { key: 'Escape' })
  dialog.remove()
  fireEvent.keyDown(document, { key: 'Tab' })
  expect(panel).toHaveAttribute('data-page-fullscreen', 'true')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(panel).toHaveAttribute('data-page-fullscreen', 'false')
})

it('设备音量为零时点取消静音恢复声音，房主原生倍速变化回显到菜单', () => {
  const { video } = mount()
  video.volume = 0
  fireEvent.volumeChange(video)
  fireEvent.click(button('取消静音'))
  expect(video.volume).toBe(1)
  expect(video.muted).toBe(false)
  video.playbackRate = 1.75
  fireEvent.rateChange(video)
  expect(button('播放速度 1.75×')).toBeVisible()
})

it('字幕轨移除前的最后一次点击无副作用，重新加入的轨可以再次开启', () => {
  const { video } = mount()
  const track = { mode: 'hidden' }
  browserFeature(video.textTracks, '0', track)
  act(() => {
    video.textTracks.dispatchEvent(new Event('addtrack'))
  })
  const toggle = button('显示字幕')
  expect(toggle).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(toggle)
  expect(track.mode).toBe('showing')
  browserFeature(video.textTracks, '0', undefined)
  fireEvent.click(toggle)
  act(() => {
    video.textTracks.dispatchEvent(new Event('removetrack'))
  })
  expect(screen.queryByRole('button', { name: '显示字幕' })).toBeNull()
  const replacement = { mode: 'hidden' }
  browserFeature(video.textTracks, '0', replacement)
  act(() => {
    video.textTracks.dispatchEvent(new Event('addtrack'))
  })
  fireEvent.click(button('显示字幕'))
  expect(replacement.mode).toBe('showing')
  expect(track.mode).toBe('showing')
})

it('投屏权限被拒后保留本机播放能力，清理已结束的投屏监听不影响下一片', async () => {
  const remote = {
    watchAvailability: vi
      .fn()
      .mockRejectedValueOnce(new Error('permission'))
      .mockImplementation(async (notify: (ok: boolean) => void) => {
        notify(true)
        return 7
      }),
    prompt: vi.fn().mockRejectedValue(new Error('dismissed')),
    cancelWatchAvailability: vi.fn().mockRejectedValue(new Error('closed')),
  }
  browserFeature(HTMLVideoElement.prototype, 'remote', remote)
  const { renderState, unmount } = mount()
  expect(screen.queryByRole('button', { name: '投屏' })).toBeNull()
  await act(async () => renderState({ videoUrl: 'blob:next' }))
  await act(async () => {
    fireEvent.click(button('投屏'))
  })
  expect(button('播放')).toBeEnabled()
  unmount()
  expect(remote.cancelWatchAvailability).toHaveBeenCalledWith(7)
})

it('触屏点隐藏的分享标记只唤醒，边界外的影片区域可操作', async () => {
  const { play, pause } = mount()
  const picture = screen.getByTitle(/中央双击/)
  browserFeature(picture, 'setPointerCapture', vi.fn())
  const markers = document.createElement('div')
  markers.className = 'share-markers'
  const marker = document.createElement('button')
  markers.append(marker)
  screen.getByRole('group', { name: '播放控制' }).append(markers)
  vi.spyOn(marker, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(50, 40, 44, 44),
  )
  await act(play)
  for (const x of [50, 94]) {
    act(() => {
      vi.advanceTimersByTime(3100)
    })
    const point = {
      clientX: x,
      clientY: 44,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
    }
    fireEvent.pointerDown(picture, point)
    fireEvent.click(picture, point)
    act(() => {
      vi.advanceTimersByTime(350)
    })
    expect(picture.setPointerCapture).toHaveBeenCalledTimes(1)
    expect(pause).not.toHaveBeenCalled()
  }
})

it('第二次按下后没有收到点击，下一次触屏重新判定单击', async () => {
  const { play, video } = mount()
  const picture = screen.getByTitle(/中央双击/)
  const point = {
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    clientX: 10,
  }
  fireEvent.pointerDown(picture, point)
  fireEvent.click(picture, point)
  fireEvent.pointerDown(picture, point)
  fireEvent.pointerDown(picture, point)
  fireEvent.click(picture, point)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350)
  })
  expect(play).not.toHaveBeenCalled()
  expect(screen.getByRole('region', { name: '视频播放器' })).toHaveAttribute(
    'data-idle',
    'true',
  )
  expect(video.currentTime).toBe(0)
})

it('换集尚未解码时仍可手动授权开播，不接受旧片的跳转和倍速', async () => {
  const { video, renderState, play } = mount({ onlineKey: '1', seriesStart: 1 })
  fireEvent.loadedData(video)
  renderState({ onlineKey: '2', videoUrl: 'blob:next', followState: 'blocked' })
  expect(button('前进 10 秒')).toBeDisabled()
  expect(button('播放速度 1×')).toBeDisabled()
  await act(async () => fireEvent.click(button('播放')))
  expect(play).toHaveBeenCalledOnce()
  fireEvent.loadedData(video)
  expect(button('前进 10 秒')).toBeEnabled()
  expect(button('播放速度 1×')).toBeEnabled()
})

it('退出房间后忽略系统迟到的全屏拒绝', async () => {
  const { panel, unmount } = fullscreenPlayer()
  let reject!: (reason: Error) => void
  browserFeature(
    panel,
    'requestFullscreen',
    () =>
      new Promise((_, fail) => {
        reject = fail
      }),
  )
  fireEvent.click(button('全屏'))
  unmount()
  await act(async () => reject(new Error('gone')))
  expect(toast.error).not.toHaveBeenCalled()
})

it('鼠标留在控制栏时保持可见，离开三秒后收起，暂停时一直可见', async () => {
  const { play, pause } = mount()
  const panel = screen.getByRole('region', { name: '视频播放器' })
  const controls = screen.getByRole('group', { name: '播放控制' })
  browserFeature(window, 'matchMedia', (query: string) => ({
    matches: query === '(hover: hover)',
  }))
  await act(play)
  vi.spyOn(panel, 'querySelector').mockReturnValueOnce(controls)
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(panel).toHaveAttribute('data-idle', 'false')
  fireEvent.pointerLeave(panel, { pointerType: 'mouse' })
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(panel).toHaveAttribute('data-idle', 'true')
  act(() => {
    pause()
    vi.advanceTimersByTime(6000)
  })
  expect(panel).toHaveAttribute('data-idle', 'false')
})

it('连续全屏时，第一次请求迟到的拒绝不能撤下新会话的方向锁', async () => {
  const { video, panel, change, lock, unlock } = fullscreenPlayer()
  fireEvent.loadedMetadata(video)
  let reject!: (reason: Error) => void
  browserFeature(
    panel,
    'requestFullscreen',
    vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, fail) => {
            reject = fail
          }),
      )
      .mockResolvedValue(undefined),
  )
  fireEvent.click(button('全屏'))
  fireEvent.click(button('全屏'))
  change(panel)
  expect(lock).toHaveBeenCalledOnce()
  await act(async () => reject(new Error('superseded')))
  expect(panel).toHaveAttribute('data-page-fullscreen', 'false')
  expect(button('退出全屏')).toBeEnabled()
  expect(unlock).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
  change(null)
  expect(unlock).toHaveBeenCalledOnce()
})

it('未设置片源时视频不请求页面自身，替换外部引用保留同一媒体节点', () => {
  const capture = vi.fn()
  const props = {
    sessionKey: 'first',
    notice: null,
    subtitle: null,
    streamStatus: null,
    retryStream: vi.fn(),
    followState: 'following' as const,
    triggerResync: vi.fn(),
  }
  const { rerender } = render(<VideoPlayer {...props} ref={capture} src="" />)
  const video = document.querySelector('video')!
  expect(video).not.toHaveAttribute('src')
  expect(capture).toHaveBeenCalledWith(video)
  rerender(<VideoPlayer {...props} ref={null} src="blob:next" />)
  expect(capture).toHaveBeenLastCalledWith(null)
  expect(document.querySelector('video')).toBe(video)
  expect(video).toHaveAttribute('src', 'blob:next')
})

it('媒体节点尚未挂载时，音量、倍速和画中画操作不改变页面或触发播放', () => {
  browserFeature(document, 'pictureInPictureEnabled', true)
  const play = vi.fn()
  const exit = vi.fn()
  browserFeature(
    document,
    'pictureInPictureElement',
    document.createElement('video'),
  )
  browserFeature(document, 'exitPictureInPicture', exit)
  render(
    <PlayerControls
      suspended={false}
      betweenEpisodes={false}
      playerRef={{ current: null }}
      mediaRef={{ current: null }}
      rate={1}
      isHost
      waitingForHost={false}
      fullscreen={false}
      onTogglePlay={play}
      status=""
      onSkip={vi.fn()}
      onFullscreen={vi.fn()}
    />,
  )
  expect(screen.getByRole('slider', { name: '播放进度' })).toBeDisabled()
  fireEvent.click(button('静音'))
  fireEvent.change(screen.getByRole('slider', { name: '音量' }), {
    target: { value: '0.3' },
  })
  fireEvent.click(button('播放速度 1×'))
  fireEvent.click(screen.getByRole('option', { name: '1.5×' }))
  fireEvent.click(button('画中画'))
  expect(exit).not.toHaveBeenCalled()
  expect(play).not.toHaveBeenCalled()
  expect(button('播放速度 1×')).toBeEnabled()
  expect(button('静音')).toBeEnabled()
})

it('全屏快捷键的旧回调不能在播放器卸载后退出其他元素的全屏', async () => {
  const panel = createRef<HTMLDivElement>()
  let toggle!: () => Promise<void>
  function Surface() {
    toggle = usePlayerFullscreen(panel, 16 / 9).toggleFullscreen
    return <div ref={panel} />
  }
  const exit = vi.fn()
  browserFeature(document, 'exitFullscreen', exit)
  const view = render(<Surface />)
  view.unmount()
  browserFeature(document, 'fullscreenElement', document.body)
  await toggle()
  expect(exit).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
})

async function holdFixture() {
  useAppStore.setState({ connected: true })
  const view = mount()
  const picture = screen.getByTitle(/中央双击/)
  vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(40, 0, 200, 120),
  )
  const point = {
    pointerType: 'touch',
    pointerId: 3,
    isPrimary: true,
    button: 0,
    clientX: 150,
    clientY: 45,
  }
  const down = (x = 150) =>
    fireEvent.pointerDown(picture, { ...point, clientX: x })
  const up = () => {
    fireEvent.pointerUp(picture, point)
    fireEvent.click(picture, point)
  }
  const advance = (ms = 400) =>
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  await act(view.play)
  return { ...view, picture, point, down, up, advance }
}

it('长按按画面中线分区，跨线不换档，松手恢复原倍速且不吞下一次双击', async () => {
  const { video, picture, down, advance, up, point, pause } =
    await holdFixture()
  video.playbackRate = 1.5
  pictureTap('touch', 150)
  down()
  await advanceMediaClock(399)
  expect(video.playbackRate).toBe(1.5)
  expect(button('播放速度 1.5×')).toBeVisible()
  advance(1)
  expect(video.playbackRate).toBe(2)
  await advanceMediaClock(1)
  expect(button('播放速度 2×')).toBeVisible()
  fireEvent.pointerMove(picture, { ...point, clientX: 70 })
  advance(950)
  expect(screen.getByText('2× · 松手恢复')).toBeVisible()
  advance(300)
  expect(screen.queryByText(/松手恢复/)).toBeNull()
  expect(video.playbackRate).toBe(2)
  up()
  expect(video.playbackRate).toBe(1.5)
  expect(screen.queryByText(/松手恢复/)).toBeNull()
  expect(pause).not.toHaveBeenCalled()
  down(139)
  advance()
  expect(video.playbackRate).toBe(1.25)
  expect(screen.getByText('1.25× · 松手恢复')).toBeVisible()
  up()
  expect(video.playbackRate).toBe(1.5)
  pictureTap('touch', 150)
  expect(pause).not.toHaveBeenCalled()
  pictureTap('touch', 150)
  expect(pause).toHaveBeenCalledOnce()
})

it.each([
  '失焦',
  '后台',
  '取消',
  '失去捕获',
  '第二指',
  '暂停',
  '等待缓冲',
  '播完',
  '媒体出错',
  '清空媒体',
  '离开页面',
  '断线',
  '换房主',
  '换片',
  '换址',
  '新倍速',
])('长按中%s结束手势，迟到的抬手不覆盖新状态', async reason => {
  const { video, picture, down, advance, up, point, pause, renderState } =
    await holdFixture()
  down()
  advance()
  expect(video.playbackRate).toBe(1.5)
  act(() => {
    switch (reason) {
      case '失焦':
        window.dispatchEvent(new Event('blur'))
        break
      case '后台':
        document.dispatchEvent(new Event('visibilitychange'))
        break
      case '取消':
        fireEvent.pointerCancel(picture, point)
        break
      case '失去捕获':
        fireEvent.lostPointerCapture(picture, point)
        break
      case '第二指':
        fireEvent.pointerDown(picture, {
          ...point,
          isPrimary: false,
          pointerId: 4,
        })
        break
      case '暂停':
        pause()
        break
      case '等待缓冲':
        fireEvent.waiting(video)
        break
      case '播完':
        fireEvent.ended(video)
        break
      case '媒体出错':
        fireEvent.error(video)
        break
      case '清空媒体':
        fireEvent.emptied(video)
        break
      case '离开页面':
        window.dispatchEvent(new Event('pagehide'))
        break
      case '断线':
        useAppStore.setState({ connected: false })
        break
      case '换房主':
        useAppStore.setState({ hostId: 'next' })
        break
      case '换片':
        useAppStore.setState({ media: emptyMedia(22) })
        break
      case '换址':
        renderState({ streamStatus: 'refreshing' })
        break
      case '新倍速':
        video.playbackRate = 1.75
        fireEvent.rateChange(video)
        break
    }
  })
  expect(video.playbackRate).toBe(reason === '新倍速' ? 1.75 : 1)
  expect(screen.queryByText(/松手恢复/)).toBeNull()
  video.playbackRate = 1.5
  up()
  expect(video.playbackRate).toBe(1.5)
})

it('长按容许十像素斜向抖动，其他指针的移动和抬起不结束手势', async () => {
  const { video, picture, point, down, advance, up } = await holdFixture()
  down()
  fireEvent.pointerMove(picture, { ...point, clientX: 156, clientY: 53 })
  fireEvent.pointerMove(window, { ...point, pointerId: 9, clientY: 100 })
  advance()
  fireEvent.pointerUp(window, { ...point, pointerId: 9 })
  expect(video.playbackRate).toBe(1.5)
  up()
  expect(video.playbackRate).toBe(1)
})

it.each(['paused', 'ended', 'playbackRate'])(
  '长按生效前 %s 已变化但事件未到，计时到点和松手都保留新状态',
  async property => {
    const { video, down, advance, up } = await holdFixture()
    down()
    advance(399)
    if (property === 'playbackRate') video.playbackRate = 1.5
    else
      Object.defineProperty(video, property, {
        configurable: true,
        value: true,
      })
    advance(1)
    expect(screen.queryByText(/松手恢复/)).toBeNull()
    up()
    expect(video.playbackRate).toBe(property === 'playbackRate' ? 1.5 : 1)
  },
)

it('轻点、拖动、鼠标、暂停和成员不能启动临时调速', async () => {
  const { video, picture, point, down, up, advance, pause, play } =
    await holdFixture()
  down()
  advance(399)
  up()
  advance()
  down()
  fireEvent.pointerMove(picture, { ...point, clientX: 161 })
  advance()
  expect(video.playbackRate).toBe(1)
  fireEvent.pointerDown(picture, { ...point, pointerType: 'mouse' })
  advance()
  expect(video.playbackRate).toBe(1)
  act(() => pause())
  down()
  advance()
  expect(video.playbackRate).toBe(1)
  act(() => useAppStore.setState({ hostId: 'other' }))
  await act(play)
  down()
  advance()
  expect(video.playbackRate).toBe(1)
  expect(screen.queryByText(/松手恢复/)).toBeNull()
})

it.each([
  [0.5, 130],
  [2, 150],
])('长按到菜单边界 %s 仍提示并消费点击', async (rate, x) => {
  const { video, down, advance, up } = await holdFixture()
  video.playbackRate = rate
  down(x)
  advance()
  expect(screen.getByText(rate + '× · 松手恢复')).toBeVisible()
  up()
  expect(video.playbackRate).toBe(rate)
})
