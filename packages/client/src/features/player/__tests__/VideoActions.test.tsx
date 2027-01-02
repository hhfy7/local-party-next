import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyMedia, type User } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { StageFrame } from '../StageFrame'
import { VideoActions } from '../VideoActions'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})
const host = {
  id: 'host',
  username: '房主',
  roomId: 'ABCDE',
  alias: 'A',
  clientId: '1',
}
const guest = {
  id: 'member',
  username: '成员',
  roomId: 'ABCDE',
  alias: 'B',
  clientId: '2',
}
const file = new File(['video'], '影片.mp4')
const playing = {
  revision: 1,
  sequence: 1,
  kind: 'play',
  state: 'playing',
  timestamp: 1,
  rate: 1,
  sampledAt: 1,
  lastSeek: null,
} as const
function setup() {
  useAppStore.setState({
    currentUser: host,
    hostId: host.id,
    socket: { id: host.id, connected: true } as AppState['socket'],
    requestId: 'entered',
    instanceId: 'session',
    users: [host, guest],
    connected: true,
    media: {
      ...emptyMedia(1),
      source: {
        kind: 'file',
        file: {
          fileName: file.name,
          fileHash: 'a'.repeat(64),
          fileSize: file.size,
        },
      },
    },
  })
  const props = {
    file,
    canShare: true,
    received: false,
    onSave: vi.fn(),
    onShare: vi.fn(),
    onChange: vi.fn(),
    subtitleName: null,
    onSubtitle: vi.fn(),
    onRemoveSubtitle: vi.fn(),
  }
  const view = render(<VideoActions {...props} />)
  return { props, ...view }
}
it('一个人时收起共看提示，平台只列分 P 序号，详情可读完整名称，换集后关闭', () => {
  const { props, rerender } = setup()
  const online = {
    kind: 'online' as const,
    player: 'native' as const,
    provider: { id: 'bilibili' as const, name: '哔哩哔哩' },
    videoId: 'BV1WJyFzvEzD',
    title: '在星夜看海'.repeat(12),
    part: { id: 'p1', label: 'P1 · media_00m00s-00m30s', durationSeconds: 30 },
    stream: { version: 1, url: 'https://test.bilivideo.com/video.mp4' },
  }
  act(() =>
    useAppStore.setState({
      users: [host],
      socket: { id: host.id, connected: true } as AppState['socket'],
      media: { ...emptyMedia(2), source: online },
    }),
  )
  rerender(<VideoActions {...props} file={null} />)
  expect(screen.queryByText('可邀请朋友加入')).toBeNull()
  expect(screen.getByText('哔哩哔哩 · P1')).toBeVisible()
  expect(screen.queryByText(/media_00m/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看影片详情' }))
  const detail = screen.getByRole('dialog', { name: '影片详情' })
  expect(detail).toHaveTextContent(online.title)
  expect(detail).toHaveTextContent(online.part.label)
  expect(detail).toHaveTextContent('00:30')
  act(() =>
    useAppStore.setState({
      media: {
        ...emptyMedia(3),
        source: {
          ...online,
          series: { startRevision: 2, index: 1, total: 5 },
          part: { id: 'p2', label: 'P2 · 第二夜', durationSeconds: 40 },
        },
      },
    }),
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('哔哩哔哩 · 第 2 / 5 集')).toBeVisible()
})

it('片名下区分就绪、共同播放和临时暂停，断线清除旧状态，换人不沿用旧称呼', () => {
  setup()
  const ready = { matchedRevision: 1, playbackStatus: 'ready' as const }
  const owner = { ...host, ...ready }
  const peer = { ...guest, ...ready, followState: 'following' as const }
  act(() =>
    useAppStore.setState({
      currentUser: owner,
      users: [owner, peer],
      socket: { id: host.id, connected: true } as AppState['socket'],
    }),
  )
  expect(screen.getByText('成员已就绪，可以播放了。')).toBeVisible()
  // The native online player reports its first restore while paused at zero.
  const initial = {
    ...playing,
    sequence: 1,
    kind: 'restore',
    state: 'paused',
    timestamp: 0,
  } as const
  act(() =>
    useAppStore.setState(({ media }) => ({
      media: { ...media, playback: initial },
    })),
  )
  expect(screen.getByText('成员已就绪，可以播放了。')).toBeVisible()
  act(() =>
    useAppStore.setState(({ media }) => ({
      media: { ...media, playback: { ...initial, kind: 'pause', sequence: 3 } },
    })),
  )
  expect(screen.getByText('成员已就绪')).toBeVisible()
  act(() =>
    useAppStore.setState(({ media }) => ({
      media: {
        ...media,
        playback: playing,
      },
    })),
  )
  expect(screen.getByText('和成员一起看')).toBeVisible()
  act(() =>
    useAppStore.setState({
      users: [owner, { ...peer, followState: 'paused' }],
    }),
  )
  expect(screen.getByText('成员 · 临时暂停')).toBeVisible()
  act(() =>
    useAppStore.setState({
      users: [
        owner,
        { ...peer, id: 'new', username: '小林', followState: 'blocked' },
      ],
    }),
  )
  expect(screen.getByText('等小林点播放')).toBeVisible()
  expect(screen.queryByText('成员 · 临时暂停')).toBeNull()
  act(() => useAppStore.setState({ connected: false }))
  expect(screen.queryByText('等小林点播放')).toBeNull()
  expect(screen.getByText('重连中')).toBeVisible()
})
it('成员追赶进度只对自己显示，暂停、卡顿和恢复跟随时不沿用落后提示', () => {
  setup()
  const ready = { matchedRevision: 1, playbackStatus: 'ready' as const }
  const owner = { ...host, ...ready }
  const member: User = { ...guest, ...ready, followState: 'following' }
  const update = (extra: Partial<User>, asHost = false) => {
    const peer = { ...member, ...extra }
    const currentUser = asHost ? owner : peer
    act(() =>
      useAppStore.setState(({ media }) => ({
        currentUser,
        users: [owner, peer],
        socket: { id: currentUser.id, connected: true } as AppState['socket'],
        media: { ...media, playback: playing },
      })),
    )
  }
  const delayed = { followDetail: { kind: 'behind', seconds: 7 } } as const
  update(delayed, true)
  expect(screen.getByText('成员 · 追赶中')).toBeVisible()
  expect(screen.queryByText(/7 秒/)).toBeNull()
  update(delayed)
  expect(screen.getByText('约慢 7 秒 · 追赶中')).toBeVisible()
  update({ ...delayed, followState: 'paused' })
  expect(screen.queryByText(/追赶中/)).toBeNull()
  expect(screen.getByText('仅自己暂停')).toBeVisible()
  update({ followState: 'waiting', followDetail: { kind: 'buffering' } })
  expect(screen.getByText('本机缓冲中')).toBeVisible()
  update({ followState: 'unsupportedRate' })
  expect(screen.getByText('本机倍速受限')).toBeVisible()
  update({ playbackStatus: 'loading' })
  expect(screen.getByText('本机加载中')).toBeVisible()
  update({ playbackStatus: 'failed' })
  expect(screen.getByText('本机加载异常')).toBeVisible()
  update({})
  expect(screen.getByText('跟随房主')).toBeVisible()
  act(() => useAppStore.setState({ hostId: null }))
  expect(screen.getByText('等待房主回房')).toBeVisible()
})

it('播放授权优先于解除静音，音量为零或本机暂停时不能误开声音', () => {
  const { props, rerender } = setup()
  const video = document.createElement('video')
  video.muted = true
  const playback = { videoRef: { current: video }, triggerResync: vi.fn() }
  const show = (followState: 'following' | 'paused' | 'blocked') =>
    rerender(
      <VideoActions {...props} playback={{ ...playback, followState }} />,
    )
  const sound = () => screen.queryByRole('button', { name: '开启声音' })
  show('blocked')
  fireEvent.click(screen.getByRole('button', { name: '点一下继续播放' }))
  expect(playback.triggerResync).toHaveBeenCalledOnce()
  act(() => useAppStore.setState({ currentUser: guest }))
  expect(sound()).toBeNull()
  show('paused')
  expect(sound()).toBeNull()
  video.volume = 0
  fireEvent.volumeChange(video)
  show('following')
  expect(sound()).toBeNull()
  video.volume = 0.4
  fireEvent.volumeChange(video)
  fireEvent.click(screen.getByRole('button', { name: '开启声音' }))
  expect(video.muted).toBe(false)
  expect(video.volume).toBe(0.4)
  fireEvent.volumeChange(video)
  expect(sound()).toBeNull()
  expect(playback.triggerResync).toHaveBeenCalledOnce()
})

it('A3 已匹配成员暂停或解码失败不重复邀请，验证前不能分享或加字幕', () => {
  const { props, rerender } = setup()
  const share = () =>
    screen.queryByRole('button', { name: /^分享给成员 · 5 B$/ })
  rerender(<VideoActions {...props} canShare={false} />)
  expect(share()).toBeNull()
  expect(screen.getByRole('button', { name: /上传字幕/ })).toBeDisabled()
  rerender(<VideoActions {...props} subtitleName="原字幕" />)
  fireEvent.click(screen.getByRole('button', { name: /^分享给成员 · 5 B$/ }))
  expect(props.onShare).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: '移除字幕' }))
  expect(props.onRemoveSubtitle).toHaveBeenCalledOnce()
  act(() =>
    useAppStore.setState({
      users: [
        host,
        {
          ...guest,
          matchedRevision: 1,
          followState: 'paused',
          playbackStatus: 'failed',
        },
      ],
    }),
  )
  expect(share()).toBeNull()
  act(() =>
    useAppStore.setState({ users: [host, { ...guest, matchedRevision: 0 }] }),
  )
  expect(share()).toBeEnabled()
})
it('新入房请求使旧快捷分享失效，连接与成员身份不一致时不能发起邀请', () => {
  const { props } = setup()
  const direct = screen.getByRole('button', { name: '分享给成员 · 5 B' })
  act(() => useAppStore.setState({ requestId: 'next' }))
  expect(direct).not.toBeInTheDocument()
  fireEvent.click(direct)
  expect(props.onShare).not.toHaveBeenCalled()
  act(() =>
    useAppStore.setState({
      socket: { id: 'unknown', connected: true } as AppState['socket'],
    }),
  )
  expect(screen.queryByRole('button', { name: /^分享/ })).toBeNull()
})

it('双人快捷分享绑定单一成员，第三人即使已匹配也要恢复选人确认', () => {
  const { props, rerender } = setup()
  const direct = screen.getByRole('button', { name: '分享给成员 · 5 B' })
  const peer = {
    ...guest,
    id: 'another',
    alias: 'C',
    clientId: '3',
    username: '小林',
  }
  act(() => useAppStore.setState({ users: [host, peer] }))
  expect(direct).not.toBeInTheDocument()
  fireEvent.click(direct)
  expect(props.onShare).not.toHaveBeenCalled()
  const quick = screen.getByRole('button', { name: '分享给小林 · 5 B' })
  fireEvent.click(quick)
  expect(props.onShare).toHaveBeenCalledExactlyOnceWith(peer)
  act(() =>
    useAppStore.setState({
      users: [host, peer, { ...guest, matchedRevision: 1 }],
    }),
  )
  expect(quick).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '分享影片给成员' }))
  expect(props.onShare).toHaveBeenLastCalledWith(null)
  act(() =>
    useAppStore.setState({
      users: [host, { ...guest, awaitingReceipt: true }],
    }),
  )
  expect(screen.queryByRole('button', { name: /^分享/ })).toBeNull()
  act(() => useAppStore.setState({ users: [host, peer] }))
  const huge = new File(['1'], '超大影片.mp4')
  Object.defineProperty(huge, 'size', { value: 8 * 1024 ** 3 + 1 })
  rerender(<VideoActions {...props} file={huge} />)
  expect(screen.queryByRole('button', { name: /^分享/ })).toBeNull()
  expect(screen.getByText(/8 GiB/)).toBeVisible()
})
it('接收者只可保存和操作本机文件，切到在线片不能改片或上传字幕', () => {
  const { props, rerender } = setup()
  act(() => useAppStore.setState({ currentUser: guest }))
  rerender(<VideoActions {...props} received />)
  fireEvent.click(screen.getByRole('button', { name: '保存视频' }))
  expect(props.onSave).toHaveBeenCalledExactlyOnceWith(file)
  fireEvent.click(screen.getByRole('button', { name: /换片/ }))
  expect(props.onChange).toHaveBeenCalledOnce()
  expect(
    screen.queryByRole('button', { name: /^分享给成员 · 5 B$/ }),
  ).toBeNull()
  act(() =>
    useAppStore.setState({
      media: {
        ...emptyMedia(2),
        source: {
          kind: 'online',
          provider: { id: 'youtube', name: 'YouTube' },
          title: '点播',
          player: 'youtube',
          videoId: 'M7lc1UVf-VE',
          part: { id: 'main', label: '影片', durationSeconds: 100 },
        },
      },
    }),
  )
  rerender(<VideoActions {...props} file={null} canShare={false} />)
  expect(screen.getByRole('heading', { name: '点播' })).toBeVisible()
  expect(screen.getByRole('button')).toHaveAccessibleName('查看影片详情')
})
it('浏览器阻止播放时可在画面外授权，恢复就绪后收起长时间加载提示', () => {
  vi.useFakeTimers()
  try {
    const { props, rerender } = setup()
    act(() =>
      useAppStore.setState({
        currentUser: guest,
        media: {
          ...emptyMedia(2),
          source: {
            kind: 'online',
            player: 'native',
            provider: { id: 'bilibili', name: '哔哩哔哩' },
            videoId: 'BV1WJyFzvEzD',
            title: '影片',
            part: { id: 'p1', label: 'P1', durationSeconds: 275 },
            stream: { version: 1, url: 'https://test.bilivideo.com/video.mp4' },
          },
          playback: {
            revision: 2,
            sequence: 1,
            lastSeek: null,
            state: 'playing',
            kind: 'play',
            timestamp: 0,
            rate: 1,
            sampledAt: Date.now(),
          },
        },
      }),
    )
    const triggerResync = vi.fn()
    const videoRef = { current: document.createElement('video') }
    rerender(
      <VideoActions
        {...props}
        file={null}
        playback={{ videoRef, triggerResync, followState: 'blocked' }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '点击播放并追赶' }))
    expect(triggerResync).toHaveBeenCalledOnce()
    rerender(
      <VideoActions
        {...props}
        file={null}
        playback={{ videoRef, triggerResync, followState: 'following' }}
      />,
    )
    expect(screen.queryByRole('status')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(15000)
    })
    expect(screen.getByRole('status')).toHaveTextContent('若手机已有画面')
    act(() =>
      useAppStore.setState({
        currentUser: { ...guest, matchedRevision: 2, playbackStatus: 'ready' },
      }),
    )
    expect(screen.queryByRole('status')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
it('拖入链接不截获原生行为，视频文件仅在松手时打开一次', () => {
  const drop = vi.fn()
  render(
    <StageFrame onFileDrop={drop}>
      <input aria-label="链接" />
    </StageFrame>,
  )
  const field = screen.getByLabelText('链接')
  const url = { dataTransfer: { types: ['text/plain'], files: [] } }
  expect(fireEvent.dragOver(field, url)).toBe(true)
  expect(fireEvent.drop(field, url)).toBe(true)
  expect(drop).not.toHaveBeenCalled()
  const video = { dataTransfer: { types: ['Files'], files: [file] } }
  expect(fireEvent.dragOver(field, video)).toBe(false)
  expect(screen.getByText('松开核对影片')).toBeVisible()
  fireEvent.dragLeave(field)
  expect(screen.queryByText('松开核对影片')).toBeNull()
  fireEvent.drop(field, video)
  expect(drop).toHaveBeenCalledExactlyOnceWith(file)
})

it('处理上一部时不给可放下的反馈，弹层中的文件不会穿透到影片', () => {
  const drop = vi.fn()
  const stage = (busy: boolean) => (
    <StageFrame onFileDrop={drop} busy={busy}>
      <div>画面</div>
      <dialog open>确认</dialog>
      <div popover="manual">倍速</div>
    </StageFrame>
  )
  const { rerender } = render(stage(true))
  const video = {
    dataTransfer: { types: ['Files'], files: [file], dropEffect: 'copy' },
  }
  const frame = screen.getByText('画面')
  fireEvent.dragOver(frame, video)
  expect(screen.getByText('正在处理上一部影片')).toBeVisible()
  expect(video.dataTransfer.dropEffect).toBe('none')
  fireEvent.drop(frame, video)
  rerender(stage(false))
  for (const label of ['确认', '倍速']) {
    const overlay = screen.getByText(label)
    fireEvent.dragOver(overlay, video)
    expect(screen.queryByText('松开核对影片')).toBeNull()
    expect(fireEvent.drop(overlay, video)).toBe(false)
  }
  expect(drop).not.toHaveBeenCalled()
})
