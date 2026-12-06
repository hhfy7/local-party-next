import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileIdentity, PlaybackSnapshot } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { PlaybackController } from './PlaybackController'
import { correction, targetTime } from './syncPolicy'

const file: FileIdentity = {
  fileName: 'film.mp4',
  fileSize: 10,
  fileHash: 'a'.repeat(64),
}
const other = { ...file, fileHash: 'b'.repeat(64) }
const self = { id: 'self', username: '我', clientId: 'member', roomId: 'room' }

class Media extends EventTarget {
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
  identity = file,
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
    media: { revision: 1, file, playback: initial, subtitle: null },
    playbackReceivedAt: performance.now(),
  })
  const video = new Media()
  const manual = vi.fn()
  controller = new PlaybackController(
    video as unknown as HTMLVideoElement,
    identity,
    useAppStore.getState().socket!,
    manual,
  )
  controller.start()
  const update = (playback: PlaybackSnapshot) =>
    useAppStore.setState(state => ({
      media: { ...state.media, playback },
      playbackReceivedAt: performance.now(),
    }))
  return { video, socket, manual, update, controller }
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
        file: other,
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
    expect(socket.emit).toHaveBeenCalledWith('update_media', {
      file,
      duration: 100,
    })
    expect(socket.emit).toHaveBeenCalledWith(
      'playback_command',
      expect.objectContaining({ kind: 'restore', timestamp: 22 }),
    )
  })
  it('接任房主时等待新媒体版本再发布本地播放状态', () => {
    const { video, socket } = setup()
    video.currentTime = 29
    socket.emit.mockClear()
    useAppStore.setState({ hostId: self.id })
    expect(socket.emit).not.toHaveBeenCalledWith(
      'playback_command',
      expect.anything(),
    )
    useAppStore.setState({
      media: {
        revision: 2,
        file,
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
