import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { onlineSessionKey } from '@local-party/shared'
import { Frame, id, youtubeRoom } from '@/__tests__/utils/youtube'
import { useAppStore } from '@/stores/useAppStore'
import YouTubePlayer from '../YouTubePlayer'
import { loadPlayer } from '../api'

type Options = ConstructorParameters<Awaited<ReturnType<typeof loadPlayer>>>[1]
const frames: Embed[] = []
function frame(index: number) {
  const embed = frames[index]
  if (!embed) throw new Error('缺少 YouTube 播放器 ' + index)
  return embed
}
class Embed extends Frame {
  constructor(
    _element: HTMLElement,
    readonly options: Options,
  ) {
    super()
    frames.push(this)
  }
  ready() {
    this.options.events.onReady({ target: this })
  }
}

function mount(host = false, playing = false, aspectRatio?: number) {
  const { socket, media, update } = youtubeRoom(host, {
    state: playing ? 'playing' : 'paused',
    timestamp: 5,
  })
  const sessionKey = onlineSessionKey(media)
  if (!sessionKey) throw Error('缺少影片')
  const consent = { current: false }
  const mutedSession = { current: null }
  const element = (key: string) => (
    <YouTubePlayer
      key={key}
      sessionKey={key}
      videoId={id}
      aspectRatio={aspectRatio}
      consent={consent}
      mutedSession={mutedSession}
    />
  )
  const view = render(element(sessionKey))
  return { socket, update, consent, ...view, element }
}
const disconnect = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  window.YT = { Player: Embed }
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        private notify: (entries: { intersectionRatio: number }[]) => void,
      ) {}
      observe() {
        this.notify([{ intersectionRatio: 0.9 }])
      }
      disconnect = disconnect
    },
  )
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  delete window.YT
  frames.length = 0
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.clearAllMocks()
})

it.each([undefined, 1])(
  '触屏上比例为 %s 的 YouTube 影片保留官方全屏',
  async aspectRatio => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)',
    }))
    mount(true, false, aspectRatio)
    await act(async () => {
      await Promise.resolve()
    })
    act(() => frame(0).ready())
    expect(frame(0).options.playerVars.fs).toBe(1)
    expect(screen.queryByRole('button', { name: '全屏' })).toBeNull()
  },
)

it('触屏上看横片时接入鼠标不重建 YouTube 播放器', async () => {
  let pointer = 'coarse'
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: ' + pointer + ')',
  }))
  mount(true, false, 1.6)
  await act(async () => {
    await Promise.resolve()
  })
  expect(frame(0).options.playerVars.fs).toBe(0)
  pointer = 'fine'
  await act(async () => frame(0).ready())
  expect(screen.getByRole('button', { name: '全屏' })).toBeVisible()
  expect(frame(0).destroy).not.toHaveBeenCalled()
  expect(frames).toHaveLength(1)
})

it('同片移交重建 YouTube 播放器时沿用静音，主动重新选片时不沿用', async () => {
  const { rerender, element } = mount(true)
  await act(async () => {
    await Promise.resolve()
  })
  act(() => frame(0).ready())
  frame(0).mute()
  async function next(revision: number, hostId: string) {
    const { media } = useAppStore.getState()
    const nextMedia = {
      ...media,
      revision,
      playback: { ...media.playback!, revision },
    }
    await act(async () => {
      useAppStore.setState({ hostId, media: nextMedia })
      rerender(element(onlineSessionKey(nextMedia)!))
    })
    act(() => frame(revision - 1).ready())
  }
  await next(2, 'other')
  expect(frame(1).isMuted()).toBe(true)
  expect(frame(1).time).toBe(5)
  await next(3, 'other')
  expect(frame(2).isMuted()).toBe(false)
})

it('脚本请求合并，超时后仅在主动重试时释放旧 iframe', async () => {
  delete window.YT
  const { socket } = mount(true, true)
  const script = document.head.querySelector(
    'script[src="https://www.youtube.com/iframe_api"]',
  )
  expect(script).toHaveProperty(
    'referrerPolicy',
    'strict-origin-when-cross-origin',
  )
  expect(loadPlayer()).toBe(loadPlayer())
  await act(async () => {
    script?.dispatchEvent(new Event('error'))
  })
  expect(script).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('无法加载 YouTube')
  expect(socket.emit).toHaveBeenCalledWith('online_ready', {
    revision: 1,
    duration: null,
  })
  expect(socket.emit).not.toHaveBeenCalledWith(
    'playback_command',
    expect.anything(),
  )
  window.YT = { Player: Embed }
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
  })
  expect(frame(0).options.playerVars).toMatchObject({
    controls: 1,
    autoplay: 0,
  })
  act(() => {
    vi.advanceTimersByTime(60_000)
  })
  expect(screen.getByRole('alert')).toHaveTextContent('播放器连接超时')
  expect(frame(0).destroy).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
  })
  act(() => frame(1).ready())
  expect(screen.getByRole('status')).toHaveTextContent('房主控制')
  expect(frame(1).cueVideoById).toHaveBeenCalledWith(id, 5)
  expect(frame(0).destroy).toHaveBeenCalledOnce()
})

it('播放器脚本超过一分钟才加载完时，原播放器仍可就绪和开播', async () => {
  const { socket } = mount(true)
  await act(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(95_000)
  })
  const player = frame(0)
  expect(screen.getByRole('alert')).toHaveTextContent('仍在等待')
  expect(screen.getByRole('link')).toHaveAttribute(
    'href',
    'https://www.youtube.com/watch?v=' + id,
  )
  expect(player.destroy).not.toHaveBeenCalled()
  expect(socket.emit).toHaveBeenCalledWith('online_ready', {
    revision: 1,
    duration: null,
  })
  act(() => player.ready())
  expect(screen.getByRole('status')).toHaveTextContent('房主控制')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
  await act(async () => {
    player.state = 1
    player.options.events.onStateChange()
  })
  expect(socket.emit).toHaveBeenCalledWith('online_ready', {
    revision: 1,
    duration: 100,
  })
  expect(frames).toHaveLength(1)
})

it('慢连接可以主动重试，等待时仍能就绪，旧计时器不打断新播放器', async () => {
  mount(true)
  await act(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(20_000)
  })
  expect(screen.getByRole('status')).toHaveTextContent('仍在连接')
  expect(frame(0).destroy).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
  })
  expect(frame(0).destroy).toHaveBeenCalledOnce()
  act(() => {
    vi.advanceTimersByTime(30_000)
  })
  expect(screen.getByRole('status')).toHaveTextContent('仍在连接')
  act(() => frame(1).ready())
  act(() => {
    vi.advanceTimersByTime(45_000)
  })
  expect(screen.getByRole('status')).toHaveTextContent('房主控制')
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  expect(frame(1).destroy).not.toHaveBeenCalled()
})

it('YouTube 的房间缓冲在成员的官方画面下提示等待房主，开播后撤下', async () => {
  const { update } = mount(false, true)
  await act(async () => {
    await Promise.resolve()
  })
  act(() => frame(0).ready())
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '播放并追赶' }))
  })
  act(() => update({ state: 'waiting', kind: 'waiting' }))
  expect(screen.getByRole('status')).toHaveTextContent('等待房主')
  act(() => update({ state: 'playing', kind: 'play' }))
  expect(screen.getByRole('status')).toHaveTextContent('正在跟随房主')
})

it('成员授权后追赶，平台阻拦显示操作入口，本地暂停后可再次追赶', async () => {
  const { socket, update, consent } = mount(false, true)
  await act(async () => {
    await Promise.resolve()
  })
  const player = frame(0)
  act(() => player.ready())
  expect(player.playVideo).not.toHaveBeenCalled()
  player.playVideo.mockImplementationOnce(() => {})
  fireEvent.click(screen.getByRole('button', { name: '播放并追赶' }))
  expect(consent.current).toBe(true)
  act(() => player.options.events.onAutoplayBlocked())
  expect(screen.getByRole('status')).toHaveTextContent('需要手动播放')
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '点击播放并追赶' }))
  })
  expect(socket.emit).toHaveBeenCalledWith('online_ready', {
    revision: 1,
    duration: 100,
  })
  expect(player.state).toBe(1)
  player.state = 2
  await act(async () => {
    player.options.events.onStateChange()
  })
  expect(screen.getByRole('status')).toHaveTextContent('临时暂停')
  expect(player.time).toBe(5)
  await act(async () => {
    update({ kind: 'seek', timestamp: 27 })
  })
  expect(screen.getByRole('status')).toHaveTextContent('临时暂停')
  expect(player.time).toBe(27)
  expect(player.state).toBe(2)
  await act(async () => {
    update({ kind: 'heartbeat', timestamp: 33 })
    player.state = 1
    player.options.events.onStateChange()
  })
  expect(screen.getByRole('status')).toHaveTextContent('正在跟随房主')
  expect(player.time).toBe(33)
  act(() => update({ kind: 'rate', rate: 1.25 }))
  expect(screen.getByRole('status')).toHaveTextContent('此设备不支持房主的倍速')
  expect(socket.emit).not.toHaveBeenCalledWith(
    'playback_command',
    expect.anything(),
  )
})

it('成员端失败只撤销本端就绪，重试后旧播放器事件不起作用', async () => {
  const { socket, unmount } = mount()
  await act(async () => {
    await Promise.resolve()
  })
  const player = frame(0)
  act(() => player.ready())
  fireEvent.click(screen.getByRole('button', { name: '开启跟随' }))
  act(() => player.options.events.onError({ data: 101 }))
  expect(screen.getByRole('alert')).toHaveTextContent('不允许在站外播放')
  expect(screen.getByRole('link')).toHaveAttribute(
    'href',
    'https://www.youtube.com/watch?v=' + id,
  )
  expect(socket.emit).toHaveBeenCalledWith('online_ready', {
    revision: 1,
    duration: null,
  })
  expect(socket.emit).not.toHaveBeenCalledWith(
    'playback_command',
    expect.anything(),
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
  })
  act(() => frame(1).ready())
  socket.emit.mockClear()
  act(() => player.options.events.onError({ data: 153 }))
  expect(screen.getByRole('status')).toHaveTextContent('正在跟随房主')
  expect(socket.emit).not.toHaveBeenCalled()
  unmount()
  expect(disconnect).toHaveBeenCalled()
  expect(frame(1).destroy).toHaveBeenCalledOnce()
})

it('脚本尚未返回时离开，旧房间不创建播放器也不上报失败', async () => {
  const { unmount, socket } = mount(true)
  unmount()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(frames).toHaveLength(0)
  expect(socket.emit).not.toHaveBeenCalled()
  expect(disconnect).toHaveBeenCalled()
})

it.each([
  [2, '编号无效'],
  [5, '当前浏览器无法播放'],
  [100, '移除或设为私密'],
  [153, '本站来源'],
  [999, '检查网络或视频权限'],
] as const)(
  '平台错误 %i 提示具体原因，断网时不冒用旧连接撤销就绪',
  async (data, hint) => {
    const { socket } = mount(true)
    await act(async () => {
      await Promise.resolve()
    })
    const player = frame(0)
    act(() => useAppStore.setState({ connected: false }))
    act(() => player.options.events.onError({ data }))
    expect(screen.getByRole('alert')).toHaveTextContent(hint)
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=' + id,
    )
    expect(player.destroy).toHaveBeenCalledOnce()
    expect(socket.emit).not.toHaveBeenCalled()
  },
)

it('晚到的就绪、自动播放拦截和排队中的状态事件不会重新启动已卸载的播放器', async () => {
  const { socket, unmount } = mount(false, true)
  await act(async () => {
    await Promise.resolve()
  })
  const player = frame(0)
  player.options.events.onStateChange()
  unmount()
  player.ready()
  player.options.events.onAutoplayBlocked()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(player.playVideo).not.toHaveBeenCalled()
  expect(player.destroy).toHaveBeenCalledOnce()
  expect(socket.emit).not.toHaveBeenCalled()
})
