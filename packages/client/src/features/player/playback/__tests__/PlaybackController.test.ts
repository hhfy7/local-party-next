import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  FileIdentity,
  PlaybackSnapshot,
  OnlineVideo,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { playbackIdentity } from '../../videoIdentity'
import { holdRate, releaseRate } from '../heldRate'
import { PlaybackController } from '../PlaybackController'

const file: FileIdentity = {
  fileName: 'film.mp4',
  fileSize: 10,
  fileHash: 'a'.repeat(64),
}
const other = { ...file, fileHash: 'b'.repeat(64) }
const self = {
  id: 'self',
  username: '我',
  alias: 'A',
  clientId: 'member',
  roomId: 'room',
}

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
  networkState: number = HTMLMediaElement.NETWORK_LOADING
  buffered = { length: 0, start: () => 0, end: () => 0 }
  load = vi.fn()
  duration = 100
  currentTime = 0
  paused = true
  muted = false
  volume = 1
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
    lastSeek: kind === 'seek' ? { sequence, timestamp } : null,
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
  hold = false,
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
      revision: initial.revision,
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
  controller.start(hold)
  const update = (playback: PlaybackSnapshot) =>
    useAppStore.setState(state => ({
      media: { ...state.media, playback },
      playbackReceivedAt: performance.now(),
    }))
  return { video, socket, manual, update, controller, streamStatus }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.restoreAllMocks()
  controller?.dispose()
  controller = undefined
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.useRealTimers()
})

describe('播放快照和媒体控制', () => {
  it.each(['本地跟随', '本地临时暂停', '在线连续观看'])(
    '回前台只对需要重定位的成员追赶，%s',
    mode => {
      const visible = vi.spyOn(document, 'visibilityState', 'get')
      const { video, update, socket } = setup(
        false,
        mode === '在线连续观看' ? online : undefined,
      )
      update({ ...snapshot(1, 'play', 10, false), rate: 2 })
      if (mode === '本地临时暂停') video.pause()
      visible.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(3000)
      expect(video.currentTime).toBe(10)
      visible.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      expect(video.currentTime).toBe(mode === '本地跟随' ? 16 : 10)
      expect(video.paused).toBe(mode === '本地临时暂停')
      expect(socket.emit).not.toHaveBeenCalledWith(
        'playback_command',
        expect.anything(),
      )
    },
  )

  it('连播换集沿用临时暂停，元数据迟到仍按新跳转定位，手动追赶才能开播', () => {
    const first = snapshot(2, 'heartbeat', 8, false)
    const { video, controller, update, manual } = setup(
      false,
      online,
      first,
      true,
    )
    expect(video.paused).toBe(true)
    expect(video.play).not.toHaveBeenCalled()
    expect(manual).toHaveBeenLastCalledWith('paused')
    video.readyState = 0
    video.duration = NaN
    update(snapshot(3, 'seek', 41, false))
    expect(video.currentTime).toBe(8)
    video.readyState = 2
    video.duration = 120
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(video).toMatchObject({ paused: true, currentTime: 41 })
    video.readyState = 0
    video.duration = NaN
    controller.resync()
    expect(video.play).toHaveBeenCalledOnce()
    update(snapshot(4, 'seek', 52, false))
    video.readyState = 4
    video.duration = 120
    video.dispatchEvent(new Event('playing'))
    expect(video).toMatchObject({ paused: false, currentTime: 52 })
    expect(manual).toHaveBeenLastCalledWith('following')
  })

  it.each(['断线', '换片', '销毁', '换址中'])(
    '旧的追赶操作在%s时不重启播放器或上报状态',
    reason => {
      const { video, controller, socket, update } = setup(
        false,
        reason === '换址中' ? online : undefined,
      )
      update(snapshot(1, 'play', 10, false))
      video.pause()
      if (reason === '断线') useAppStore.setState({ connected: false })
      if (reason === '销毁') controller.dispose()
      if (reason === '换片')
        useAppStore.setState(state => ({
          media: { ...state.media, source: { kind: 'file', file: other } },
        }))
      if (reason === '换址中') {
        socket.emitWithAck.mockImplementationOnce(() => new Promise(() => {}))
        video.dispatchEvent(new Event('error'))
      }
      socket.emit.mockClear()
      video.play.mockClear()
      controller.resync()
      expect(video.paused).toBe(true)
      expect(video.play).not.toHaveBeenCalled()
      expect(socket.emit).not.toHaveBeenCalled()
    },
  )

  it('房主暂停和跳转后数据已到时，迟到的 waiting 不能把全房带回缓冲', async () => {
    const { video, socket } = setup(true)
    const waiting = () =>
      socket.emit.mock.calls.filter(
        ([name, event]) =>
          name === 'playback_command' && event.state === 'waiting',
      )
    video.dispatchEvent(new Event('waiting'))
    await video.play()
    video.seeking = true
    video.dispatchEvent(new Event('waiting'))
    vi.advanceTimersByTime(1999)
    video.readyState = 3
    video.seeking = false
    vi.advanceTimersByTime(1)
    video.dispatchEvent(new Event('waiting'))
    expect(waiting()).toEqual([])
    video.readyState = 2
    video.dispatchEvent(new Event('waiting'))
    expect(waiting()).toHaveLength(1)
    video.ended = true
    socket.emit.mockClear()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(socket.emit).not.toHaveBeenCalledWith(
      'playback_command',
      expect.anything(),
    )
  })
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
  it('房间暂停期间系统播放键只能恢复跟随，不能自己开播', async () => {
    const { video, update, manual, socket } = setup()
    update(snapshot(1, 'play', 5, false))
    video.pause()
    update(snapshot(2, 'pause', 12, true))
    expect(video.currentTime).toBe(5)
    await video.play()
    expect(video).toMatchObject({ paused: true, currentTime: 12 })
    expect(manual).toHaveBeenLastCalledWith('following')
    update(snapshot(3, 'play', 12, false))
    expect(video.paused).toBe(false)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'playback_command',
      expect.anything(),
    )
  })
  it('主动暂停后可在下一次房主跳转前自行追赶，普通心跳不强制播放', () => {
    const { video, update, controller, manual } = setup()
    update(snapshot(1, 'play', 5, false))
    video.pause()
    update(snapshot(2, 'heartbeat', 10, false))
    update(snapshot(3, 'pause', 20, true))
    update(snapshot(4, 'play', 10, false))
    expect(video.paused).toBe(true)
    expect(manual).toHaveBeenLastCalledWith('paused')
    controller.resync()
    expect(video.paused).toBe(false)
    expect(video.currentTime).toBeCloseTo(10, 1)
  })
  it.each([undefined, online])(
    '本地和哔哩哔哩临时暂停期间只跟随房主跳转和倍速，恢复时尊重房间暂停 %#',
    source => {
      const { video, update, manual, socket, controller } = setup(false, source)
      update(snapshot(1, 'play', 5, false))
      video.pause()
      video.currentTime = 90
      video.dispatchEvent(new Event('seeking'))
      update(snapshot(2, 'heartbeat', 10, false))
      expect(video.currentTime).toBe(5)
      const jump = { ...snapshot(3, 'seek', 34, false), rate: 1.5 }
      update(jump)
      expect(video).toMatchObject({
        currentTime: 34,
        playbackRate: 1.5,
        paused: true,
      })
      expect(video.play).toHaveBeenCalledOnce()
      expect(socket.emit).toHaveBeenLastCalledWith('update_follow_state', {
        revision: 1,
        status: 'paused',
      })
      update(jump)
      expect(manual).toHaveBeenLastCalledWith('paused')
      socket.id = 'rejoined'
      useAppStore.setState({ currentUser: { ...self, id: socket.id } })
      expect(video.paused).toBe(true)
      expect(manual).toHaveBeenLastCalledWith('paused')
      update(snapshot(4, 'seek', 9, true))
      expect(video).toMatchObject({
        currentTime: 9,
        playbackRate: 1,
        paused: true,
      })
      expect(manual).toHaveBeenLastCalledWith('paused')
      controller.resync()
      expect(video.paused).toBe(true)
      expect(manual).toHaveBeenLastCalledWith('following')
      expect(socket.emit).not.toHaveBeenCalledWith(
        'playback_command',
        expect.anything(),
      )
    },
  )
  it('临时暂停期间重连只收到心跳，先停在跳转目标，点击播放再跟上房间', () => {
    const { video, update, manual, socket, controller } = setup()
    update(snapshot(1, 'play', 4, false))
    video.pause()
    useAppStore.setState({ connected: false })
    update({
      ...snapshot(3, 'heartbeat', 42, false),
      lastSeek: { sequence: 2, timestamp: 34 },
    })
    socket.id = 'reconnected'
    useAppStore.setState({
      connected: true,
      currentUser: { ...self, id: socket.id },
    })
    expect(video).toMatchObject({ currentTime: 34, paused: true })
    update({
      ...snapshot(4, 'heartbeat', 44, false),
      lastSeek: { sequence: 2, timestamp: 34 },
    })
    expect(manual).toHaveBeenLastCalledWith('paused')
    expect(video).toMatchObject({ currentTime: 34, paused: true })
    controller.resync()
    expect(video).toMatchObject({ currentTime: 44, paused: false })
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
  it('暂时中止播放可以在下一次快照恢复，有声自动播放受限时静音跟随', async () => {
    const { video, update, manual } = setup()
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
    expect(video.muted).toBe(true)
    expect(video.paused).toBe(false)
    expect(manual).toHaveBeenLastCalledWith('following')
  })
  it('静音也被拒绝时恢复原音量，普通播放按钮直接跟上最新进度', async () => {
    const { video, update, manual } = setup(false, online)
    const rejection = new DOMException('Policy', 'NotAllowedError')
    video.play.mockRejectedValueOnce(rejection).mockRejectedValueOnce(rejection)
    update(snapshot(1, 'play', 5, false))
    await vi.advanceTimersByTimeAsync(0)
    expect(video.muted).toBe(false)
    expect(manual).toHaveBeenLastCalledWith('blocked')
    update(snapshot(2, 'heartbeat', 7, false))
    expect(video.play).toHaveBeenCalledTimes(2)
    await video.play()
    expect(video.currentTime).toBeCloseTo(7)
    expect(manual).toHaveBeenLastCalledWith('following')
  })
  it('受限成员在房主跳转时仍能定位，暂停跳转也能恢复跟随', async () => {
    const { video, update, manual } = setup()
    video.muted = true
    video.play.mockRejectedValue(new DOMException('Policy', 'NotAllowedError'))
    update(snapshot(1, 'play', 1, false))
    await Promise.resolve()
    update(snapshot(2, 'seek', 34, false))
    await Promise.resolve()
    expect(video.currentTime).toBe(34)
    expect(manual).toHaveBeenLastCalledWith('blocked')
    update(snapshot(3, 'seek', 12, true))
    expect(video).toMatchObject({ paused: true, currentTime: 12, muted: true })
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
    expect(manual).toHaveBeenLastCalledWith('paused')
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
  it('房主播放到片尾，先到的暂停事件不会在结束后补发暂停', () => {
    const { video, socket } = setup(true)
    socket.emit.mockClear()
    video.paused = false
    video.currentTime = video.duration
    video.pause()
    video.ended = true
    video.dispatchEvent(new Event('ended'))
    vi.advanceTimersByTime(100)
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'playback_command',
      expect.objectContaining({
        kind: 'ended',
        state: 'ended',
        timestamp: 100,
      }),
    )
  })
  it('房主连接改变后恢复房间进度但不重新发布文件', () => {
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
    expect(socket.emit.mock.calls.map(([event]) => event)).not.toContain(
      'publish_file',
    )
    expect(
      socket.emit.mock.calls
        .flat()
        .some(arg => typeof arg === 'object' && arg?.file),
    ).toBe(false)
    expect(video.currentTime).toBe(0)
    video.dispatchEvent(new Event('seeked'))
    expect(socket.emit).toHaveBeenCalledWith(
      'playback_command',
      expect.objectContaining({ kind: 'restore', timestamp: 0 }),
    )
  })
  it('成员临时暂停后重连保留暂停点，系统调速不能改变房间倍速', () => {
    const { video, socket, manual, update } = setup()
    update(snapshot(1, 'play', 32, false))
    video.pause()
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
      playbackRate: 1,
      paused: true,
    })
    expect(manual).toHaveBeenLastCalledWith('paused')
  })
  it.each([undefined, online])(
    '房主重连时只恢复冻结的房间进度和倍速，不发布断线后的本机时钟 %#',
    source => {
      const { video, socket, update } = setup(true, source)
      useAppStore.setState({ connected: false })
      video.currentTime = 55
      video.paused = false
      video.muted = true
      update({
        ...snapshot(3, 'waiting', 20, true),
        state: 'waiting',
        rate: 1.5,
      })
      socket.id = 'new'
      socket.emit.mockClear()
      useAppStore.setState({
        connected: true,
        currentUser: { ...self, id: socket.id },
        hostId: socket.id,
      })
      expect(video).toMatchObject({
        paused: true,
        currentTime: 20,
        playbackRate: 1.5,
        muted: true,
      })
      expect(video.play).not.toHaveBeenCalled()
      video.dispatchEvent(new Event('seeked'))
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'playback_command',
        expect.objectContaining({
          kind: 'restore',
          state: 'paused',
          timestamp: 20,
          rate: 1.5,
        }),
      )
    },
  )

  it('接任时断线，重连快照已含新版本，恢复冻结进度后可以控制播放', async () => {
    const { video, socket } = setup()
    useAppStore.setState({ connected: false })
    video.currentTime = 7
    socket.id = 'returned'
    socket.emit.mockClear()
    useAppStore.setState({
      connected: true,
      currentUser: { ...self, id: socket.id },
      hostId: socket.id,
      media: {
        revision: 2,
        source: { kind: 'file', file },
        playback: {
          ...snapshot(1, 'waiting', 42, true, 2),
          state: 'waiting',
          rate: 1.5,
        },
        subtitle: null,
      },
    })
    expect(video).toMatchObject({
      currentTime: 42,
      playbackRate: 1.5,
      paused: true,
    })
    video.dispatchEvent(new Event('seeked'))
    await video.play()
    const commands = socket.emit.mock.calls.filter(
      ([name]) => name === 'playback_command',
    )
    expect(commands.map(([, command]) => command)).toMatchObject([
      { kind: 'restore', revision: 2, timestamp: 42, state: 'paused' },
      { kind: 'play', revision: 2, timestamp: 42, state: 'playing' },
    ])
  })

  it('接任房主时等待新媒体版本，按快照暂停后只发布一次恢复', () => {
    const { video, socket } = setup()
    video.currentTime = 29
    video.paused = false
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
    vi.advanceTimersByTime(100)
    expect(video.paused).toBe(true)
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'playback_command',
      expect.objectContaining({
        revision: 2,
        kind: 'restore',
        state: 'paused',
        timestamp: 29,
      }),
    )
  })
  it('接任时的播放请求在重连后才被拒绝，不会把新会话标记为受限', async () => {
    const { video, socket, manual } = setup()
    video.play.mockRejectedValueOnce(
      new DOMException('blocked', 'NotAllowedError'),
    )
    useAppStore.setState({ hostId: self.id })
    useAppStore.setState(s => ({
      media: {
        ...s.media,
        revision: 2,
        playback: snapshot(0, 'restore', 28, false, 2),
      },
    }))
    expect(video.play).toHaveBeenCalledOnce()
    useAppStore.setState({ connected: false })
    socket.id = 'reconnected'
    useAppStore.setState({
      connected: true,
      currentUser: { ...self, id: socket.id },
      hostId: socket.id,
    })
    manual.mockClear()
    socket.emit.mockClear()
    await Promise.resolve()
    video.dispatchEvent(new Event('seeked'))
    expect(manual).toHaveBeenLastCalledWith('following')
    expect(socket.emit).not.toHaveBeenCalled()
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

it('上一帧未解码时再次微调，两次目标都立即发送，只从最后一次跳转计算缓冲等待', () => {
  const { video, socket } = setup(true, online)
  socket.emit.mockClear()
  video.paused = false
  video.seeking = true
  const seek = (timestamp: number) => {
    video.currentTime = timestamp
    video.dispatchEvent(new Event('seeking'))
    video.dispatchEvent(new Event('waiting'))
    expect(socket.emit).toHaveBeenLastCalledWith(
      'playback_command',
      expect.objectContaining({ kind: 'seek', timestamp, state: 'playing' }),
    )
  }
  seek(16.2)
  vi.advanceTimersByTime(100)
  seek(16.7)
  vi.advanceTimersByTime(1999)
  expect(socket.emit).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(1)
  expect(socket.emit).toHaveBeenCalledTimes(3)
  expect(socket.emit).toHaveBeenLastCalledWith(
    'playback_command',
    expect.objectContaining({ kind: 'waiting', timestamp: 16.7 }),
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

it('房间暂停时同一秒内前后微调都要定位，普通快照仍容忍小误差', () => {
  const { video, update } = setup()
  update(snapshot(1, 'seek', 16.2, true))
  video.seeking = true
  update(snapshot(2, 'seek', 16.3, true))
  expect(video.currentTime).toBe(16.3)
  update(snapshot(3, 'seek', 16.2, true))
  expect(video.currentTime).toBe(16.2)
  video.seeking = false
  update(snapshot(4, 'restore', 16.3, true))
  expect(video.currentTime).toBe(16.2)
  expect(video.play).not.toHaveBeenCalled()
})

it('成员正在解码目标时心跳不重新定位，下一条离散跳转仍立即生效', () => {
  const { video, update, manual } = setup()
  update(snapshot(1, 'seek', 35, false))
  video.seeking = true
  update(snapshot(2, 'heartbeat', 37, false))
  expect(video.currentTime).toBeCloseTo(35, 1)
  update(snapshot(3, 'seek', 20, false))
  expect(video.currentTime).toBeCloseTo(20, 1)
  video.dispatchEvent(new Event('seeked'))
  video.dispatchEvent(new Event('seeking'))
  video.seeking = false
  video.dispatchEvent(new Event('seeked'))
  expect(manual).toHaveBeenLastCalledWith('following')
})

describe('房主已暂停时加载在线画面', () => {
  it('只对停止预加载的成员补一次请求，收到时长后定位到最新进度，出帧才就绪', () => {
    const { video, socket, update, manual } = setup(false, online)
    video.readyState = 0
    video.duration = NaN
    update(snapshot(1, 'seek', 12, true))
    vi.advanceTimersByTime(16000)
    expect(video.load).not.toHaveBeenCalled()

    video.networkState = HTMLMediaElement.NETWORK_IDLE
    video.dispatchEvent(new Event('suspend'))
    video.dispatchEvent(new Event('suspend'))
    update(snapshot(2, 'seek', 35, true))
    expect(video.load).toHaveBeenCalledOnce()
    expect(video.play).not.toHaveBeenCalled()
    expect(video.currentTime).toBe(0)
    video.readyState = 1
    video.duration = 100
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(video.currentTime).toBe(35)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'online_ready',
      expect.anything(),
    )
    video.readyState = 2
    video.dispatchEvent(new Event('seeked'))
    expect(socket.emit).toHaveBeenCalledWith('online_ready', {
      revision: 1,
      duration: 100,
    })
    expect(manual).toHaveBeenLastCalledWith('following')
    expect(socket.emit).not.toHaveBeenCalledWith(
      'playback_command',
      expect.anything(),
    )
    update(snapshot(3, 'play', 35, false))
    expect(video.play).toHaveBeenCalledOnce()
  })

  it('仅有元数据时手动重载，同一条暂停快照仍能重新定位', () => {
    const { video, manual } = setup(
      false,
      online,
      snapshot(2, 'pause', 53, true),
    )
    video.networkState = HTMLMediaElement.NETWORK_IDLE
    video.dispatchEvent(new Event('suspend'))
    expect(video.load).not.toHaveBeenCalled()
    expect(video.currentTime).toBe(53)
    video.currentTime = 0
    video.readyState = 0
    video.dispatchEvent(new Event('emptied'))
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    expect(video.currentTime).toBe(53)
    expect(video.play).not.toHaveBeenCalled()
    expect(manual).toHaveBeenLastCalledWith('following')
  })

  it.each([
    ['房主', true, online],
    ['本地文件', false, undefined],
  ] as const)('%s 不触发在线成员的补加载', (_, host, source) => {
    const { video } = setup(host, source)
    video.readyState = 0
    video.networkState = HTMLMediaElement.NETWORK_IDLE
    video.dispatchEvent(new Event('suspend'))
    expect(video.load).not.toHaveBeenCalled()
  })
})

describe('在线影片换址', () => {
  it.each(['ok', 'timeout', 'refused'])(
    '换址在途掉线时保留重试机会，忽略离线结果 %s',
    async outcome => {
      const { video, socket, streamStatus } = setup(false, online)
      const network = vi.spyOn(navigator, 'onLine', 'get')
      if (outcome === 'timeout')
        socket.emitWithAck.mockRejectedValueOnce(new Error('network'))
      else
        socket.emitWithAck.mockResolvedValueOnce(
          outcome === 'ok' ? replacement : { success: false },
        )
      video.dispatchEvent(new Event('error'))
      network.mockReturnValue(false)
      await Promise.resolve()
      expect(video.src).toBe('')
      expect(streamStatus).toHaveBeenLastCalledWith('offline')
      socket.emitWithAck.mockImplementation(async event =>
        event === 'refresh_stream' ? replacement : undefined,
      )
      await vi.advanceTimersByTimeAsync(6000)
      network.mockReturnValue(true)
      await vi.advanceTimersByTimeAsync(6000)
      expect(video.src).toBe(replacement.stream.url)
      expect(
        socket.emitWithAck.mock.calls.filter(([e]) => e === 'refresh_stream'),
      ).toHaveLength(2)
      video.readyState = 2
      video.dispatchEvent(new Event('loadeddata'))
      expect(streamStatus).toHaveBeenLastCalledWith(null)
      network.mockRestore()
    },
  )
  it.each(['network', 'timeout', 'decode'] as const)(
    '换址后首帧前断网，%s 按错误类型决定自动恢复还是手动重试',
    async reason => {
      const { video, socket, streamStatus, controller } = setup(true, online)
      const network = vi.spyOn(navigator, 'onLine', 'get')
      const next = {
        success: true,
        stream: { version: 3, url: 'https://test.bilivideo.com/c.mp4' },
      }
      socket.emitWithAck.mockResolvedValueOnce(replacement)
      video.dispatchEvent(new Event('error'))
      await Promise.resolve()
      expect(video.src).toBe(replacement.stream.url)
      socket.emitWithAck.mockImplementation(async event =>
        event === 'refresh_stream' ? next : undefined,
      )
      network.mockReturnValue(false)
      if (reason !== 'timeout') {
        Object.defineProperty(video, 'error', {
          value: { code: reason === 'network' ? 2 : 3 },
        })
        video.dispatchEvent(new Event('error'))
      }
      await vi.advanceTimersByTimeAsync(16000)
      expect(streamStatus).toHaveBeenLastCalledWith(
        reason === 'decode' ? 'failed' : 'offline',
      )
      const requests = () =>
        socket.emitWithAck.mock.calls.filter(
          ([event]) => event === 'refresh_stream',
        )
      expect(requests()).toHaveLength(1)
      if (reason !== 'decode') {
        await controller.retryStream()
        expect(streamStatus).toHaveBeenCalledTimes(2)
      }
      network.mockReturnValue(true)
      await vi.advanceTimersByTimeAsync(4000)
      if (reason === 'decode') {
        expect(requests()).toHaveLength(1)
        expect(video.src).toBe(replacement.stream.url)
      } else {
        expect(requests()).toHaveLength(2)
        expect(requests()[1]?.[1]).toEqual({ revision: 1, version: 2 })
        expect(video.src).toBe(next.stream.url)
      }
    },
  )
  function renewals(socket: ReturnType<typeof setup>['socket']) {
    return socket.emitWithAck.mock.calls
      .filter(([event]) => event === 'refresh_stream')
      .map(([, request]) => request)
  }

  it.each([
    { host: true, code: 4 },
    { host: false, code: 2 },
  ])(
    '单片首帧前连续两次来源失败，延迟换址并恢复最新暂停位置 (host=$host, code=$code)',
    async ({ host, code }) => {
      const { socket, video, controller, streamStatus, update } = setup(
        host,
        online,
      )
      const error = { code }
      Object.defineProperty(video, 'error', {
        configurable: true,
        value: error,
      })
      const fail = () => video.dispatchEvent(new Event('error'))
      const last = { version: 3, url: 'https://test.bilivideo.com/c.mp4' }
      socket.emitWithAck
        .mockResolvedValueOnce(replacement)
        .mockResolvedValueOnce({ success: true, stream: last })
      fail()
      await Promise.resolve()
      expect(video.src).toBe(replacement.stream.url)
      fail()
      fail()
      await controller.retryStream()
      await vi.advanceTimersByTimeAsync(1499)
      expect(renewals(socket)).toEqual([{ revision: 1, version: 1 }])
      expect(streamStatus.mock.calls).toEqual([['refreshing']])
      if (!host) update(snapshot(2, 'seek', 16, true))
      await vi.advanceTimersByTimeAsync(1)
      expect(renewals(socket)).toEqual([
        { revision: 1, version: 1 },
        { revision: 1, version: 2 },
      ])
      expect(video.src).toBe(last.url)
      Object.defineProperty(video, 'error', { value: null })
      video.dispatchEvent(new Event('loadedmetadata'))
      expect(streamStatus.mock.calls).toEqual([['refreshing']])
      video.buffered = { length: 1, start: () => 0, end: () => 8 }
      video.readyState = 2
      video.dispatchEvent(new Event('loadeddata'))
      expect(streamStatus.mock.calls).toEqual([['refreshing'], [null]])
      expect(video.currentTime).toBe(host ? 0 : 16)
      expect(video.paused).toBe(true)
      expect(video.play).not.toHaveBeenCalled()
      expect(socket.emit).toHaveBeenCalledWith('online_ready', {
        revision: 1,
        duration: 100,
      })
      await vi.advanceTimersByTimeAsync(16000)
      expect(renewals(socket)).toHaveLength(2)
    },
  )

  it.each(['换片', '离线', '连续失败', '手动重试'] as const)(
    '单片首帧恢复遇到%s时，取消失效请求且不重复自动换址',
    async reason => {
      const { video, socket, streamStatus, controller } = setup(false, online)
      const network = vi.spyOn(navigator, 'onLine', 'get')
      Object.defineProperty(video, 'error', { value: { code: 4 } })
      const fail = () => video.dispatchEvent(new Event('error'))
      socket.emitWithAck.mockImplementation(async (event, request) => {
        if (event !== 'refresh_stream') return
        const { version } = request
        return {
          success: true,
          stream: {
            version: version + 1,
            url: 'https://test.bilivideo.com/' + version + '.mp4',
          },
        }
      })
      fail()
      await Promise.resolve()
      fail()
      if (reason === '换片') controller.dispose()
      if (reason === '离线') network.mockReturnValue(false)
      await vi.advanceTimersByTimeAsync(1600)
      if (reason === '换片' || reason === '离线') {
        expect(renewals(socket)).toHaveLength(1)
        if (reason === '换片') return
        expect(streamStatus).toHaveBeenLastCalledWith('offline')
        network.mockReturnValue(true)
        await vi.advanceTimersByTimeAsync(2100)
      }
      expect(video.src).toBe('https://test.bilivideo.com/2.mp4')
      expect(renewals(socket)).toHaveLength(2)
      fail()
      expect(streamStatus).toHaveBeenLastCalledWith('failed')
      if (reason === '手动重试') {
        await controller.retryStream()
        expect(video.src).toBe('https://test.bilivideo.com/3.mp4')
        fail()
      }
      await vi.advanceTimersByTimeAsync(30000)
      expect(streamStatus).toHaveBeenLastCalledWith('failed')
      expect(renewals(socket)).toHaveLength(reason === '手动重试' ? 3 : 2)
    },
  )

  it('连播首帧网络错误只追加一次延迟换址，第三次失败保留手动重试', async () => {
    const { video, socket, streamStatus } = setup(true, {
      ...online,
      series: { index: 1, total: 3, startRevision: 1, nextTitle: '下一集' },
    })
    const fail = () => video.dispatchEvent(new Event('error'))
    Object.defineProperty(video, 'error', { value: { code: 2 } })
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    fail()
    await Promise.resolve()
    socket.emitWithAck.mockClear().mockResolvedValueOnce({
      success: true,
      stream: { version: 3, url: 'https://test.bilivideo.com/c.mp4' },
    })
    fail()
    fail()
    await vi.advanceTimersByTimeAsync(1499)
    expect(socket.emitWithAck).not.toHaveBeenCalledWith(
      'refresh_stream',
      expect.anything(),
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(socket.emitWithAck).toHaveBeenCalledWith('refresh_stream', {
      revision: 1,
      version: 2,
    })
    fail()
    await vi.advanceTimersByTimeAsync(4000)
    expect(
      socket.emitWithAck.mock.calls.filter(
        ([name]) => name === 'refresh_stream',
      ),
    ).toHaveLength(1)
    expect(streamStatus).toHaveBeenLastCalledWith('failed')
  })
  it('新地址持续出帧且在播放时也要等时钟实际前进才重置自动重试', async () => {
    const { video, socket, streamStatus } = setup(true, online)
    await video.play()
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    video.readyState = 3
    video.dispatchEvent(new Event('loadeddata'))
    expect(video.paused).toBe(false)
    await vi.advanceTimersByTimeAsync(5100)
    video.dispatchEvent(new Event('error'))
    expect(streamStatus).toHaveBeenLastCalledWith('failed')
    expect(
      socket.emitWithAck.mock.calls.filter(
        ([event]) => event === 'refresh_stream',
      ),
    ).toHaveLength(1)
  })
  it('重启后没有旧播放地址时请求新地址，保留暂停状态', () => {
    const { socket, video } = setup(
      true,
      { ...online, stream: { version: 3, url: '' } },
      snapshot(2, 'restore', 35, true),
    )
    expect(socket.emitWithAck).toHaveBeenCalledWith('refresh_stream', {
      revision: 1,
      version: 3,
    })
    expect(video.play).not.toHaveBeenCalled()
  })
  const replacement = {
    success: true,
    stream: { version: 2, url: 'https://test.bilivideo.com/b.mp4' },
  }
  it('首帧后在预缓冲期间换址，六秒预算不重置，超时仍需有效画面', async () => {
    const { video, socket } = setup(false, online)
    const ready = () =>
      socket.emit.mock.calls.filter(
        ([event, data]) => event === 'online_ready' && data.duration === 100,
      )
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    vi.advanceTimersByTime(4000)
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.readyState = 0
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    expect(video.src).toBe(replacement.stream.url)
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    vi.advanceTimersByTime(1999)
    expect(ready()).toHaveLength(0)
    video.readyState = 1
    vi.advanceTimersByTime(1)
    expect(ready()).toHaveLength(0)
    video.readyState = 2
    video.dispatchEvent(new Event('timeupdate'))
    expect(ready()).toHaveLength(1)
    vi.advanceTimersByTime(6000)
    expect(ready()).toHaveLength(1)
  })

  it('哔哩哔哩网络：房主暂停预载时首个 CDN 无响应，只换址一次，第二个地址无首帧则等待手动重试', async () => {
    const { video, socket, streamStatus } = setup(true, online)
    video.readyState = 0
    socket.emitWithAck.mockImplementation(async event =>
      event === 'refresh_stream' ? replacement : undefined,
    )
    const refreshes = () =>
      socket.emitWithAck.mock.calls.filter(
        ([name]) => name === 'refresh_stream',
      )
    // 第 2 秒首次采样。无进展满 15 秒后的首次心跳在第 18 秒。
    await vi.advanceTimersByTimeAsync(17999)
    expect(refreshes()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(video.src).toBe(replacement.stream.url)
    expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
    await vi.advanceTimersByTimeAsync(14999)
    expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
    await vi.advanceTimersByTimeAsync(1)
    expect(streamStatus).toHaveBeenLastCalledWith('failed')
    await vi.advanceTimersByTimeAsync(18000)
    expect(refreshes()).toEqual([
      ['refresh_stream', { revision: 1, version: 1 }],
    ])
    expect(video.play).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    '哔哩哔哩网络：跳转后持续缺帧，只对本端换址，房主 %s',
    async host => {
      const { video, socket, update, streamStatus } = setup(host, online)
      useAppStore.setState({ instanceId: 'session' })
      video.readyState = 4
      video.dispatchEvent(new Event('loadeddata'))
      if (host) await video.play()
      else update(snapshot(1, 'play', 0, false))
      video.readyState = 1
      video.currentTime = 30
      video.playbackRate = 1.5
      video.seeking = true
      video.dispatchEvent(new Event('seeking'))
      for (let i = 0; i < 100; i++) video.dispatchEvent(new Event('stalled'))
      socket.emitWithAck.mockImplementation(async event =>
        event === 'refresh_stream' ? replacement : undefined,
      )
      const refreshes = () =>
        socket.emitWithAck.mock.calls.filter(
          ([name]) => name === 'refresh_stream',
        )
      await vi.advanceTimersByTimeAsync(14999)
      expect(refreshes()).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(3100)
      expect(refreshes()).toEqual([
        ['refresh_stream', { revision: 1, version: 1 }],
      ])
      expect(video.src).toBe(replacement.stream.url)
      expect(
        socket.emit.mock.calls.filter(
          ([e, d]) =>
            e === 'diagnostic' &&
            d.kind === 'stream' &&
            d.state === 'refreshing',
        ),
      ).toEqual([
        ['diagnostic', expect.objectContaining({ error: 'noProgress' })],
      ])
      if (!host) {
        expect(socket.emit).not.toHaveBeenCalledWith(
          'playback_command',
          expect.anything(),
        )
        update(snapshot(2, 'seek', 52, false))
      }
      video.currentTime = 0
      video.paused = true
      video.seeking = false
      video.readyState = 4
      video.dispatchEvent(new Event('loadeddata'))
      video.dispatchEvent(new Event('seeked'))
      await Promise.resolve()
      expect(streamStatus).toHaveBeenLastCalledWith(null)
      expect(video.paused).toBe(false)
      expect(video.currentTime).toBeCloseTo(host ? 30 : 52, 1)
      if (host) expect(video.playbackRate).toBe(1.5)
      expect(refreshes()).toHaveLength(1)
    },
  )

  it('哔哩哔哩网络：慢速下载、短暂等待、正常播放、暂停和片尾不换址、不新增网络诊断', async () => {
    const { video, socket } = setup(true, online)
    useAppStore.setState({ instanceId: 'session' })
    video.readyState = 3
    video.dispatchEvent(new Event('loadeddata'))
    await video.play()
    for (let i = 1; i <= 20; i++) {
      video.currentTime = i
      vi.advanceTimersByTime(2000)
    }
    video.readyState = 1
    video.dispatchEvent(new Event('waiting'))
    for (let i = 1; i <= 5; i++) {
      video.buffered = { length: 1, start: () => 0, end: () => 20 + i / 10 }
      vi.advanceTimersByTime(6000)
    }
    video.pause()
    vi.advanceTimersByTime(60000)
    await video.play()
    vi.advanceTimersByTime(5000)
    video.ended = true
    vi.advanceTimersByTime(60000)
    expect(socket.emitWithAck).not.toHaveBeenCalledWith(
      'refresh_stream',
      expect.anything(),
    )
    expect(socket.emit).not.toHaveBeenCalledWith(
      'diagnostic',
      expect.objectContaining({ kind: 'stream' }),
    )
  })

  it('边回收已播放的缓存边下载时不换址，播放点前方也停止增长后才换址', async () => {
    const { video, socket } = setup(true, online)
    socket.emitWithAck.mockImplementation(async event =>
      event === 'refresh_stream' ? replacement : undefined,
    )
    video.readyState = 4
    video.dispatchEvent(new Event('loadeddata'))
    await video.play()
    video.currentTime = 30
    video.readyState = 2
    video.dispatchEvent(new Event('waiting'))
    for (let i = 0; i <= 10; i++) {
      video.buffered = { length: 1, start: () => i, end: () => 30 + i / 100 }
      await vi.advanceTimersByTimeAsync(2000)
    }
    const refreshes = () =>
      socket.emitWithAck.mock.calls.filter(
        ([name]) => name === 'refresh_stream',
      )
    await vi.advanceTimersByTimeAsync(15999)
    expect(refreshes()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(refreshes()).toEqual([
      ['refresh_stream', { revision: 1, version: 1 }],
    ])
    expect(video.src).toBe(replacement.stream.url)
  })

  it('哔哩哔哩网络：离线期间不解析，联网且重新入房后仅恢复一次', async () => {
    const { video, socket, streamStatus } = setup(false, online)
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      socket.emitWithAck.mockImplementation(async event =>
        event === 'refresh_stream' ? replacement : undefined,
      )
      socket.connected = false
      useAppStore.setState({ connected: false })
      video.dispatchEvent(new Event('error'))
      expect(streamStatus).toHaveBeenLastCalledWith('offline')
      vi.advanceTimersByTime(30000)
      network.mockReturnValue(true)
      vi.advanceTimersByTime(4000)
      expect(socket.emitWithAck).not.toHaveBeenCalledWith(
        'refresh_stream',
        expect.anything(),
      )
      socket.connected = true
      useAppStore.setState({ connected: true })
      await vi.advanceTimersByTimeAsync(6000)
      expect(video.src).toBe(replacement.stream.url)
      expect(
        socket.emitWithAck.mock.calls.filter(([e]) => e === 'refresh_stream'),
      ).toHaveLength(1)
    } finally {
      network.mockRestore()
    }
  })

  it('哔哩哔哩网络：重复错误只上报一次，换址仅出首帧但跳转一直不动时停止自动解析', async () => {
    const { video, socket, streamStatus } = setup(true, online)
    useAppStore.setState({ instanceId: 'session' })
    socket.emitWithAck.mockImplementation(async event =>
      event === 'refresh_stream' ? replacement : undefined,
    )
    await video.play()
    for (let i = 0; i < 100; i++) video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    expect(
      socket.emit.mock.calls.filter(
        ([e, d]) => e === 'online_ready' && d.duration === null,
      ),
    ).toHaveLength(1)
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    video.seeking = true
    video.readyState = 1
    video.dispatchEvent(new Event('seeking'))
    await vi.advanceTimersByTimeAsync(60000)
    expect(streamStatus).toHaveBeenLastCalledWith('failed')
    expect(
      socket.emitWithAck.mock.calls.filter(([e]) => e === 'refresh_stream'),
    ).toHaveLength(1)
    expect(
      socket.emit.mock.calls.filter(
        ([e, d]) => e === 'diagnostic' && d.state === 'retry',
      ),
    ).toHaveLength(1)
  })

  it.each([4999, 5000])(
    '新地址出帧后 %d 毫秒再次失败，只有稳定满 5 秒才可再次自动换址',
    async ms => {
      const { video, socket, streamStatus } = setup(false, online)
      // 旧地址播放 4 秒后失效，剩余 1 秒的计时不能让新地址提前恢复重试。
      video.readyState = 2
      video.dispatchEvent(new Event('loadeddata'))
      vi.advanceTimersByTime(4000)
      video.readyState = 1
      socket.emitWithAck.mockResolvedValueOnce(replacement)
      video.dispatchEvent(new Event('error'))
      await Promise.resolve()
      video.dispatchEvent(new Event('loadedmetadata'))
      vi.advanceTimersByTime(1000)
      video.readyState = 2
      video.dispatchEvent(new Event('loadeddata'))
      vi.advanceTimersByTime(ms)
      socket.emitWithAck.mockClear().mockResolvedValueOnce({
        success: true,
        stream: { version: 3, url: 'https://test.bilivideo.com/c.mp4' },
      })
      video.dispatchEvent(new Event('error'))
      if (ms === 4999) {
        expect(socket.emitWithAck).not.toHaveBeenCalled()
        expect(streamStatus).toHaveBeenLastCalledWith('failed')
      } else {
        expect(socket.emitWithAck).toHaveBeenCalledExactlyOnceWith(
          'refresh_stream',
          {
            revision: 1,
            version: 2,
          },
        )
        expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
      }
    },
  )
  it('取址期间重复报错和点击重试只请求一次，新地址加载失败后取消等待', async () => {
    const { video, socket, controller, streamStatus } = setup(false, online)
    socket.emitWithAck.mockClear().mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    video.dispatchEvent(new Event('error'))
    await controller.retryStream()
    expect(socket.emitWithAck).toHaveBeenCalledExactlyOnceWith(
      'refresh_stream',
      {
        revision: 1,
        version: 1,
      },
    )
    expect(video.src).toBe(replacement.stream.url)
    video.dispatchEvent(new Event('error'))
    expect(streamStatus).toHaveBeenLastCalledWith('failed')
    vi.advanceTimersByTime(15000)
    expect(streamStatus.mock.calls).toEqual([['refreshing'], ['failed']])
  })
  it.each(['成功', '失败'])(
    '卸载后取址才%s，不写入地址或通知旧界面',
    async result => {
      const { video, socket, controller, streamStatus } = setup(false, online)
      if (result === '成功')
        socket.emitWithAck.mockResolvedValueOnce(replacement)
      else socket.emitWithAck.mockRejectedValueOnce(new Error('timeout'))
      video.dispatchEvent(new Event('error'))
      controller.dispose()
      await Promise.resolve()
      expect(video.src).toBe('')
      expect(streamStatus).toHaveBeenCalledExactlyOnceWith('refreshing')
      expect(vi.getTimerCount()).toBe(0)
    },
  )
  it.each(['seeked', 'playing', 'timeupdate'])(
    '首帧时长为零不误报，%s 时有有效画面补报一次',
    event => {
      const { video, socket } = setup(false, online)
      video.duration = 0
      video.readyState = 2
      video.dispatchEvent(new Event('loadeddata'))
      expect(socket.emit).not.toHaveBeenCalledWith(
        'online_ready',
        expect.anything(),
      )
      video.duration = 275
      video.buffered = { length: 1, start: () => 0, end: () => 8 }
      video.dispatchEvent(new Event(event))
      video.dispatchEvent(new Event('timeupdate'))
      video.dispatchEvent(new Event('canplay'))
      expect(
        socket.emit.mock.calls.filter(([name]) => name === 'online_ready'),
      ).toEqual([['online_ready', { revision: 1, duration: 275 }]])
    },
  )
  it('手机延迟加载元数据时先响应开播，能定位后采用房主最后一次跳转', () => {
    const { video, update, socket, manual } = setup(false, online)
    video.readyState = 0
    video.duration = NaN
    update(snapshot(1, 'play', 6, false))
    expect(video.play).toHaveBeenCalledOnce()
    update(snapshot(2, 'seek', 34, false))
    update(snapshot(3, 'seek', 40, false))
    expect(video.currentTime).toBe(0)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'online_ready',
      expect.anything(),
    )
    video.duration = 275
    video.readyState = 4
    video.dispatchEvent(new Event('playing'))
    expect(video.currentTime).toBe(40)
    expect(manual).toHaveBeenLastCalledWith('following')
    expect(socket.emit).toHaveBeenCalledWith('online_ready', {
      revision: 1,
      duration: 275,
    })
  })
  it('换址期间房主跳转，出帧后只更新暂停画面', async () => {
    const { video, update, socket, manual } = setup(false, online)
    update(snapshot(1, 'play', 80, false))
    video.pause()
    expect(manual).toHaveBeenLastCalledWith('paused')
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    update(snapshot(2, 'seek', 34, false))
    update({
      ...snapshot(3, 'heartbeat', 36, false),
      lastSeek: { sequence: 2, timestamp: 34 },
    })
    video.readyState = 4
    video.dispatchEvent(new Event('seeked'))
    expect(video).toMatchObject({ currentTime: 34, paused: true })
    expect(manual).toHaveBeenLastCalledWith('paused')
  })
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
    ['改平台', 1, { ...online, provider: { id: 'youtube', name: 'YouTube' } }],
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
    video.buffered = { length: 1, start: () => 0, end: () => 8 }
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
    expect(socket.emit.mock.calls.map(([event]) => event)).not.toContain(
      'publish_file',
    )
  })
  it('房主丢失元数据后用快照换址，自动播放被拒时先报告暂停，点击后再开播', async () => {
    const { video, socket, update, controller, manual } = setup(true, online)
    video.readyState = 0
    update({ ...snapshot(1, 'play', 24, false), rate: 1.5 })
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    const position = { revision: 1, timestamp: 24, rate: 1.5 }
    expect(socket.emit).toHaveBeenCalledWith('playback_command', {
      ...position,
      kind: 'waiting',
      state: 'waiting',
    })
    video.play.mockRejectedValueOnce(
      new DOMException('blocked', 'NotAllowedError'),
    )
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    video.dispatchEvent(new Event('seeked'))
    await Promise.resolve()
    expect(manual).toHaveBeenLastCalledWith('blocked')
    expect(socket.emit).toHaveBeenLastCalledWith('playback_command', {
      ...position,
      kind: 'restore',
      state: 'paused',
    })
    controller.resync()
    await Promise.resolve()
    expect(manual).toHaveBeenLastCalledWith('following')
    expect(socket.emit).toHaveBeenLastCalledWith('playback_command', {
      ...position,
      kind: 'play',
      state: 'playing',
    })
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
  it('换址保留临时暂停，原生播放键恢复时自动对齐房主进度和倍速', async () => {
    const { video, socket, update, manual } = setup(false, online)
    update(snapshot(1, 'play', 24, false))
    video.pause()
    socket.emitWithAck.mockResolvedValueOnce(replacement)
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    video.currentTime = 0
    video.playbackRate = 1
    update({ ...snapshot(2, 'rate', 40, false), rate: 1.5 })
    video.dispatchEvent(new Event('loadedmetadata'))
    video.readyState = 2
    video.dispatchEvent(new Event('loadeddata'))
    expect(video).toMatchObject({
      currentTime: 24,
      playbackRate: 1.5,
      paused: true,
    })
    expect(manual).toHaveBeenLastCalledWith('paused')
    await video.play()
    expect(video).toMatchObject({
      currentTime: 40,
      playbackRate: 1.5,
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
  expect(vi.getTimerCount()).toBe(0)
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

it('A2 首次定位的 seeking 迟到时按实际播放时间判断，之后系统拖动回到房间进度', () => {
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
  expect(manual).toHaveBeenLastCalledWith('following')
  expect(video.currentTime).toBe(20)
  update(snapshot(3, 'seek', 25, false))
  expect(video.currentTime).toBe(25)
  expect(manual).toHaveBeenLastCalledWith('following')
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

it.each(
  [true, false].flatMap(series =>
    ['换片', '解码失败', '已出帧'].map(reason => ({ series, reason })),
  ),
)(
  '首帧恢复在$reason后不再追加自动换址 (series=$series)',
  async ({ reason, series }) => {
    const { video, socket, controller, streamStatus } = setup(
      true,
      series
        ? {
            ...online,
            series: { index: 1, total: 3, startRevision: 1, nextTitle: '下集' },
          }
        : online,
    )
    if (reason === '已出帧') {
      video.readyState = 2
      video.dispatchEvent(new Event('loadeddata'))
    }
    socket.emitWithAck.mockResolvedValueOnce({
      success: true,
      stream: { version: 2, url: 'https://test.bilivideo.com/b.mp4' },
    })
    const error = { code: 4 }
    Object.defineProperty(video, 'error', { value: error })
    video.dispatchEvent(new Event('error'))
    await Promise.resolve()
    expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
    if (reason === '解码失败') error.code = 3
    video.dispatchEvent(new Event('error'))
    if (reason === '换片') {
      expect(streamStatus).toHaveBeenLastCalledWith('refreshing')
      controller.dispose()
    } else expect(streamStatus).toHaveBeenLastCalledWith('failed')
    vi.advanceTimersByTime(5000)
    expect(
      socket.emitWithAck.mock.calls.filter(
        ([action]) => action === 'refresh_stream',
      ),
    ).toHaveLength(1)
  },
)

describe('标签页重建原生播放器', () => {
  beforeEach(() => {
    sessionStorage.clear()
    useAppStore.setState({
      instanceId: 'session',
      alias: 'B',
      resumeToken: 'secret',
    })
  })
  afterEach(() => sessionStorage.clear())

  it('原页短断和可见性变化保留暂停，重载后只用已确认的房间画面', () => {
    const first = setup(false, online, snapshot(1, 'play', 7, false))
    first.video.muted = true
    first.video.pause()
    useAppStore.setState({ connected: false })
    document.dispatchEvent(new Event('visibilitychange'))
    first.socket.id = 'new'
    useAppStore.setState({
      connected: true,
      currentUser: { ...self, id: 'new' },
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(first.video).toMatchObject({
      paused: true,
      muted: true,
      currentTime: 7,
    })
    first.controller.dispose()
    expect(sessionStorage.length).toBe(1)
    expect(JSON.parse(sessionStorage.getItem('lp_tab_playback')!)).toEqual({
      scope: 'session:B:member:1',
      muted: true,
      paused: true,
    })
    const second = setup(false, online, {
      ...snapshot(4, 'heartbeat', 20, false),
      lastSeek: { sequence: 2, timestamp: 15 },
    })
    expect(second.video.play).not.toHaveBeenCalled()
    expect(second.video).toMatchObject({ muted: true, currentTime: 20 })
    second.update(snapshot(5, 'seek', 27, false))
    expect(second.video).toMatchObject({ paused: true, currentTime: 27 })
    second.controller.resync()
    expect(second.video).toMatchObject({ paused: false, muted: true })
    second.video.muted = false
    second.video.dispatchEvent(new Event('volumechange'))
    expect(sessionStorage.length).toBe(0)
  })

  it.each([false, true])('音量为零按静音恢复，房主身份 %s', host => {
    const first = setup(host)
    first.video.volume = 0
    first.video.dispatchEvent(new Event('volumechange'))
    first.controller.dispose()
    const second = setup(host, undefined, snapshot(1, 'play', 0, false))
    expect(second.video).toMatchObject({ paused: false, muted: true })
  })

  it.each(['场次', '成员', '角色', '版本', '离房'])(
    '%s变化后不继承旧标记',
    change => {
      const first = setup(false, undefined, snapshot(1, 'play', 0, false))
      first.video.muted = true
      first.video.pause()
      first.controller.dispose()
      expect(sessionStorage.length).toBe(1)
      if (change === '场次') useAppStore.setState({ instanceId: 'other' })
      if (change === '成员') useAppStore.setState({ alias: 'C' })
      if (change === '离房') useAppStore.getState().leaveRoom()
      const second = setup(
        change === '角色',
        undefined,
        snapshot(2, 'play', 0, false, change === '版本' ? 2 : 1),
      )
      expect(second.video).toMatchObject({ muted: false, paused: false })
      expect(sessionStorage.length).toBe(0)
    },
  )

  it('存储不可用时原页暂停和恢复跟随仍可操作', () => {
    vi.stubGlobal('sessionStorage', undefined)
    try {
      const { video, controller } = setup(
        false,
        undefined,
        snapshot(1, 'play', 0, false),
      )
      video.pause()
      expect(controller.temporarilyPaused).toBe(true)
      controller.resync()
      expect(video.paused).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('哔哩哔哩连续观看', () => {
  function playing() {
    const fixture = setup(false, online)
    const { video, update } = fixture
    video.readyState = 4
    video.buffered = { length: 1, start: () => 0, end: () => 90 }
    video.dispatchEvent(new Event('loadeddata'))
    update(snapshot(1, 'play', 1, false))
    return fixture
  }

  it.each(['离房', '加载失败'])(
    '房主%s在等待快照后才送达，也立即停止缓冲宽限',
    reason => {
      const { video, update, manual } = playing()
      const host = { ...self, id: 'host', playbackStatus: 'ready' as const }
      useAppStore.setState({ users: [host, self] })
      video.currentTime = 8
      if (reason === '离房') useAppStore.setState({ users: [self] })
      update({ ...snapshot(2, 'waiting', 6, false), state: 'waiting' })
      expect(video.paused).toBe(false)
      if (reason === '离房') useAppStore.setState({ hostId: '' })
      else
        useAppStore.setState({
          users: [{ ...host, playbackStatus: 'failed' }, self],
        })
      expect(video).toMatchObject({ paused: true, currentTime: 8 })
      expect(manual).toHaveBeenLastCalledWith('waiting')
      expect(video.pause).toHaveBeenCalledOnce()
      useAppStore.setState({ hostId: 'host', users: [host, self] })
      expect(video.paused).toBe(true)
      update(snapshot(3, 'restore', 6, true))
      expect(video).toMatchObject({ paused: true, currentTime: 6 })
      update(snapshot(4, 'play', 6, false))
      expect(video.paused).toBe(false)
    },
  )

  it('正常网络首播和再播保留小偏差校正，早到心跳不把调速提前撤销', () => {
    const { video, update } = setup(false, online)
    video.readyState = 4
    video.buffered = { length: 1, start: () => 0, end: () => 90 }
    video.dispatchEvent(new Event('loadeddata'))
    video.currentTime = 2
    update({ ...snapshot(1, 'play', 2.15, false), rate: 2 })
    expect(video.currentTime).toBe(2)
    expect(video.playbackRate).toBeCloseTo(2.075)
    vi.advanceTimersByTime(1000)
    video.currentTime = 4.05
    update({ ...snapshot(2, 'heartbeat', 4.15, false), rate: 2 })
    expect(video.playbackRate).toBeCloseTo(2.05)
    vi.advanceTimersByTime(2000)
    video.currentTime = 8.12
    update({ ...snapshot(3, 'heartbeat', 8.15, false), rate: 2 })
    expect(video.playbackRate).toBe(2)
    update(snapshot(4, 'pause', 8.2, true))
    update(snapshot(5, 'play', 8.24, false))
    expect(video.currentTime).toBe(8.12)
    expect(video.playbackRate).toBeCloseTo(1.04)
  })

  it('仅有首帧时直接开播不加速消耗余量', () => {
    const { video, update } = setup(false, online)
    video.readyState = 2
    video.buffered.end = () => 0.4
    video.buffered.length = 1
    video.dispatchEvent(new Event('loadeddata'))
    update(snapshot(1, 'play', 0.15, false))
    expect(video).toMatchObject({
      currentTime: 0,
      playbackRate: 1,
      paused: false,
    })
  })

  it.each([1, 1.5, 2])(
    '正常网络 %s 倍速，两分钟小抖动不跳转、不误报、不反复请求快照',
    rate => {
      const { video, update, socket } = playing()
      video.duration = 500
      video.buffered.end = () => 500
      useAppStore.setState({ requestId: 'active' })
      socket.emit.mockClear()
      update({ ...snapshot(2, 'rate', 1, false), rate })
      for (let n = 1; n <= 60; n++) {
        vi.advanceTimersByTime(2000)
        const time = 1 + n * 2 * rate
        video.currentTime = time
        update({
          ...snapshot(n + 2, 'heartbeat', time + (n % 2 ? -0.07 : 0.07), false),
          rate,
        })
        expect(video).toMatchObject({
          currentTime: time,
          playbackRate: rate,
          paused: false,
        })
      }
      expect(socket.emitWithAck).not.toHaveBeenCalledWith(
        'request_media',
        'active',
      )
      expect(
        socket.emit.mock.calls.filter(([k]) => k === 'update_follow_state'),
      ).toEqual([])
    },
  )

  it.each([0.8, 1.8, 10])('本机缺数据落后 %s 秒，不追帧也不加速', gap => {
    const { video, update } = playing()
    video.currentTime = 5
    video.buffered.end = () => 5.341
    video.readyState = 2
    video.dispatchEvent(new Event('waiting'))
    vi.advanceTimersByTime((4 + gap) * 1000)
    update(snapshot(2, 'heartbeat', 5 + gap, false))
    expect(video).toMatchObject({ currentTime: 5, playbackRate: 1 })
  })

  it.each(['play', 'rate'] as const)(
    '%s 切到双倍速时按新速度计算余量，连续数据够五秒才追赶',
    kind => {
      const { video, update } = playing()
      if (kind === 'play') update(snapshot(2, 'pause', 1, true))
      video.buffered.end = () => 7
      update({ ...snapshot(3, kind, 1.24, false), rate: 2 })
      expect(video).toMatchObject({
        currentTime: 1,
        playbackRate: 2,
        paused: false,
      })
      vi.advanceTimersByTime(2000)
      video.currentTime = 5
      video.buffered.end = () => 15
      update({ ...snapshot(4, 'heartbeat', 5.24, false), rate: 2 })
      expect(video).toMatchObject({ currentTime: 5, playbackRate: 2.08 })
    },
  )

  it('首次跟随直接定位后没有实际加速，只有三秒余量不能继续追赶', () => {
    const { video, update } = playing()
    expect(video).toMatchObject({ currentTime: 1, playbackRate: 1 })
    vi.advanceTimersByTime(2000)
    video.currentTime = 2.75
    video.buffered.end = () => 5.75
    update(snapshot(2, 'heartbeat', 3, false))
    expect(video).toMatchObject({ currentTime: 2.75, playbackRate: 1 })
  })

  it('两个心跳间余量见底，回升到三秒不能重新加速', () => {
    const { video, update } = playing()
    vi.advanceTimersByTime(2000)
    update(snapshot(2, 'heartbeat', 3, false))
    expect(video.playbackRate).toBe(1.04)
    video.buffered.end = () => video.currentTime + 1
    video.dispatchEvent(new Event('timeupdate'))
    expect(video.playbackRate).toBe(1)
    video.buffered.end = () => video.currentTime + 3
    vi.advanceTimersByTime(2000)
    update(snapshot(3, 'heartbeat', 5, false))
    expect(video.playbackRate).toBe(1)
  })

  it.each([1, 2])(
    '%s 倍速连续三十秒心跳迟到，限频核对后恢复纠偏',
    async rate => {
      const { video, update, socket } = playing()
      useAppStore.setState({ requestId: 'current-room' })
      socket.emitWithAck.mockImplementation(async name =>
        name === 'measure_latency' ? Date.now() : undefined,
      )
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(0)
      update({ ...snapshot(2, 'rate', 1, false), rate })
      socket.emit.mockClear()
      for (let n = 1; n <= 15; n++) {
        await vi.advanceTimersByTimeAsync(2000)
        const time = 1 + n * 2 * rate
        video.currentTime = time
        update({
          ...snapshot(n + 2, 'heartbeat', time - 1.8 * rate, false),
          sampledAt: Date.now() - 1800,
          rate,
        })
        expect(video).toMatchObject({
          paused: false,
          currentTime: time,
          playbackRate: rate,
        })
      }
      const checks = socket.emitWithAck.mock.calls.filter(
        ([name]) => name === 'request_media',
      )
      expect(checks).toHaveLength(5)
      expect(socket.emit).toHaveBeenCalledWith(
        'update_follow_state',
        expect.objectContaining({
          detail: { kind: 'checking' },
        }),
      )
      await vi.advanceTimersByTimeAsync(2000)
      video.currentTime = 1 + 32 * rate
      update({
        ...snapshot(18, 'heartbeat', video.currentTime + 0.4, false),
        rate,
      })
      expect(video.playbackRate).toBeCloseTo(rate * 1.04)
      expect(socket.emit).toHaveBeenLastCalledWith('update_follow_state', {
        revision: 1,
        status: 'following',
      })
    },
  )

  it.each([
    { rate: 1, first: '媒体' },
    { rate: 2, first: '媒体' },
    { rate: 1, first: '心跳' },
    { rate: 2, first: '心跳' },
  ])(
    '$rate 倍速缺数据且心跳迟到 1.8 秒，先恢复 $first',
    async ({ rate, first }) => {
      const { video, socket, update } = playing()
      useAppStore.setState({ requestId: 'joined' })
      // 首次校时正常。第 6 秒发起的复核要到 7.9 秒才有应答。
      let probes = 0
      socket.emitWithAck.mockImplementation(async name => {
        if (name !== 'measure_latency') return
        if (++probes === 2)
          return new Promise(resolve =>
            setTimeout(() => resolve(Date.now() - 950), 1900),
          )
        return Date.now()
      })
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(0)
      update({ ...snapshot(2, 'rate', 1, false), rate })
      const started = performance.now()
      let seq = 2
      function beat(age: number) {
        const progress = (performance.now() - started - age) / 1000
        const position = video.currentTime
        update({
          ...snapshot(++seq, 'heartbeat', 1 + progress * rate, false),
          sampledAt: Date.now() - age,
          rate,
        })
        expect(video.currentTime).toBe(position)
      }
      const resume = () => {
        video.readyState = 4
        video.buffered.end = () => 90
        video.dispatchEvent(new Event('playing'))
      }
      video.readyState = 2
      video.buffered.end = () => 1
      video.dispatchEvent(new Event('waiting'))
      await vi.advanceTimersByTimeAsync(3800)
      beat(1800)
      await vi.advanceTimersByTimeAsync(2000)
      beat(1800)
      expect(socket.emit).toHaveBeenLastCalledWith(
        'update_follow_state',
        expect.objectContaining({
          status: 'waiting',
          detail: { kind: 'buffering' },
        }),
      )
      expect(video.playbackRate).toBe(rate)
      if (first === '媒体') {
        resume()
        await vi.advanceTimersByTimeAsync(2000)
        video.currentTime += 2 * rate
        beat(1800)
        expect(video.playbackRate).toBe(rate)
        expect(socket.emit).toHaveBeenLastCalledWith(
          'update_follow_state',
          expect.objectContaining({ detail: { kind: 'checking' } }),
        )
        await vi.advanceTimersByTimeAsync(200)
        video.currentTime += 0.2 * rate
      } else {
        await vi.advanceTimersByTimeAsync(2200)
        beat(0)
        expect(video.playbackRate).toBe(rate)
        expect(video.currentTime).toBe(1)
        await vi.advanceTimersByTimeAsync(200)
        resume()
        await vi.advanceTimersByTimeAsync(1800)
        video.currentTime += 1.8 * rate
        beat(0)
        expect(video.playbackRate).toBe(rate)
        await vi.advanceTimersByTimeAsync(2000)
        video.currentTime += 2 * rate
      }
      beat(0)
      expect(video.playbackRate).toBeCloseTo(rate * 1.04)
      expect(video.pause).not.toHaveBeenCalled()
      expect(socket.emitWithAck).toHaveBeenCalledWith('request_media', 'joined')
      expect(socket.emitWithAck).not.toHaveBeenCalledWith(
        'refresh_stream',
        expect.anything(),
      )
      expect(socket.emit).not.toHaveBeenCalledWith(
        'playback_command',
        expect.anything(),
      )
    },
  )

  it('六秒未收到新进度就退出调速，限频核对，期间仍响应房主跳转', () => {
    const { video, update, socket } = playing()
    useAppStore.setState({ requestId: 'current-room' })
    vi.advanceTimersByTime(2000)
    update(snapshot(2, 'heartbeat', 3, false))
    expect(video.playbackRate).toBe(1.04)
    const checks = () =>
      socket.emitWithAck.mock.calls.filter(([key]) => key === 'request_media')
    vi.advanceTimersByTime(5999)
    expect(checks()).toEqual([])
    vi.advanceTimersByTime(1)
    expect(checks()).toEqual([['request_media', 'current-room']])
    expect(video.playbackRate).toBe(1)
    expect(socket.emit).toHaveBeenCalledWith(
      'update_follow_state',
      expect.objectContaining({ detail: { kind: 'checking' } }),
    )
    vi.advanceTimersByTime(4000)
    expect(checks()).toHaveLength(1)
    update(snapshot(3, 'seek', 39, false))
    expect(video.currentTime).toBe(39)
    vi.advanceTimersByTime(2000)
    expect(checks()).toHaveLength(1)
  })

  it('房主多次短停按累计领先量计，触顶只停一次，稳定后不回跳', () => {
    const { video, update, manual } = playing()
    const wait = (sequence: number, t: number) =>
      update({ ...snapshot(sequence, 'waiting', t, false), state: 'waiting' })
    wait(2, 1)
    video.currentTime = 9
    vi.advanceTimersByTime(8000)
    update(snapshot(3, 'heartbeat', 1, false))
    expect(video).toMatchObject({ paused: false, currentTime: 9 })
    video.currentTime = 10
    wait(4, 2)
    video.currentTime = 13.9
    video.dispatchEvent(new Event('timeupdate'))
    expect(video.pause).not.toHaveBeenCalled()
    video.currentTime = 14
    video.dispatchEvent(new Event('timeupdate'))
    wait(5, 2)
    expect(video.pause).toHaveBeenCalledOnce()
    expect(manual).toHaveBeenLastCalledWith('waiting')
    update(snapshot(6, 'heartbeat', 2, false))
    expect(video.paused).toBe(true)
    vi.advanceTimersByTime(12000)
    update(snapshot(7, 'heartbeat', 14, false))
    expect(video).toMatchObject({ paused: false, currentTime: 14 })
  })

  it('成员先到片尾时普通心跳不重播，不代房主报结束，房主明确回拖后恢复', () => {
    const { video, update, socket } = playing()
    video.currentTime = video.duration
    video.ended = true
    video.pause()
    video.dispatchEvent(new Event('ended'))
    video.play.mockClear()
    vi.advanceTimersByTime(2000)
    update(snapshot(2, 'heartbeat', 96, false))
    expect(video.play).not.toHaveBeenCalled()
    expect(video.currentTime).toBe(100)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'playback_command',
      expect.anything(),
    )
    video.ended = false
    update(snapshot(3, 'seek', 45, false))
    expect(video).toMatchObject({ currentTime: 45, paused: false })
    expect(video.play).toHaveBeenCalledOnce()
  })

  it.each(['ended', 'heartbeat'] as const)(
    '慢端落后九秒，房主通过 %s 确认片尾后停在结尾，旧进度不能再拉起播放',
    kind => {
      const { video, update, socket } = playing()
      video.currentTime = 91
      video.readyState = 2
      video.dispatchEvent(new Event('waiting'))
      update({ ...snapshot(3, kind, 100, true), state: 'ended' })
      expect(video).toMatchObject({ currentTime: 100, paused: true })
      video.play.mockClear()
      update(snapshot(2, 'heartbeat', 98, false))
      vi.advanceTimersByTime(20000)
      expect(video.currentTime).toBe(100)
      expect(video.play).not.toHaveBeenCalled()
      expect(socket.emitWithAck).not.toHaveBeenCalledWith(
        'refresh_stream',
        expect.anything(),
      )
    },
  )

  it('普通暂停再播保留未看内容，用户明确跳转立即生效', () => {
    const { video, update } = playing()
    video.currentTime = 3
    update(snapshot(2, 'pause', 11, true))
    expect(video).toMatchObject({ paused: true, currentTime: 3 })
    update(snapshot(3, 'play', 11, false))
    expect(video).toMatchObject({ paused: false, currentTime: 3 })
    update(snapshot(4, 'seek', 41, false))
    expect(video.currentTime).toBe(41)
  })

  it('有首帧但缓冲有空洞，等连续五秒才报告就绪', () => {
    const { video, socket } = setup(true, online)
    video.readyState = 2
    video.buffered = {
      length: 2,
      start: (i = 0) => (i ? 12 : 0),
      end: (i = 0) => (i ? 70 : 0.4),
    }
    video.dispatchEvent(new Event('loadeddata'))
    expect(socket.emit).not.toHaveBeenCalledWith(
      'online_ready',
      expect.anything(),
    )
    video.buffered.end = () => 5
    video.dispatchEvent(new Event('progress'))
    expect(socket.emit).toHaveBeenCalledWith('online_ready', {
      revision: 1,
      duration: 100,
    })
  })
})

it.each(['超时', '开播', '换片', '卸载'])(
  '预缓冲期间%s后不会误发或重复报告',
  reason => {
    const { video, socket, controller } = setup(true, online)
    video.readyState = 2
    video.buffered = { length: 1, start: () => 0, end: () => 0.4 }
    video.dispatchEvent(new Event('loadeddata'))
    const reports = () =>
      socket.emit.mock.calls.filter(([k]) => k === 'online_ready')
    vi.advanceTimersByTime(5999)
    expect(reports()).toHaveLength(0)
    if (reason === '开播') {
      video.paused = false
      video.dispatchEvent(new Event('play'))
      expect(reports()).toHaveLength(1)
    }
    if (reason === '卸载') controller.dispose()
    if (reason === '换片')
      useAppStore.setState(s => ({ media: { ...s.media, revision: 2 } }))
    vi.advanceTimersByTime(6001)
    expect(reports()).toHaveLength(
      reason === '超时' || reason === '开播' ? 1 : 0,
    )
  },
)

it('首帧前收到房主 restore 后仍然先缓冲，避免新序号绕过预加载', () => {
  const { video, socket, update } = setup(false, online)
  update(snapshot(1, 'restore', 0, true))
  video.readyState = 2
  video.buffered = { length: 1, start: () => 0, end: () => 0.4 }
  video.dispatchEvent(new Event('loadeddata'))
  expect(socket.emit).not.toHaveBeenCalledWith(
    'online_ready',
    expect.anything(),
  )
  video.buffered.end = () => 6
  video.dispatchEvent(new Event('progress'))
  expect(socket.emit).toHaveBeenCalledWith('online_ready', {
    revision: 1,
    duration: 100,
  })
})

it('有首帧但还没有任何可读缓冲区间，最多推迟就绪六秒', () => {
  const { video, socket } = setup(false, online)
  video.readyState = 2
  video.dispatchEvent(new Event('loadeddata'))
  vi.advanceTimersByTime(5999)
  expect(socket.emit).not.toHaveBeenCalledWith(
    'online_ready',
    expect.anything(),
  )
  vi.advanceTimersByTime(1)
  expect(socket.emit).toHaveBeenCalledWith('online_ready', {
    revision: 1,
    duration: 100,
  })
})

it('初始地址失败，换到新地址后仍按当前帧所在区间预缓冲', async () => {
  const { video, socket, update } = setup(false, online)
  socket.emitWithAck.mockResolvedValueOnce({
    success: true,
    stream: { version: 2, url: 'https://test.bilivideo.com/b.mp4' },
  })
  video.dispatchEvent(new Event('error'))
  await Promise.resolve()
  update(snapshot(2, 'restore', 0, true))
  video.readyState = 2
  video.buffered = { length: 1, start: () => 0, end: () => 0.6 }
  video.dispatchEvent(new Event('loadeddata'))
  const ready = () =>
    socket.emit.mock.calls.filter(
      ([event, data]) => event === 'online_ready' && data.duration === 100,
    )
  expect(ready()).toHaveLength(0)
  video.buffered.end = () => 5.2
  video.dispatchEvent(new Event('progress'))
  expect(ready()).toHaveLength(1)
})

it('长按期间每次心跳保留基础倍速，松手后只发布原速', async () => {
  const { video, socket } = setup(true)
  const element = video as unknown as HTMLVideoElement
  await video.play()
  video.playbackRate = 1.5
  holdRate(element, 1.25)
  video.dispatchEvent(new Event('ratechange'))
  expect(socket.emit).toHaveBeenCalledWith(
    'playback_command',
    expect.objectContaining({ kind: 'rate', rate: 1.25, baseRate: 1.5 }),
  )
  vi.advanceTimersByTime(2100)
  expect(socket.emit).toHaveBeenCalledWith(
    'playback_command',
    expect.objectContaining({ kind: 'heartbeat', rate: 1.25, baseRate: 1.5 }),
  )
  releaseRate(element)
  video.dispatchEvent(new Event('ratechange'))
  const last = socket.emit.mock.lastCall?.[1]
  expect(last).toMatchObject({ kind: 'rate', rate: 1.5 })
  expect(last).not.toHaveProperty('baseRate')
})

it('换址恢复时不继承故障前的临时倍速', async () => {
  const { video, socket } = setup(true, online)
  await video.play()
  holdRate(video as unknown as HTMLVideoElement, 1.25)
  video.dispatchEvent(new Event('error'))
  expect(socket.emit).toHaveBeenCalledWith(
    'playback_command',
    expect.objectContaining({ kind: 'waiting', rate: 1 }),
  )
})

it('长按到片尾恢复倍速后的异步 ratechange 不使连播序号失效', async () => {
  const { video, socket } = setup(true, online)
  await video.play()
  holdRate(video as unknown as HTMLVideoElement, 1.25)
  socket.emit.mockClear()
  video.currentTime = video.duration
  video.ended = true
  video.pause()
  video.dispatchEvent(new Event('ended'))
  video.dispatchEvent(new Event('ratechange'))
  vi.advanceTimersByTime(100)
  expect(
    socket.emit.mock.calls.filter(([event]) => event === 'playback_command'),
  ).toEqual([
    ['playback_command', expect.objectContaining({ kind: 'ended', rate: 1 })],
  ])
})
