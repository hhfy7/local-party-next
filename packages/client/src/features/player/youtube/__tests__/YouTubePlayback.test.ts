import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { onlineSessionKey, type PlaybackSnapshot } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { YouTubePlayback } from '../YouTubePlayback'
import { FollowerPlayback } from '../../playback/FollowerPlayback'
import { Frame, id, youtubeRoom } from '@/__tests__/utils/youtube'

let current: YouTubePlayback
function setup(host = false, initial: Partial<PlaybackSnapshot> = {}) {
  const player = new Frame()
  const status = vi.fn()
  const error = vi.fn()
  const visible = vi.fn(() => true)
  const consent = { current: false }
  const { socket, media, update } = youtubeRoom(host, initial)
  const sync = new YouTubePlayback(
    player,
    onlineSessionKey(media)!,
    id,
    consent,
    status,
    error,
    visible,
  )
  current = sync
  sync.start()
  const commands = () =>
    socket.emit.mock.calls
      .filter(([name]) => name === 'playback_command')
      .map(([, cmd]) => cmd)
  return {
    sync,
    player,
    socket,
    status,
    error,
    visible,
    update,
    commands,
    consent,
  }
}
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  current?.dispose()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.useRealTimers()
})

describe('YouTube 房间控制', () => {
  it.each([0, NaN, Infinity])(
    '已就绪的播放器重连时片长暂为 %s，恢复有效时长后只补报一次',
    duration => {
      const { sync, player, socket } = setup(true)
      player.state = 1
      sync.sample()
      expect(socket.emit).toHaveBeenCalledWith('online_ready', {
        revision: 1,
        duration: 100,
      })
      useAppStore.setState({ connected: false })
      socket.emit.mockClear()
      player.duration = duration
      useAppStore.setState({ connected: true })
      player.state = 1
      sync.sample()
      const reports = () =>
        socket.emit.mock.calls.filter(([name]) => name === 'online_ready')
      expect(reports()).toEqual([])
      player.duration = 98
      sync.sample()
      sync.sample()
      expect(reports()).toEqual([
        ['online_ready', { revision: 1, duration: 98 }],
      ])
    },
  )

  it.each([
    { time: NaN, rate: 1 },
    { time: -1, rate: 1 },
    { time: 0, rate: 0 },
    { time: 1, rate: Infinity },
  ])('忽略无效时钟采样 %o，恢复后发出第一条有效开播', sample => {
    const { sync, player, commands, socket } = setup(true)
    Object.assign(player, sample, { state: 1 })
    sync.sample()
    expect(socket.emit).not.toHaveBeenCalled()
    Object.assign(player, { time: 2, rate: 1.5 })
    sync.sample()
    expect(commands()).toEqual([
      expect.objectContaining({ kind: 'play', timestamp: 2, rate: 1.5 }),
    ])
  })

  it('房主重连后重定位到冻结画面，不能用断线期间的本机位置开播', () => {
    const { sync, player, update, commands } = setup(true)
    player.state = 1
    sync.sample()
    useAppStore.setState({ connected: false })
    player.time = 36
    update({ state: 'waiting', kind: 'waiting', timestamp: 10, rate: 1.5 })
    useAppStore.setState({ connected: true })
    sync.sample()
    expect(player).toMatchObject({ time: 10, rate: 1.5, state: 5 })
    expect(commands().pop()).toMatchObject({
      kind: 'restore',
      state: 'paused',
      timestamp: 10,
      rate: 1.5,
    })
  })

  it('房主只在可播放后就绪，通过采样捕获没有事件的暂停跳转和播放中跳转', () => {
    const { player, socket, sync, commands } = setup(true)
    sync.sample()
    expect(socket.emit).not.toHaveBeenCalled()
    player.state = 1
    sync.sample()
    expect(socket.emit).toHaveBeenCalledWith('online_ready', {
      revision: 1,
      duration: 100,
    })
    for (let i = 0; i < 8; i++) {
      player.time += 0.25
      vi.advanceTimersByTime(250)
    }
    player.time = 70
    vi.advanceTimersByTime(250)
    player.state = 2
    sync.sample()
    player.time = 5
    vi.advanceTimersByTime(250)
    player.rate = 1.5
    sync.sample()
    player.state = 0
    sync.sample()
    expect(commands().map(cmd => cmd.kind)).toEqual([
      'play',
      'heartbeat',
      'seek',
      'pause',
      'seek',
      'rate',
      'ended',
    ])
    expect(commands()[4]).toMatchObject({ timestamp: 5, state: 'paused' })
  })
  it('房主暂停微调，平台回调和定时采样读到同一位置时只发布一次', () => {
    const { player, sync, commands } = setup(true)
    player.state = 2
    sync.sample()
    for (const time of [16.2, 16.7]) {
      player.time = time
      sync.sample()
      vi.advanceTimersByTime(500)
    }
    expect(commands().filter(cmd => cmd.kind === 'seek')).toMatchObject([
      { timestamp: 16.2, state: 'paused' },
      { timestamp: 16.7, state: 'paused' },
    ])
  })
  it('房主暂停时在两次采样间跳转并调速，一条跳转命令同时带上新倍速', () => {
    const { player, sync, commands } = setup(true)
    player.state = 2
    player.time = 12
    sync.sample()
    player.rate = 1.5
    player.time = 26
    sync.sample()
    vi.advanceTimersByTime(500)
    expect(commands()).toMatchObject([
      { kind: 'pause', timestamp: 12 },
      { kind: 'seek', timestamp: 26, rate: 1.5, state: 'paused' },
    ])
  })

  it('长时间缓冲仅通知一次，恢复时发布实际进度，失效的播放器不能控制新片', () => {
    const { player, sync, commands } = setup(true)
    player.state = 1
    sync.sample()
    player.state = 3
    sync.sample()
    vi.advanceTimersByTime(5000)
    player.time = 17
    player.state = 1
    sync.sample()
    useAppStore.setState(s => ({ media: { ...s.media, revision: 2 } }))
    player.time = 28
    vi.advanceTimersByTime(3000)
    expect(commands().map(cmd => cmd.kind)).toEqual([
      'play',
      'waiting',
      'restore',
    ])
    expect(commands()[2]).toMatchObject({ timestamp: 17 })
  })
  it('成员实际播放后才上报共同播放，持续跟随补报，缓冲和恢复各报一次', () => {
    const { sync, socket, player, update } = setup()
    useAppStore.setState({ instanceId: 'screening' })
    const reports = () =>
      socket.emit.mock.calls
        .filter(([event]) => event === 'diagnostic')
        .map(([, data]) => data)
    update({ kind: 'play', state: 'playing' })
    vi.advanceTimersByTime(1000)
    expect(reports()).toHaveLength(0)
    sync.catchUp()
    sync.sample()
    expect(reports()).toMatchObject([
      {
        kind: 'player',
        sessionId: 'screening',
        revision: 1,
        playing: true,
        issue: null,
      },
    ])
    vi.advanceTimersByTime(30_000)
    expect(reports()).toHaveLength(2)
    player.state = 3
    sync.sample()
    vi.advanceTimersByTime(3000)
    player.state = 1
    sync.sample()
    expect(reports().slice(2)).toMatchObject([
      { playing: false, issue: 'buffering' },
      { playing: true, issue: null },
    ])
  })
  it('未授权时不自动播放，成员按最新快照追赶，不将远程指令回传', () => {
    const { sync, player, commands, consent, status, update } = setup()
    update({ kind: 'play', state: 'playing', timestamp: 8 })
    vi.advanceTimersByTime(1000)
    expect(player.playVideo).not.toHaveBeenCalled()
    sync.catchUp()
    expect(consent.current).toBe(true)
    expect(player.time).toBe(9)
    sync.sample()
    update({ kind: 'pause', state: 'paused', timestamp: 12, rate: 1.5 })
    sync.sample()
    expect(player.state).toBe(2)
    expect(player.rate).toBe(1.5)
    update({ kind: 'seek', timestamp: 5 })
    sync.sample()
    expect(player.time).toBe(5)
    player.time = 30
    sync.sample()
    expect(status).toHaveBeenLastCalledWith('following')
    expect(player.time).toBe(5)
    update({ kind: 'seek', timestamp: 20 })
    expect(player.time).toBe(20)
    expect(commands()).toEqual([])
  })
  it('未授权时跳转和变速不能启动播放器，授权后按最新位置和倍速播放', () => {
    const { player, sync, status, update } = setup()
    update({ kind: 'rate', rate: 3, state: 'playing' })
    update({ kind: 'seek', rate: 1.5, timestamp: 28 })
    expect(player.playVideo).not.toHaveBeenCalled()
    expect(player.seekTo).not.toHaveBeenCalled()
    expect(status).toHaveBeenLastCalledWith('permission')
    sync.catchUp()
    expect(player).toMatchObject({ state: 1, time: 28, rate: 1.5 })
  })
  it('未启动时暂停定位只预载，自动播放被拒后等待成员再次点击', () => {
    const { player, sync, status, update, visible } = setup(false, {
      timestamp: 17,
    })
    sync.catchUp()
    expect(player.cueVideoById).toHaveBeenCalledWith(id, 17)
    expect(player.seekTo).not.toHaveBeenCalled()
    visible.mockReturnValue(false)
    update({ kind: 'play', state: 'playing' })
    expect(player.playVideo).not.toHaveBeenCalled()
    visible.mockReturnValue(true)
    player.playVideo.mockImplementationOnce(() => {})
    sync.catchUp()
    sync.blocked()
    update({ kind: 'heartbeat', timestamp: 25 })
    expect(status).toHaveBeenLastCalledWith('blocked')
    expect(player.playVideo).toHaveBeenCalledTimes(1)
    sync.catchUp()
    expect(player.state).toBe(1)
    expect(player.time).toBe(25)
    sync.sample()
    update({ kind: 'rate', rate: 3 })
    expect(status).toHaveBeenLastCalledWith('unsupportedRate')
    expect(player.setPlaybackRate).not.toHaveBeenCalled()
  })
  it('相邻快照以最新一次为准，播放请求还未完成时也可以暂停', () => {
    const { sync, player, update, status } = setup()
    sync.catchUp()
    player.playVideo.mockImplementationOnce(() => {})
    update({ kind: 'play', state: 'playing', timestamp: 15 })
    update({ kind: 'pause', state: 'paused', timestamp: 5 })
    sync.blocked()
    expect(player.pauseVideo).toHaveBeenCalled()
    expect(player.time).toBe(5)
    expect(status).toHaveBeenLastCalledWith('following')
    expect(player.state).not.toBe(1)
  })
  it('成员暂停只影响本机，重连保留暂停，点播放自动跟上房主', () => {
    const { sync, player, update, status, commands } = setup(false, {
      state: 'playing',
    })
    sync.catchUp()
    sync.sample()
    player.state = 2
    sync.sample()
    useAppStore.setState({ connected: false })
    expect(status).toHaveBeenLastCalledWith('offline')
    useAppStore.setState({ connected: true })
    update({ kind: 'heartbeat', timestamp: 6 })
    expect(status).toHaveBeenLastCalledWith('paused')
    expect(player.time).toBe(0)
    player.time = 21
    sync.sample()
    expect(player.time).toBe(0)
    player.state = 1
    sync.sample()
    expect(player.time).toBe(6)
    expect(status).toHaveBeenLastCalledWith('following')
    expect(commands()).toEqual([])
  })
  it('重新进入的房主从保存的位置预载，不允许相关视频接管房间', () => {
    const { sync, player, commands, error } = setup(true, {
      state: 'waiting',
      timestamp: 20,
      rate: 1.5,
    })
    expect(player.cueVideoById).toHaveBeenCalledWith(id, 20)
    expect(player.rate).toBe(1.5)
    expect(commands()[0]).toMatchObject({
      kind: 'restore',
      state: 'paused',
      timestamp: 20,
      rate: 1.5,
    })
    player.url = 'https://www.youtube.com/watch?v=abcdefghijk'
    player.state = 1
    sync.sample()
    expect(error).toHaveBeenCalled()
    expect(commands()).toHaveLength(1)
  })
  it('成员缓冲时不重复跳转，恢复后追赶最新心跳，结束略早也可跟随重播', () => {
    const { player, status, sync, update } = setup(false, { state: 'playing' })
    sync.catchUp()
    sync.sample()
    player.state = 3
    sync.sample()
    vi.advanceTimersByTime(3000)
    expect(status).toHaveBeenLastCalledWith('waiting')
    update({ kind: 'heartbeat', timestamp: 3 })
    expect(player.seekTo).not.toHaveBeenCalled()
    player.state = 1
    sync.sample()
    expect(player.time).toBe(3)
    sync.sample()
    expect(status).toHaveBeenLastCalledWith('following')
    update({ kind: 'seek', timestamp: 99.5 })
    sync.sample()
    player.state = 0
    player.time = 100
    sync.sample()
    update({ kind: 'play', timestamp: 0 })
    expect(player.time).toBe(0)
    expect(player.state).toBe(1)
  })
})

describe('YouTube 心跳纠偏和指令确认', () => {
  it('偏差超过 1.5 秒才纠偏，2 秒后的心跳不重复跳转，4 秒后可再次纠偏', () => {
    const { player, sync, update } = setup(false, { state: 'playing' })
    sync.catchUp()
    sync.sample()
    update({ kind: 'heartbeat', timestamp: 1.5 })
    expect(player.seekTo).not.toHaveBeenCalled()
    update({ kind: 'heartbeat', timestamp: 3 })
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(3, true)
    sync.sample()
    vi.advanceTimersByTime(2000)
    update({ kind: 'heartbeat', timestamp: 5 })
    expect(player.seekTo).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(2001)
    update({ kind: 'heartbeat', timestamp: 7 })
    expect(player.seekTo).toHaveBeenCalledTimes(2)
    expect(player.time).toBe(7)
  })

  it('开播未确认时忽略心跳，片长未知也立即执行房主的连续跳转', () => {
    const { player, sync, update, commands } = setup(false, {
      state: 'playing',
    })
    player.duration = 0
    sync.catchUp()
    update({ kind: 'heartbeat', timestamp: 30 })
    update({ kind: 'seek', timestamp: 20 })
    update({ kind: 'seek', timestamp: 20.1 })
    sync.sample()
    expect(player.seekTo.mock.calls).toEqual([
      [20, true],
      [20.1, true],
    ])
    expect(commands()).toEqual([])
  })

  it('暂停时收到不支持的倍速，房主重新开播仍保持暂停，改用可用倍速才追赶', () => {
    const { player, sync, socket, update } = setup()
    player.state = 2
    sync.catchUp()
    update({ kind: 'rate', rate: 3 })
    expect(socket.emit).toHaveBeenLastCalledWith('update_follow_state', {
      revision: 1,
      status: 'unsupportedRate',
    })
    update({ kind: 'play', state: 'playing', timestamp: 8 })
    expect(player.playVideo).not.toHaveBeenCalled()
    update({ kind: 'rate', rate: 1.5, timestamp: 12 })
    expect(player).toMatchObject({ state: 1, rate: 1.5, time: 12 })
    expect(socket.emit).toHaveBeenLastCalledWith('update_follow_state', {
      revision: 1,
      status: 'following',
    })
  })

  it.each(['seek', 'heartbeat'] as const)(
    '倍速受限时错过调速通知，从 %s 读到可用倍速后恢复到最新进度',
    kind => {
      const { player, sync, status, update } = setup(false, {
        state: 'playing',
      })
      sync.catchUp()
      sync.sample()
      update({ kind: 'rate', rate: 3 })
      expect(status).toHaveBeenLastCalledWith('unsupportedRate')
      update({ kind: 'heartbeat', timestamp: 10 })
      expect(player.state).toBe(2)
      update({ kind, rate: 1.5, timestamp: 20 })
      expect(player).toMatchObject({ state: 1, rate: 1.5, time: 20 })
      expect(status).toHaveBeenLastCalledWith('following')
    },
  )

  it('播放器声明支持倍速却未生效，等待 3 秒再暂停并提示成员', () => {
    const { player, sync, status, update, commands } = setup(false, {
      state: 'playing',
    })
    sync.catchUp()
    sync.sample()
    player.setPlaybackRate.mockImplementationOnce(() => {})
    update({ kind: 'rate', rate: 1.5 })
    vi.advanceTimersByTime(2999)
    sync.sample()
    expect(status).toHaveBeenLastCalledWith('following')
    expect(player.pauseVideo).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(status).toHaveBeenLastCalledWith('unsupportedRate')
    expect(player.state).toBe(2)
    update({ kind: 'heartbeat', rate: 1.5, timestamp: 10 })
    expect(player.setPlaybackRate).toHaveBeenCalledTimes(1)
    expect(player.state).toBe(2)
    expect(commands()).toEqual([])
  })

  it.each([
    { state: 5, label: '预载' },
    { state: 2, label: '暂停' },
  ])(
    '点击后仍处于「$label」状态，超时提示受限，使用内嵌播放键可追上最新心跳',
    ({ state }) => {
      const { player, sync, status, update, commands } = setup(false, {
        state: 'playing',
      })
      player.state = state
      player.playVideo.mockImplementationOnce(() => {})
      sync.catchUp()
      vi.advanceTimersByTime(3000)
      expect(status).toHaveBeenLastCalledWith('blocked')
      update({ kind: 'heartbeat', timestamp: 13 })
      expect(player.playVideo).toHaveBeenCalledOnce()
      player.state = 1
      sync.sample()
      expect(player.time).toBe(13)
      expect(status).toHaveBeenLastCalledWith('following')
      expect(commands()).toEqual([])
    },
  )

  it('暂停时跳转未生效，超时后重新定位并保持暂停', () => {
    const { player, sync, update } = setup()
    player.state = 2
    sync.catchUp()
    player.seekTo.mockImplementationOnce(() => {})
    update({ kind: 'seek', timestamp: 18 })
    vi.advanceTimersByTime(2999)
    sync.sample()
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(18, true)
    vi.advanceTimersByTime(1)
    expect(player.seekTo).toHaveBeenCalledTimes(2)
    expect(player.time).toBe(18)
    expect(player.playVideo).not.toHaveBeenCalled()
  })
})

describe('P1-09 缓冲与主动操作', () => {
  it.each([500, 750, 1000, 1250, 1500, 1750, 3000])(
    '缓冲 %d ms 后仍跟随房主跳转',
    ms => {
      const { player, sync, update, status } = setup(false, {
        state: 'playing',
      })
      sync.catchUp()
      sync.sample()
      player.state = 3
      sync.sample()
      vi.advanceTimersByTime(ms)
      player.state = 1
      sync.sample()
      update({ kind: 'seek', timestamp: 45 })
      expect(status).toHaveBeenLastCalledWith('following')
      expect(player.time).toBe(45)
    },
  )
  it.each(['跳转', '调速'])('成员缓冲期间主动%s后回到房间时间线', action => {
    const { player, sync, update, status } = setup(false, { state: 'playing' })
    sync.catchUp()
    sync.sample()
    player.state = 3
    sync.sample()
    vi.advanceTimersByTime(1000)
    if (action === '跳转') player.time = 25
    else player.rate = 1.5
    player.state = 1
    sync.sample()
    expect(player.rate).toBe(1)
    expect(player.time).toBe(1)
    update({ kind: 'seek', timestamp: 45 })
    expect(status).toHaveBeenLastCalledWith('following')
    expect(player.time).toBe(45)
  })
  it('后台恢复不误判为暂停，主动跳转也会回到房间进度', () => {
    const { player, sync, update, status } = setup(false, { state: 'playing' })
    sync.catchUp()
    sync.sample()
    vi.advanceTimersByTime(1000)
    document.dispatchEvent(new Event('visibilitychange'))
    sync.sample()
    update({ kind: 'seek', timestamp: 45 })
    expect(player.time).toBe(45)
    sync.sample()
    player.time = 7
    sync.sample()
    document.dispatchEvent(new Event('visibilitychange'))
    update({ kind: 'seek', timestamp: 22 })
    expect(status).toHaveBeenLastCalledWith('following')
    expect(player.time).toBe(22)
  })
  it.each([1750, 2000, 3000])(
    '房主跳到 70 秒并缓冲 %d ms，恢复时仍发布跳转以更新成员暂停画面',
    ms => {
      const { player, sync, commands, status } = setup(true)
      player.state = 1
      player.time = 3
      sync.sample()
      player.state = 3
      player.time = 70
      sync.sample()
      // The clock can be unavailable while the iframe fetches the new segment.
      player.time = 0
      vi.advanceTimersByTime(ms)
      player.time = 70
      player.state = 1
      sync.sample()
      expect(commands().map(command => command.kind)).toEqual(
        ms < 2000 ? ['play', 'seek'] : ['play', 'waiting', 'seek'],
      )
      expect(commands().pop()).toMatchObject({
        timestamp: 70,
        state: 'playing',
      })
      expect(status).toHaveBeenLastCalledWith('following')
    },
  )
  it.each([
    { ms: 1000, entry: 3, resume: 3 },
    { ms: 3000, entry: 3, resume: 3 },
    { ms: 3000, entry: 0, resume: 3 },
    { ms: 3000, entry: 0, resume: 4 },
  ])(
    '房主缓冲 $ms ms 时读到 $entry 秒，在 $resume 秒恢复不发布跳转',
    ({ ms, entry, resume }) => {
      const { player, sync, commands } = setup(true)
      player.state = 1
      player.time = 3
      sync.sample()
      player.state = 3
      player.time = entry
      sync.sample()
      vi.advanceTimersByTime(ms)
      player.time = resume
      player.state = 1
      sync.sample()
      expect(commands().map(command => command.kind)).toEqual(
        ms < 2000 ? ['play'] : ['play', 'waiting', 'restore'],
      )
    },
  )
})

it('A2 原生和 YouTube 以同一序列跟随、等待、丢弃旧跳转、临时暂停和恢复', () => {
  const { player, sync, status, update } = setup()
  const video = document.createElement('video')
  const native = new FollowerPlayback(video, vi.fn(), vi.fn())
  const step = (change: Partial<PlaybackSnapshot>) => {
    update(change)
    const { media } = useAppStore.getState()
    const snapshot = media.playback
    if (!snapshot) throw Error('缺少媒体')
    native.sync(media, true, snapshot.timestamp)
    sync.sample()
    expect(player.time).toBe(video.currentTime)
    expect(status).toHaveBeenLastCalledWith(
      native.status(snapshot.state === 'waiting'),
    )
  }
  sync.catchUp()
  step({ sequence: 1, kind: 'play', state: 'playing', timestamp: 10 })
  step({ sequence: 2, kind: 'waiting', state: 'waiting', timestamp: 12 })
  step({ sequence: 3, kind: 'restore', state: 'playing', timestamp: 14 })
  step({ sequence: 2, kind: 'seek', timestamp: 6 })
  expect(player.time).toBe(14)
  player.state = 2
  video.pause()
  native.onPause()
  sync.sample()
  // The stale seek above was rejected, not part of the server's timeline.
  step({ sequence: 4, kind: 'heartbeat', timestamp: 40, lastSeek: null })
  expect(player.time).toBe(14)
  expect(native.state).toBe('paused')
  step({ sequence: 5, kind: 'seek', timestamp: 40 })
  expect(player.time).toBe(video.currentTime)
  expect(player.time).toBe(40)
  expect(status).toHaveBeenLastCalledWith('paused')
  expect(player.state).toBe(2)
  expect(video.paused).toBe(true)
  step({ sequence: 6, kind: 'heartbeat', timestamp: 48 })
  expect(player.time).toBe(40)
  // Respect an explicit adjustment, then tolerate decoder rounding on heartbeats.
  step({ sequence: 7, kind: 'seek', timestamp: 40.1 })
  expect(player.time).toBe(40.1)
  player.time = 40.08
  video.currentTime = 40.08
  step({ sequence: 8, kind: 'heartbeat', timestamp: 50 })
  expect(player.time).toBe(40.08)
  step({ sequence: 9, kind: 'seek', timestamp: 3, rate: 1.5 })
  expect(player.time).toBe(3)
  expect(player.rate).toBe(1.5)
  expect(native.state).toBe('paused')
  expect(player.state).toBe(2)
})

it.each([0, 3000])(
  'P1-09 房主恢复前台后缓冲 %d ms，不将中断采样误记作跳转',
  ms => {
    const { player, sync, commands } = setup(true)
    player.state = 1
    sync.sample()
    player.time = 12
    if (ms) player.state = 3
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(ms)
    player.state = 1
    sync.sample()
    expect(commands().map(command => command.kind)).toEqual(
      ms ? ['play', 'waiting', 'restore'] : ['play', 'restore'],
    )
    expect(commands().pop().timestamp).toBe(12)
  },
)
