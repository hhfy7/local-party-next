import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  FileIdentity,
  PlaybackSnapshot,
  OnlineVideo,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { playbackIdentity } from '../videoIdentity'
import { PlaybackController } from './PlaybackController'
import { correction, targetTime } from './syncPolicy'

const file: FileIdentity = {
  fileName: 'film.mp4',
  fileSize: 10,
  fileHash: 'a'.repeat(64),
}
const other = { ...file, fileHash: 'b'.repeat(64) }
const self = { id: 'self', username: '我', clientId: 'member', roomId: 'room' }

const online: OnlineVideo = {
  kind: 'online',
  player: 'native',
  provider: { id: 'bilibili', name: '哔哩哔哩' },
  videoId: 'BV1B7411m7LV',
  title: '短片',
  part: { id: 'p2', label: 'P2', durationSeconds: 100 },
  stream: { url: 'https://test.bilivideo.com/a.mp4', version: 1 },
}

class Media extends EventTarget {
  src = ''
  readyState = 1
  duration = 100
  currentTime = 0
  paused = true
  seeking = false
  ended = false
  playbackRate = 1
  play = vi.fn(async () => {
    this.paused = false
    this.dispatchEvent(new Event('play'))
  })
  pause = vi.fn(() => {
    if (!this.paused) {
      this.paused = true
      this.dispatchEvent(new Event('pause'))
    }
  })
}

function snapshot(
  sequence: number,
  kind: PlaybackSnapshot['kind'],
  timestamp: number,
  paused: boolean,
  revision = 1,
): PlaybackSnapshot {
  return {
    revision,
    sequence,
    kind,
    timestamp,
    state: paused ? 'paused' : 'playing',
    rate: 1,
    sampledAt: Date.now(),
  }
}

let controller: PlaybackController | undefined
function setup(
  host = false,
  source?: OnlineVideo,
  initial = snapshot(0, 'restore', 0, true),
) {
  const socket = {
    id: 'self',
    connected: true,
    emit: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
    emitWithAck: vi.fn().mockResolvedValue(undefined),
  }
  useAppStore.setState({
    socket: socket as unknown as NonNullable<
      ReturnType<typeof useAppStore.getState>['socket']
    >,
    connected: true,
    currentUser: self,
    hostId: host ? self.id : 'host',
    media: {
      revision: 1,
      source: source ?? { kind: 'file', file },
      playback: initial,
      subtitle: null,
    },
    playbackReceivedAt: performance.now(),
  })
  const video = new Media()
  const manual = vi.fn()
  const streamStatus = vi.fn()
  controller = new PlaybackController(
    video as unknown as HTMLVideoElement,
    playbackIdentity(useAppStore.getState().media, file)!,
    useAppStore.getState().socket!,
    manual,
    streamStatus,
  )
  controller.start()
  const update = (playback: PlaybackSnapshot) =>
    useAppStore.setState(state => ({
      media: { ...state.media, playback },
      playbackReceivedAt: performance.now(),
    }))
  return { video, socket, manual, update, controller, streamStatus }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  controller?.dispose()
  controller = undefined
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.useRealTimers()
})

describe('播放快照和媒体控制', () => {
  it('成员加载匹配视频并跟随离散命令，不向房间发送播放控制', () => {
    const { video, update, socket } = setup()
    update(snapshot(1, 'play', 12, false))
    expect(video.paused).toBe(false)
    expect(video.currentTime).toBeCloseTo(12, 1)
    update(snapshot(2, 'seek', 30, true))
    expect(video.paused).toBe(true)
    expect(video.currentTime).toBe(30)
    vi.advanceTimersByTime(3000)
    expect(
      socket.emit.mock.calls.some(call => call[0] === 'playback_command'),
    ).toBe(false)
  })
  it('不同媒体不跟随，换片暂停旧视频', () => {
    const { video, update } = setup()
    update(snapshot(1, 'play', 5, false))
    useAppStore.setState({
      media: {
        revision: 2,
        source: { kind: 'file', file: other },
        subtitle: null,
        playback: snapshot(0, 'restore', 0, true, 2),
      },
    })
    expect(video.paused).toBe(true)
    const time = video.currentTime
    update(snapshot(1, 'play', 40, false, 2))
    expect(video.currentTime).toBe(time)
    expect(video.paused).toBe(true)
  })
  it('主动暂停时心跳不强制播放，手动同步恢复播放', () => {
    const { video, update, controller, manual } = setup()
    update(snapshot(1, 'play', 5, false))
    video.pause()
    update(snapshot(2, 'heartbeat', 10, false))
    update(snapshot(3, 'seek', 20, true))
    update(snapshot(4, 'play', 10, false))
    expect(video.paused).toBe(true)
    expect(manual).toHaveBeenLastCalledWith('local')
    controller.resync()
    expect(video.paused).toBe(false)
    expect(video.currentTime).toBeCloseTo(10, 1)
  })
  it('旧的原生播放请求被房主暂停中止，不阻塞随后的播放', async () => {
    const { video, update, manual } = setup()
    let reject!: (error: DOMException) => void
    video.play.mockImplementationOnce(() => {
      video.paused = false
      video.dispatchEvent(new Event('play'))
      return new Promise<void>((_, fail) => {
        reject = fail
      })
    })
    update(snapshot(1, 'play', 5, false))
    update(snapshot(2, 'pause', 5, true))
    update(snapshot(3, 'play', 5, false))
    reject(new DOMException('Interrupted by pause()', 'AbortError'))
    await Promise.resolve()
    expect(video.paused).toBe(false)
    expect(manual).toHaveBeenLastCalledWith('following')
    update(snapshot(4, 'pause', 5, true))
    expect(video.paused).toBe(true)
    update(snapshot(5, 'play', 5, false))
    expect(video.paused).toBe(false)
  })
  it('暂时中止播放可以在下一次快照恢复，真正的策略拒绝提示追赶', async () => {
    const { video, update, manual, controller } = setup()
    video.play.mockRejectedValueOnce(
      new DOMException('Interrupted', 'AbortError'),
    )
    update(snapshot(1, 'play', 5, false))
    await Promise.resolve()
    expect(manual).toHaveBeenLastCalledWith('following')
    video.play.mockRejectedValueOnce(
      new DOMException('Policy', 'NotAllowedError'),
    )
    update(snapshot(2, 'heartbeat', 5, false))
    await Promise.resolve()
    expect(manual).toHaveBeenLastCalledWith('blocked')
    controller.resync()
    expect(video.paused).toBe(false)
    expect(manual).toHaveBeenLastCalledWith('following')
  })
  it('连续快照先于浏览器事件到达时，分别消费每个远程播放和暂停事件', () => {
    const { video, update, manual } = setup()
    const events: Event[] = []
    video.play.mockImplementation(async () => {
      video.paused = false
      events.push(new Event('play'))
    })
    video.pause.mockImplementation(() => {
      video.paused = true
      events.push(new Event('pause'))
    })
    update(snapshot(1, 'play', 0, false))
    update(snapshot(2, 'pause', 0, true))
    update(snapshot(3, 'play', 0, false))
    update(snapshot(4, 'pause', 0, true))
    update(snapshot(5, 'play', 0, false))
    for (const event of events) video.dispatchEvent(event)
    expect(manual).toHaveBeenLastCalledWith('following')
    video.paused = true
    video.dispatchEvent(new Event('pause'))
    expect(manual).toHaveBeenLastCalledWith('local')
  })
  it('小漂移用速率修正，大漂移才跳转', () => {
    const { video, update } = setup()
    update(snapshot(1, 'play', 10, false))
    video.currentTime = 10
    update(snapshot(2, 'heartbeat', 10.8, false))
    expect(video.playbackRate).toBe(1.04)
    expect(video.currentTime).toBe(10)
    update(snapshot(3, 'heartbeat', 15, false))
    expect(video.playbackRate).toBe(1)
    expect(video.currentTime).toBeCloseTo(15, 1)
  })
  it('1.75 倍速跟随后基准不被漂移修正覆盖', () => {
    const { video, update } = setup()
    update({ ...snapshot(1, 'play', 10, false), rate: 1.75 })
    expect(video.playbackRate).toBe(1.75)
    video.currentTime = 13.5
    update({ ...snapshot(2, 'heartbeat', 13.5, false), rate: 1.75 })
    expect(video.playbackRate).toBe(1.75)
    expect(video.currentTime).toBe(13.5)
  })
  it('离散跳转立即发布当前媒体版本；拖拽产生的 pause 不先广播', () => {
    const { video, socket } = setup(true)
    socket.emit.mockClear()
    video.paused = false
    video.pause()
    video.currentTime = 25
    video.seeking = true
    video.dispatchEvent(new Event('seeking'))
    vi.advanceTimersByTime(100)
    video.seeking = false
    video.dispatchEvent(new Event('seeked'))
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'playback_command',
      expect.objectContaining({
        revision: 1,
        kind: 'seek',
        timestamp: 25,
        state: 'paused',
      }),
    )
  })
  it('房主连接改变后重新发布已挂载视频的实际进度', () => {
    const { video, socket } = setup(true)
    socket.emit.mockClear()
    video.currentTime = 22
    useAppStore.setState({ connected: false })
    socket.id = 'new-self'
    useAppStore.setState({
      connected: true,
      currentUser: { ...self, id: socket.id },
      hostId: socket.id,
    })
    expect(socket.emit).not.toHaveBeenCalledWith(
      'publish_file',
      expect.anything(),
    )
    expect(
      socket.emit.mock.calls
        .flat()
        .some(arg => typeof arg === 'object' && arg?.file),
    ).toBe(false)
    expect(socket.emit).toHaveBeenCalledWith(
      'playback_command',
      expect.objectContaining({ kind: 'restore', timestamp: 22 }),
    )
  })
  it('成员主动脱离后重连，保留个人倍速与进度', () => {
    const { video, socket, manual, update } = setup()
    video.currentTime = 32
    video.playbackRate = 1.5
    video.dispatchEvent(new Event('ratechange'))
    useAppStore.setState({ connected: false })
    socket.id = 'reconnected'
    useAppStore.setState({
      connected: true,
      currentUser: { ...self, id: socket.id },
    })
    update(snapshot(2, 'play', 70, false))
    expect(video).toMatchObject({
      currentTime: 32,
      playbackRate: 1.5,
      paused: true,
    })
    expect(manual).toHaveBeenLastCalledWith('local')
  })
  it('接任房主时等待新媒体版本再发布本地播放状态', () => {
    const { video, socket } = setup()
    video.currentTime = 29
    socket.emit.mockClear()
    useAppStore.setState({ hostId: self.id })
    video.dispatchEvent(new Event('ratechange'))
    video.dispatchEvent(new Event('seeking'))
    expect(socket.emit).not.toHaveBeenCalledWith(
      'playback_command',
      expect.anything(),
    )
    useAppStore.setState({
      media: {
        revision: 2,
        source: { kind: 'file', file },
        playback: snapshot(0, 'restore', 29, true, 2),
        subtitle: null,
      },
    })
    expect(socket.emit).toHaveBeenCalledWith(
      'playback_command',
      expect.objectContaining({ revision: 2, kind: 'restore', timestamp: 29 }),
    )
  })
  it('卸载取消所有计时器及订阅，不再发送命令', () => {
    const { video, socket, controller, update } = setup(true)
    video.paused = false
    video.pause()
    controller.dispose()
    socket.emit.mockClear()
    vi.advanceTimersByTime(10_000)
    update(snapshot(5, 'play', 30, false))
    expect(socket.emit).not.toHaveBeenCalled()
  })
})

describe('纯同步策略', () => {
  it('使用单调时钟、延迟估算及长度边界', () => {
    expect(
      targetTime(snapshot(1, 'play', 4, false), 1000, 1800, 200, 100),
    ).toBe(5)
    expect(
      targetTime(snapshot(1, 'pause', 4, true), 1000, 1800, 200, 100),
    ).toBe(4)
    expect(
      targetTime(snapshot(1, 'play', 99.9, false), 1000, 1800, 200, 100),
    ).toBe(100)
  })
  it('微小误差不调整播放速度', () => {
    expect(correction(10, 10.1)).toEqual({ type: 'rate', rate: 1 })
    expect(correction(10, 9.3)).toEqual({ type: 'rate', rate: 0.96 })
    expect(correction(10, 20)).toEqual({ type: 'seek', time: 20 })
  })
})

it('松手立即发布一次目标，短暂解码不会暂停其他成员', () => {
  const { video, socket } = setup(true)
  socket.emit.mockClear()
  video.paused = false
  video.currentTime = 35
  video.seeking = true
  video.dispatchEvent(new Event('seeking'))
  video.dispatchEvent(new Event('waiting'))
  const seek = expect.objectContaining({
    kind: 'seek',
    state: 'playing',
    timestamp: 35,
  })
  expect(socket.emit).toHaveBeenCalledExactlyOnceWith('playback_command', seek)
  vi.advanceTimersByTime(400)
  video.seeking = false
  video.readyState = 2
  video.dispatchEvent(new Event('seeked'))
  video.dispatchEvent(new Event('waiting'))
  vi.advanceTimersByTime(200)
  expect(socket.emit).toHaveBeenCalledExactlyOnceWith('playback_command', seek)
  video.readyState = 4
  video.dispatchEvent(new Event('playing'))
  expect(socket.emit).toHaveBeenLastCalledWith(
    'playback_command',
    expect.objectContaining({ kind: 'heartbeat', state: 'playing' }),
  )
})

it('目标持续缺帧时确实通知等待，暂停与恢复在解码期间也能同步', () => {
  const { video, socket } = setup(true)
  video.paused = false
  video.seeking = true
  video.currentTime = 35
  video.dispatchEvent(new Event('seeking'))
  vi.advanceTimersByTime(2100)
  expect(socket.emit).toHaveBeenLastCalledWith(
    'playback_command',
    expect.objectContaining({
      kind: 'waiting',
      state: 'waiting',
      timestamp: 35,
    }),
  )
  video.pause()
  vi.advanceTimersByTime(100)
  expect(socket.emit).toHaveBeenLastCalledWith(
    'playback_command',
    expect.objectContaining({ kind: 'pause', state: 'paused' }),
  )
  void video.play()
  expect(socket.emit).toHaveBeenLastCalledWith(
    'playback_command',
    expect.objectContaining({ kind: 'play', state: 'playing' }),
  )
})

it('成员正在解码目标时心跳不重新定位，下一条离散跳转仍立即生效', () => {
  const { video, update } = setup()
  update(snapshot(1, 'seek', 35, false))
  video.seeking = true
  update(snapshot(2, 'heartbeat', 37, false))
  expect(video.currentTime).toBeCloseTo(35, 1)
  update(snapshot(3, 'seek', 20, false))
  expect(video.currentTime).toBeCloseTo(20, 1)
})

describe('在线影片换址', () => {
  const replacement = {
    success: true,
    stream: { version: 2, url: 'https://test.bilivideo.com/b.mp4' },
  }
  it('同一次播放收到全新的快照对象，继续跟随并接受在途换址结果', async () => {
    const { video, socket, manual } = setup(false, online)
    const refreshed = structuredClone(online)
    refreshed.title = '标题更新'
    refreshed.stream = { version: 2, url: 'https://test.bilivideo.com/b.mp4' }
    const media = useAppStore.getState().media
    useAppStore.setState({
      media: {
        ...media,
        source: refreshed,
        playback: snapshot(1, 'seek', 20, true),
      },
    })
    expect(video.currentTime).toBe(20)
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    useAppStore.setState({
      media: {
        ...media,
        source: structuredClone(refreshed),
        playback: snapshot(2, 'seek', 40, true),
      },
    })
    await Promise.resolve()
    expect(video.src).toBe(replacement.stream.url)
    video.dispatchEvent(new Event('loadedmetadata'))
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    expect(video.currentTime).toBe(40)
    expect(manual).toHaveBeenLastCalledWith('following')
  })

  it.each([
    ['新版本重放原片', 2, online],
    [
      '改平台',
      1,
      { ...online, provider: { ...online.provider, id: 'another' } },
    ],
    ['改视频', 1, { ...online, videoId: 'another' }],
    ['改分集', 1, { ...online, part: { ...online.part, id: 'p3' } }],
  ] as const)(
    '%s 后忽略旧播放器的所有迟到事件',
    async (_, revision, source) => {
      const { video, socket, streamStatus } = setup(true, online)
      socket.emitWithAck.mockResolvedValueOnce(replacement)
      video.dispatchEvent(new Event('error'))
      socket.emit.mockClear()
      streamStatus.mockClear()
      useAppStore.setState({
        media: {
          source,
          revision,
          subtitle: null,
          playback: snapshot(1, 'seek', 28, true, revision),
        },
      })
      await Promise.resolve()
      video.readyState = 2
      video.dispatchEvent(new Event('loadeddata'))
      video.dispatchEvent(new Event('seeking'))
      expect(video.src).toBe('')
      expect(streamStatus).not.toHaveBeenCalled()
      expect(socket.emit).not.toHaveBeenCalled()
    },
  )

  it('首帧才报告就绪，换址期间隔离原生事件，成员按最近一次命令定位', async () => {
    const { video, socket, update, manual, streamStatus } = setup(false, online)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'online_ready',
      expect.anything(),
    )
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    expect(socket.emit).toHaveBeenCalledWith('online_ready', {
      revision: 1,
      duration: 100,
    })
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    expect(video.src).toBe(replacement.stream.url)
    expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
    video.dispatchEvent(new Event('pause'))
    video.dispatchEvent(new Event('seeking'))
    video.dispatchEvent(new Event('ratechange'))
    update(snapshot(2, 'seek', 52, true))
    expect(video.currentTime).toBe(0)
    video.dispatchEvent(new Event('loadedmetadata'))
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    expect(video.currentTime).toBe(52)
    expect(manual).toHaveBeenLastCalledWith('following')
    video.dispatchEvent(new Event('error'))
    expect(streamStatus).toHaveBeenLastCalledWith('failed')
    expect(
      socket.emitWithAck.mock.calls.filter(
        ([event]) => event === 'refresh_stream',
      ),
    ).toHaveLength(1)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'publish_file',
      expect.anything(),
    )
  })
  it('房主故障先等待，加载后恢复跳转目标、播放意图和倍速', async () => {
    const { video, socket } = setup(true, online)
    await video.play()
    video.playbackRate = 1.75
    video.currentTime = 60
    video.seeking = true
    video.dispatchEvent(new Event('seeking'))
    socket.emit.mockClear()
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    video.currentTime = 0
    video.playbackRate = 1
    video.pause()
    vi.advanceTimersByTime(2500)
    expect(socket.emit).toHaveBeenCalledWith(
      'playback_command',
      expect.objectContaining({
        kind: 'waiting',
        state: 'waiting',
        timestamp: 60,
        rate: 1.75,
      }),
    )
    video.dispatchEvent(new Event('loadedmetadata'))
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    video.dispatchEvent(new Event('seeked'))
    await Promise.resolve()
    expect(socket.emit).toHaveBeenLastCalledWith(
      'playback_command',
      expect.objectContaining({
        kind: 'restore',
        state: 'playing',
        timestamp: 60,
        rate: 1.75,
      }),
    )
    expect(
      socket.emit.mock.calls.filter(([event]) => event === 'playback_command'),
    ).toHaveLength(2)
  })
  it('已脱离成员保留个人位置与速度，追赶后再按房间快照播放', async () => {
    const { video, socket, update, controller, manual } = setup(false, online)
    video.currentTime = 24
    video.playbackRate = 0.75
    video.dispatchEvent(new Event('seeking'))
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    video.currentTime = 0
    video.playbackRate = 1
    update(snapshot(2, 'play', 40, false))
    video.dispatchEvent(new Event('loadedmetadata'))
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    expect(video).toMatchObject({
      currentTime: 24,
      playbackRate: 0.75,
      paused: true,
    })
    expect(manual).toHaveBeenLastCalledWith('local')
    controller.resync()
    expect(video).toMatchObject({
      currentTime: 40,
      playbackRate: 1,
      paused: false,
    })
  })
  it('播放地址失效导致的 play 拒绝不会被当成自动播放权限错误', async () => {
    const { video, manual, update } = setup(false, online)
    video.play.mockRejectedValueOnce(
      new DOMException('Source failed', 'NotSupportedError'),
    )
    update(snapshot(1, 'play', 1, false))
    await Promise.resolve()
    expect(manual).toHaveBeenLastCalledWith('following')
  })
  it('换片后丢弃旧请求，不覆盖新播放器', async () => {
    const { video, socket } = setup(false, online)
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    useAppStore.setState({
      media: { source: null, revision: 2, playback: null, subtitle: null },
    })
    await Promise.resolve()
    expect(video.src).toBe('')
  })
})

it('P2-01 换址仅收到 stalled 时退出等待，重试只请求新版本，迟到元数据不复活失败状态', async () => {
  const { video, socket, controller, streamStatus } = setup(false, online)
  const reply = (version: number) => ({
    success: true,
    stream: { version, url: 'https://test.bilivideo.com/' + version },
  })
  socket.emitWithAck.mockResolvedValueOnce(reply(2))
  video.dispatchEvent(new Event('error'))
  await Promise.resolve()
  expect(socket.timeout).toHaveBeenCalledWith(12000)
  video.dispatchEvent(new Event('stalled'))
  expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
  vi.advanceTimersByTime(120000)
  video.dispatchEvent(new Event('loadedmetadata'))
  expect(streamStatus).toHaveBeenLastCalledWith('failed')
  socket.emitWithAck.mockResolvedValueOnce(reply(3))
  await controller.retryStream()
  expect(socket.emitWithAck).toHaveBeenLastCalledWith('refresh_stream', {
    revision: 1,
    version: 2,
  })
  expect(video.src).toBe(reply(3).stream.url)
  video.dispatchEvent(new Event('loadedmetadata'))
  video.readyState = 2
  video.dispatchEvent(new Event('loadeddata'))
  vi.advanceTimersByTime(120000)
  expect(streamStatus).toHaveBeenLastCalledWith(null)
})

it('P2-01 新地址只有元数据但始终没有画面，不能解除等待或丢失重试入口', async () => {
  const { video, socket, streamStatus } = setup(false, online)
  socket.emitWithAck.mockResolvedValueOnce({
    success: true,
    stream: { version: 2, url: 'https://test.bilivideo.com/metadata-only' },
  })
  video.dispatchEvent(new Event('error'))
  await Promise.resolve()
  video.dispatchEvent(new Event('loadedmetadata'))
  video.dispatchEvent(new Event('stalled'))
  vi.advanceTimersByTime(14999)
  expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
  vi.advanceTimersByTime(1)
  expect(streamStatus).toHaveBeenLastCalledWith('failed')
  video.readyState = 2
  video.dispatchEvent(new Event('loadeddata'))
  expect(streamStatus).toHaveBeenLastCalledWith('failed')
})

it('P2-01 取址请求失败后可重试，卸载会取消媒体等待', async () => {
  const { video, socket, controller, streamStatus } = setup(false, online)
  socket.emitWithAck.mockRejectedValueOnce(new Error('timeout'))
  video.dispatchEvent(new Event('error'))
  await Promise.resolve()
  expect(streamStatus).toHaveBeenLastCalledWith('failed')
  socket.emitWithAck.mockResolvedValueOnce({
    success: true,
    stream: { version: 2, url: 'https://test.bilivideo.com/retry' },
  })
  await controller.retryStream()
  controller.dispose()
  vi.advanceTimersByTime(120000)
  expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
})

it('P1-08 本地房主解码故障后停发心跳，避免后台恢复重启房间', () => {
  const { video, socket } = setup(true)
  video.paused = false
  Object.defineProperty(video, 'error', { value: { code: 3 } })
  video.dispatchEvent(new Event('error'))
  socket.emit.mockClear()
  vi.advanceTimersByTime(2100)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(socket.emit).not.toHaveBeenCalledWith(
    'playback_command',
    expect.anything(),
  )
})
it('P2-01 重连后忽略旧连接的取址结果，允许本机重试', async () => {
  const { video, socket, streamStatus } = setup(false, online)
  socket.emitWithAck.mockResolvedValueOnce({
    success: true,
    stream: { version: 2, url: 'https://test.bilivideo.com/stale' },
  })
  video.dispatchEvent(new Event('error'))
  socket.id = 'new-connection'
  useAppStore.setState({ currentUser: { ...self, id: socket.id } })
  await Promise.resolve()
  expect(video.src).toBe('')
  expect(streamStatus).toHaveBeenLastCalledWith('failed')
})

it('A2 首次定位的 seeking 迟到时按实际播放时间判断，之后用户拖动仍能脱离', () => {
  const { video, update, manual } = setup()
  update({ ...snapshot(1, 'play', 4, false), rate: 2 })
  vi.advanceTimersByTime(80)
  video.currentTime = 4.14
  video.dispatchEvent(new Event('seeking'))
  video.dispatchEvent(new Event('seeked'))
  expect(manual).toHaveBeenLastCalledWith('following')
  update(snapshot(2, 'seek', 20, false))
  expect(video.currentTime).toBeCloseTo(20, 1)
  video.currentTime = 9
  video.dispatchEvent(new Event('seeking'))
  expect(manual).toHaveBeenLastCalledWith('local')
  update(snapshot(3, 'seek', 25, false))
  expect(video.currentTime).toBe(9)
})

it('P1-10 开播仅落后一个心跳内可追回的距离，暂时调速并避免重新解码', () => {
  const { video, update, manual } = setup()
  video.currentTime = 2
  update({ ...snapshot(1, 'play', 2.15, false), rate: 2 })
  expect(video.currentTime).toBe(2)
  expect(video.playbackRate).toBeCloseTo(2.075)
  video.dispatchEvent(new Event('ratechange'))
  expect(manual).toHaveBeenLastCalledWith('following')
  // The first periodic heartbeat can arrive well before two seconds.
  video.currentTime = 3.9
  update({ ...snapshot(2, 'heartbeat', 4, false), rate: 2 })
  expect(video.playbackRate).toBeCloseTo(2.05)
  video.currentTime = 6.15
  update({ ...snapshot(3, 'heartbeat', 6.18, false), rate: 2 })
  expect(video.playbackRate).toBe(2)
  update({ ...snapshot(4, 'pause', 6.15, true), rate: 2 })
  expect(video.paused).toBe(true)
  update({ ...snapshot(5, 'seek', 7, true), rate: 2 })
  expect(video.currentTime).toBe(7)
})
