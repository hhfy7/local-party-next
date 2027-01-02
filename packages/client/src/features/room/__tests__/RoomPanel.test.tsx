import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import {
  emptyMedia,
  type ChatMessage,
  type User,
  type RoomMedia,
} from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { RoomPanel } from '../RoomPanel'
import { memberPlayback, playableCount } from '../memberPlayback'

const me: User = {
  id: 'self',
  roomId: 'room',
  username: '放映员',
  alias: 'A',
  clientId: 'stable',
}
const guest: User = {
  id: 'guest',
  roomId: 'room',
  username: '来宾',
  alias: 'B',
  clientId: 'other',
}
const message: ChatMessage = {
  type: 'text',
  alias: 'A',
  id: 'one',
  username: '旧昵称',
  memberId: 'stable',
  timestamp: 1000,
  content: '上一条',
}
const socket = {
  id: me.id,
  connected: true,
  timeout: vi.fn().mockReturnThis(),
  emit: vi.fn(),
  emitWithAck: vi.fn(),
}

const resize = new WeakMap<Element, () => void>()

beforeEach(() => {
  vi.clearAllMocks()
  socket.id = me.id
  socket.connected = true
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private update: () => void) {}
      observe(el: Element) {
        resize.set(el, this.update)
      }
      disconnect() {}
    },
  )
  useAppStore.setState({
    socket: socket as unknown as AppState['socket'],
    currentUser: me,
    hostId: me.id,
    instanceId: 'one',
    users: [me, guest],
    connected: true,
    messages: [message],
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function panel() {
  const onTabChange = vi.fn()
  const view = render(<RoomPanel open tab="chat" onTabChange={onTabChange} />)
  const draft = screen.getByRole('textbox', { name: '聊天消息' })
  const send = screen.getByRole('button', { name: '发送消息' })
  const write = (value: string) =>
    fireEvent.change(draft, { target: { value } })
  return { draft, send, write, onTabChange, rerender: view.rerender }
}

it('同名时按本场编号辨认成员、移除对象和改名前的消息', () => {
  useAppStore.setState({
    users: [me, { ...guest, username: me.username }],
    messages: [{ ...message, alias: guest.alias, memberId: guest.clientId }],
  })
  const { rerender, onTabChange } = panel()
  expect(screen.getByText('旧昵称').parentElement).toHaveTextContent(
    '旧昵称 · B',
  )
  rerender(<RoomPanel tab="users" open onTabChange={onTabChange} />)
  const members = screen.getAllByRole('article', { name: me.username })
  expect(members[0]).toHaveTextContent('放映员 · A')
  expect(members[1]).toHaveTextContent('放映员 · B')
  fireEvent.click(screen.getByRole('button', { name: '移除成员 放映员' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent('放映员 · B')
  act(() =>
    useAppStore.setState({ removalLimits: { ipMinutes: 2, nameMinutes: 7 } }),
  )
  expect(dialog).toHaveTextContent('相同 IP 的新成员需等待 2 分钟')
  expect(dialog).toHaveTextContent('相同昵称的新成员需等待 7 分钟')
  act(() =>
    useAppStore.setState({ removalLimits: { ipMinutes: 0, nameMinutes: 0 } }),
  )
  expect(dialog).not.toHaveTextContent('需等待')
})

it('重连和切换面板后保留草稿和已有消息，按稳定身份辨认自己的旧昵称', () => {
  const { draft, send, write, onTabChange, rerender } = panel()
  const old = screen.getByText('上一条')
  expect(old.closest('[data-own]')).toHaveAttribute('data-own', 'true')
  write('未发出的草稿')
  fireEvent.click(screen.getByRole('button', { name: '成员 · 2' }))
  expect(onTabChange).toHaveBeenCalledWith('users')
  rerender(<RoomPanel tab="users" open={false} onTabChange={onTabChange} />)
  act(() => useAppStore.setState({ connected: false }))
  expect(send).toBeDisabled()
  act(() =>
    useAppStore.setState({
      connected: true,
      currentUser: { ...me, id: 'old' },
    }),
  )
  expect(send).toBeDisabled()
  act(() =>
    useAppStore.setState({
      currentUser: me,
      messages: [
        message,
        {
          ...message,
          id: 'other',
          memberId: guest.clientId,
          alias: guest.alias,
          username: '来宾曾用名',
          content: '下一条',
        },
      ],
    }),
  )
  expect(screen.getByRole('button', { name: /聊天.*新消息/ })).toBeEnabled()
  expect(screen.getByText('来宾曾用名')).toBeVisible()
  expect(screen.getByText('上一条')).toBe(old)
  expect(screen.getByRole('textbox', { name: '聊天消息' })).toBe(draft)
  expect(draft).toHaveValue('未发出的草稿')
  expect(send).toBeEnabled()
})

it('确认丢失保留草稿，原文重试使用相同 ID，成功后只清除已发内容', async () => {
  const { draft, send, write } = panel()
  socket.emitWithAck
    .mockRejectedValueOnce(new Error('失联'))
    .mockResolvedValueOnce({ success: true })
  write('你好')
  fireEvent.click(send)
  expect(await screen.findByRole('alert')).toHaveTextContent('草稿已保留')
  expect(draft).toHaveValue('你好')
  fireEvent.click(send)
  await waitFor(() => expect(draft).toHaveValue(''))
  expect(socket.emitWithAck.mock.calls[0]).toEqual([
    'send_message',
    { id: expect.stringMatching(/^[a-f0-9]{32}$/), content: '你好' },
  ])
  expect(socket.emitWithAck.mock.calls[1]).toEqual(
    socket.emitWithAck.mock.calls[0],
  )
})

it('改成仅发文字后使用新的请求 ID，原文和推荐意图不会混发', async () => {
  const { write, send } = panel()
  const text = '一起看 https://b23.tv/sample?share=private'
  write(text)
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  socket.emitWithAck
    .mockRejectedValueOnce(new Error('失联'))
    .mockResolvedValueOnce({ success: true })
  fireEvent.click(send)
  await screen.findByRole('alert')
  const [event, data] = socket.emitWithAck.mock.calls[0]!
  expect(event).toBe('send_message')
  expect(data).toEqual({
    id: expect.any(String),
    content: '一起看',
    recommendation: 'https://b23.tv/sample',
  })
  fireEvent.click(screen.getByRole('button', { name: '仅发文字' }))
  await act(async () => {
    fireEvent.click(send)
  })
  expect(socket.emitWithAck).toHaveBeenLastCalledWith('send_message', {
    id: expect.any(String),
    content: text,
  })
  expect(socket.emitWithAck.mock.calls[1]![1].id).not.toBe(data.id)
})

it('拼音组合与等待回执期间不重复提交，回执不会清空下一条草稿', async () => {
  const { draft, send, write } = panel()
  const form = draft.closest('form')
  if (!form) throw new Error('缺少输入表单')
  write('    ')
  expect(send).toBeDisabled()
  fireEvent.compositionStart(draft)
  write('你好')
  expect(fireEvent.keyDown(draft, { key: 'Enter' })).toBe(false)
  fireEvent.submit(form)
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  fireEvent.compositionEnd(draft)
  let complete: (result: { success: boolean }) => void = () => {}
  socket.emitWithAck.mockReturnValueOnce(
    new Promise(resolve => {
      complete = resolve
    }),
  )
  fireEvent.click(send)
  fireEvent.submit(form)
  expect(socket.emitWithAck).toHaveBeenCalledOnce()
  expect(send).toBeDisabled()
  write('下一句')
  await act(async () => complete({ success: true }))
  expect(send).toBeEnabled()
  expect(draft).toHaveValue('下一句')
})

it('窗口缩小时前先触发滚动，列表仍然跟随最新消息', () => {
  panel()
  const log = screen.getByRole('log')
  Object.defineProperties(log, {
    clientHeight: { value: 300, writable: true },
    scrollHeight: { value: 500 },
  })
  resize.get(log)!()
  log.scrollTop = 200
  Object.assign(log, { clientHeight: 100 })
  fireEvent.scroll(log)
  resize.get(log)!()
  expect(log.scrollTop).toBe(500)
})

it('短屏旧分享卡先收起，新邀请稍后读出暂存，仍跟随到操作区', () => {
  panel()
  const log = screen.getByRole('log')
  let top = 0
  let height = 300
  Object.defineProperties(log, {
    clientHeight: { value: 173 },
    scrollHeight: { get: () => height },
    scrollTop: {
      get: () => top,
      set: value => {
        top = Math.min(value, height - log.clientHeight)
      },
    },
  })
  resize.get(log)!()
  expect(top).toBe(127)
  // The old card shrinks before the browser lays out the new invitation.
  top = 0
  height = 242
  resize.get(log)!()
  height = 336
  fireEvent.scroll(log)
  resize.get(log)!()
  expect(top).toBe(163)
})

it('向上翻阅时新消息不强制滚到底部，重新接近底部后继续跟随', () => {
  panel()
  const log = screen.getByRole('log')
  Object.defineProperties(log, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 500 },
  })
  resize.get(log)!()
  log.scrollTop = 50
  fireEvent.scroll(log)
  act(() =>
    useAppStore.setState({
      messages: [
        message,
        {
          type: 'system',
          kind: 'host',
          username: guest.username,
          alias: guest.alias,
          id: 'sys',
          timestamp: 2000,
          content: '房主变更',
        },
      ],
    }),
  )
  expect(log.scrollTop).toBe(50)
  log.scrollTop = 380
  fireEvent.scroll(log)
  act(() => useAppStore.setState({ messages: [message] }))
  expect(log.scrollTop).toBe(500)
})

it('P1-08 成员临时暂停仍可播放，出错后撤销可播，未匹配独立显示', () => {
  const file = { fileName: 'video', fileHash: 'hash', fileSize: 123 }
  const host = { ...me, matchedRevision: 1, playbackStatus: 'ready' as const }
  const peer: User = {
    ...guest,
    matchedRevision: 1,
    playbackStatus: 'ready',
    followState: 'paused',
  }
  useAppStore.setState({
    media: { ...emptyMedia(1), source: { kind: 'file', file } },
    users: [host, peer],
  })
  panel()
  const list = within(screen.getByRole('group', { name: '房间成员' }))
  expect(list.getByText('2/2 可播放')).toBeVisible()
  expect(list.getByText('临时暂停')).toBeVisible()
  act(() =>
    useAppStore.setState({
      users: [host, { ...peer, playbackStatus: 'failed' }],
    }),
  )
  expect(list.getByText('1/2 可播放')).toBeVisible()
  expect(list.getByText('加载异常')).toBeVisible()
  act(() => useAppStore.setState({ users: [host, guest] }))
  expect(list.getByText('需要同一文件')).toBeVisible()
})

it('清聊仅由房主确认发出，等待房间广播才清空历史并保留草稿', () => {
  const { write, draft } = panel()
  write('草稿')
  fireEvent.click(screen.getByRole('button', { name: '清空聊天记录' }))
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(socket.emit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '清空聊天记录' }))
  fireEvent.click(screen.getByRole('button', { name: '确定' }))
  expect(socket.emit).toHaveBeenCalledWith('clear_chat_history')
  expect(screen.getByText('上一条')).toBeVisible()
  act(() => useAppStore.setState({ messages: [] }))
  expect(screen.getByText(/发 B 站、YouTube 链接推荐视频/)).toBeVisible()
  expect(draft).toHaveValue('草稿')
  act(() => useAppStore.setState({ messages: [message], hostId: guest.id }))
  expect(screen.queryByRole('button', { name: '清空聊天记录' })).toBeNull()
})

it.each([
  ['清空聊天记录', '确定'],
  ['移除成员 来宾', '确认移除'],
  ['移交房主给来宾', '确认移交'],
])('连续移交与归还后不能沿用「%s」的确认', (open, confirm) => {
  panel()
  fireEvent.click(screen.getByRole('button', { name: open }))
  expect(screen.getByRole('button', { name: confirm })).toBeEnabled()
  act(() => {
    useAppStore.setState({ hostId: guest.id })
    useAppStore.setState({ hostId: me.id })
  })
  expect(screen.queryByRole('button', { name: confirm })).toBeNull()
  expect(screen.getByRole('button', { name: open })).toBeEnabled()
  expect(socket.emit).not.toHaveBeenCalled()
  expect(socket.emitWithAck).not.toHaveBeenCalled()
})

it('清空聊天前断开连接，不能用新连接确认上一场的清聊', () => {
  panel()
  const trigger = screen.getByRole('button', { name: '清空聊天记录' })
  fireEvent.click(trigger)
  expect(screen.getByRole('dialog')).toBeVisible()
  act(() => useAppStore.setState({ connected: false }))
  expect(trigger).toBeDisabled()
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => useAppStore.setState({ connected: true, requestId: 'rejoin' }))
  expect(trigger).toBeEnabled()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(socket.emit).not.toHaveBeenCalled()
})

it('移除只针对当前目标，必须确认，拒绝时仍保留成员', async () => {
  socket.emitWithAck.mockResolvedValueOnce({
    success: false,
    error: '权限不足',
  })
  panel()
  const kick = () => {
    fireEvent.click(screen.getByRole('button', { name: '移除成员 来宾' }))
  }
  kick()
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  kick()
  fireEvent.click(screen.getByRole('button', { name: '确认移除' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('权限不足'))
  expect(socket.emitWithAck).toHaveBeenCalledWith('kick_user', {
    targetUserId: guest.id,
  })
  expect(screen.getByRole('article', { name: guest.username })).toBeVisible()
})

it('改名回执后随按钮挂载归还焦点，不等下一帧，也不打断已开始的聊天', async () => {
  const { draft } = panel()
  const edit = () => screen.getByRole('button', { name: /修改昵称/ })
  // A frame requested in the acknowledgement can run before React commits.
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  for (const keepTyping of [false, true]) {
    fireEvent.click(edit())
    const input = screen.getByRole('textbox', { name: '昵称' })
    fireEvent.change(input, { target: { value: '新昵称' } })
    socket.emitWithAck.mockResolvedValueOnce({ success: true })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存昵称' }))
      if (keepTyping) draft.focus()
    })
    expect(keepTyping ? draft : edit()).toHaveFocus()
  }
})

it('改名校验、连接中断、服务端拒绝与重试都不提前改写身份', async () => {
  panel()
  const row = screen.getByRole('article', { name: me.username })
  fireEvent.click(within(row).getByText(me.username))
  const input = within(row).getByLabelText('昵称')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(input).toHaveFocus()
  const save = screen.getByRole('button', { name: '保存昵称' })
  fireEvent.change(input, { target: { value: '  ' } })
  fireEvent.click(save)
  expect(screen.getByRole('alert')).toHaveTextContent('请输入昵称')
  socket.connected = false
  fireEvent.change(input, { target: { value: '  新昵称  ' } })
  fireEvent.click(save)
  expect(screen.getByRole('alert')).toHaveTextContent('连接已断开')
  socket.connected = true
  socket.emitWithAck
    .mockResolvedValueOnce({ success: false, error: '拒绝修改' })
    .mockResolvedValueOnce({ success: true })
  fireEvent.click(save)
  expect(await screen.findByRole('alert')).toHaveTextContent('拒绝修改')
  fireEvent.click(save)
  await waitFor(() => expect(input).not.toBeInTheDocument())
  expect(socket.emitWithAck).toHaveBeenLastCalledWith(
    'update_nickname',
    '新昵称',
  )
  expect(useAppStore.getState().currentUser?.username).toBe('放映员')
})

const host: User = { ...me, matchedRevision: 1, playbackStatus: 'ready' }
const peer: User = {
  ...guest,
  matchedRevision: 1,
  playbackStatus: 'ready',
  followState: 'waiting',
}
const playback = {
  revision: 1,
  state: 'waiting' as const,
  kind: 'waiting' as const,
  sampledAt: 0,
  timestamp: 5,
  sequence: 3,
  lastSeek: null,
  rate: 1,
}
const fileMedia: RoomMedia = {
  ...emptyMedia(1),
  source: {
    kind: 'file',
    file: { fileName: 'video', fileHash: 'hash', fileSize: 123 },
  },
  playback,
}

it('房主缓冲时只标一处缓冲，成员暂停和等待手动播放仍独立', () => {
  useAppStore.setState({ media: fileMedia, users: [host, peer] })
  panel()
  const list = within(screen.getByRole('group', { name: '房间成员' }))
  expect(list.getByText('2/2 可播放')).toBeVisible()
  expect(list.getAllByText('缓冲等待')).toHaveLength(1)
  expect(list.getByText('等待房主')).toBeVisible()
  act(() =>
    useAppStore.setState({ users: [host, { ...peer, followState: 'paused' }] }),
  )
  expect(list.getByText('临时暂停')).toBeVisible()
  act(() =>
    useAppStore.setState({
      users: [host, { ...peer, followState: 'blocked' }],
    }),
  )
  expect(list.getByText('等待手动播放')).toBeVisible()
  expect(list.getByText('2/2 可播放')).toBeVisible()
})

it('断线和重连未入房时不沿用上次的播放结果', () => {
  useAppStore.setState({
    media: fileMedia,
    users: [host, { ...peer, followState: 'following' }],
  })
  panel()
  const list = within(screen.getByRole('group', { name: '房间成员' }))
  expect(list.getByText('跟随房主')).toBeVisible()
  act(() => useAppStore.setState({ connected: false }))
  expect(list.getByText('连接中断')).toBeVisible()
  expect(list.getByText('状态待确认')).toBeVisible()
  expect(screen.queryByText(/2\s*\/\s*2 可播放/)).toBeNull()
  socket.id = 'new'
  act(() => useAppStore.setState({ connected: true }))
  expect(list.queryByText('跟随房主')).toBeNull()
  expect(playableCount(useAppStore.getState())).toBeNull()
  const rejoined = { ...host, id: socket.id }
  act(() =>
    useAppStore.setState({
      currentUser: rejoined,
      hostId: rejoined.id,
      users: [rejoined, { ...peer, followState: 'following' }],
    }),
  )
  expect(list.getByText('跟随房主')).toBeVisible()
  expect(list.getByText('2/2 可播放')).toBeVisible()
})

it.each([
  ['paused', 0, 'selected', 'waitingForHost'],
  ['paused', 4, 'roomPaused', 'waitingForHost'],
  ['playing', 5, 'playing', 'buffering'],
  ['waiting', 6, 'buffering', 'waitingForHost'],
  ['ended', 7, 'ended', 'ended'],
] as const)(
  '房间 %s 序号 %i，房主与等待中的成员分别显示 %s 和 %s',
  (state, sequence, hostStatus, peerStatus) => {
    const room = {
      ...useAppStore.getState(),
      media: { ...fileMedia, playback: { ...playback, state, sequence } },
    }
    expect(memberPlayback(host, room)).toBe(hostStatus)
    expect(memberPlayback(peer, room)).toBe(peerStatus)
  },
)

it('YouTube 授权、倍速不支持与可播放资格独立，换片后等待新状态', () => {
  const media: RoomMedia = {
    ...fileMedia,
    source: {
      kind: 'online',
      player: 'youtube',
      provider: { id: 'youtube', name: 'YouTube' },
      videoId: 'demo',
      title: '影片',
      part: { id: '1', label: '1', durationSeconds: 30 },
    },
  }
  const room = { ...useAppStore.getState(), media }
  const viewer: User = {
    ...guest,
    matchedRevision: 1,
    playbackStatus: 'loading',
  }
  expect(memberPlayback(viewer, room)).toBe('firstPlay')
  const blocked: User = { ...viewer, followState: 'blocked' }
  expect(memberPlayback(blocked, room)).toBe('blocked')
  expect(playableCount({ ...room, users: [host, blocked] })).toBe(1)
  const unsupported: User = { ...peer, followState: 'unsupportedRate' }
  expect(memberPlayback(unsupported, room)).toBe('unsupportedRate')
  expect(playableCount({ ...room, users: [host, unsupported] })).toBe(2)
  expect(memberPlayback({ ...blocked, playbackStatus: 'failed' }, room)).toBe(
    'failed',
  )
  const changed = { ...room, media: { ...media, revision: 2, playback: null } }
  for (const old of [
    blocked,
    unsupported,
    { ...peer, playbackStatus: 'failed' as const },
  ])
    expect(memberPlayback(old, changed)).toBe('unknown')
  expect(playableCount({ ...changed, users: [host, unsupported] })).toBe(0)
})

const playingMedia: RoomMedia = {
  ...fileMedia,
  playback: { ...playback, kind: 'play', state: 'playing' },
}
const blocked: User = { ...peer, followState: 'blocked' }
const mobileSummary = () =>
  within(document.querySelector<HTMLElement>('.panel-tabs')!)

it('双人只在聊天标签区展示对方异常，恢复后撤下且不打断输入', () => {
  useAppStore.setState({ media: playingMedia, users: [host, blocked] })
  const { draft, write, onTabChange, rerender } = panel()
  const mobile = mobileSummary()
  expect(mobile.getByRole('button', { name: /来宾待点击/ })).toBeVisible()
  expect(
    within(screen.getByRole('group', { name: '房间成员' })).queryByText(
      '来宾待点击',
    ),
  ).toBeNull()
  fireEvent.click(mobile.getByRole('button', { name: /来宾待点击/ }))
  expect(onTabChange).toHaveBeenCalledWith('users')
  rerender(<RoomPanel open tab="users" onTabChange={onTabChange} />)
  expect(mobile.getByText('2 / 2 可播放')).toBeVisible()
  rerender(<RoomPanel open tab="chat" onTabChange={onTabChange} />)
  write('未发送的草稿')
  draft.focus()
  act(() =>
    useAppStore.setState({ users: [host, { ...peer, followState: 'paused' }] }),
  )
  expect(mobile.getByText('2 / 2 可播放')).toBeVisible()
  expect(mobile.queryByText(/待点击/)).toBeNull()
  expect(draft).toHaveValue('未发送的草稿')
  expect(draft).toHaveFocus()
})

it('短暂缓冲不闪烁，持续缓冲按人计算，主动暂停、断线和切片后立即撤下', () => {
  vi.useFakeTimers()
  try {
    useAppStore.setState({ media: playingMedia, users: [host, peer] })
    panel()
    const mobile = mobileSummary()
    const tick = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms)
      })
    tick(700)
    expect(mobile.queryByText(/缓冲中/)).toBeNull()
    act(() =>
      useAppStore.setState({
        users: [host, { ...peer, followState: 'paused' }],
      }),
    )
    tick(2000)
    expect(mobile.queryByText(/缓冲中/)).toBeNull()
    act(() => useAppStore.setState({ users: [host, peer] }))
    tick(1000)
    const other = { ...peer, id: 'third', clientId: 'third' }
    act(() => useAppStore.setState({ users: [host, peer, other] }))
    tick(600)
    expect(mobile.getByText('1 人缓冲中')).toBeVisible()
    tick(1000)
    expect(mobile.getByText('2 人缓冲中')).toBeVisible()
    act(() => useAppStore.setState({ users: [host, peer] }))
    expect(mobile.getByText('来宾缓冲中')).toBeVisible()
    act(() => useAppStore.setState({ media: { ...playingMedia, revision: 2 } }))
    expect(mobile.queryByText(/缓冲中/)).toBeNull()
    act(() =>
      useAppStore.setState({ media: playingMedia, users: [host, blocked] }),
    )
    expect(mobile.getByText('来宾待点击')).toBeVisible()
    act(() => useAppStore.setState({ connected: false }))
    expect(mobile.queryByText(/待点击/)).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('跟随者只看到真正缓冲的房主，本机操作和其他等待房主的成员不重复提示', () => {
  vi.useFakeTimers()
  try {
    const leader = { ...peer }
    useAppStore.setState({
      hostId: leader.id,
      media: fileMedia,
      users: [
        { ...host, followState: 'blocked' },
        leader,
        { ...peer, id: 'third', clientId: 'third' },
      ],
    })
    panel()
    act(() => {
      vi.advanceTimersByTime(1600)
    })
    expect(mobileSummary().getByText('1 人缓冲中')).toBeVisible()
  } finally {
    vi.useRealTimers()
  }
})

it('长昵称退回人数，七人混合异常保留成员区可播放人数', () => {
  useAppStore.setState({
    media: playingMedia,
    users: [host, { ...blocked, username: '很长很长的昵称' }],
  })
  panel()
  const mobile = mobileSummary()
  expect(mobile.getByText('1 人待点击')).toBeVisible()
  const users = Array.from({ length: 5 }, (_, i) => ({
    ...peer,
    id: 'id' + i,
    clientId: 'client' + i,
    followState: 'paused' as const,
  }))
  act(() => useAppStore.setState({ users: [host, ...users, blocked] }))
  const list = within(screen.getByRole('group', { name: '房间成员' }))
  expect(list.getByText('1 人待点击')).toBeVisible()
  act(() =>
    useAppStore.setState({
      users: [
        host,
        ...users.slice(0, 4),
        { ...users[4]!, playbackStatus: 'failed' },
        blocked,
      ],
    }),
  )
  expect(mobile.getByText('2 人需关注')).toBeVisible()
  expect(list.getByText('2 人需关注')).toBeVisible()
  expect(list.getByText('6/7 可播放')).toBeVisible()
})

it('打开移交确认后换片，旧确认不可用于新片，重连的目标需重新选择', () => {
  useAppStore.setState({ instanceId: 'one' })
  panel()
  const row = within(screen.getByRole('article', { name: guest.username }))
  const trigger = row.getByRole('button', { name: '移交房主给来宾' })
  fireEvent.click(trigger)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.keyDown(row.getByRole('button', { name: '取消' }), {
    key: 'Escape',
  })
  expect(trigger).toHaveFocus()
  fireEvent.click(trigger)
  const submit = row.getByRole('button', { name: '确认移交' })
  expect(submit).toBeEnabled()
  act(() => useAppStore.setState({ media: emptyMedia(5) }))
  expect(submit).toBeDisabled()
  fireEvent.click(submit)
  act(() =>
    useAppStore.setState({ users: [me, { ...guest, id: 'replacement' }] }),
  )
  expect(screen.queryByRole('button', { name: '确认移交' })).toBeNull()
  expect(socket.emitWithAck).not.toHaveBeenCalled()
})

it('只能在一个成员行确认，移交提交后不能改选另一人或移除', async () => {
  const friend = {
    ...guest,
    id: 'second',
    clientId: 'other2',
    username: '小安',
  }
  useAppStore.setState({ users: [me, guest, friend] })
  panel()
  const transfer = (name: string) =>
    screen.getByRole('button', { name: '移交房主给' + name })
  fireEvent.click(transfer(guest.username))
  fireEvent.click(transfer(friend.username))
  expect(screen.getAllByRole('button', { name: '确认移交' })).toHaveLength(1)
  let reply!: () => void
  socket.emitWithAck.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        reply = () => resolve({ success: true })
      }),
  )
  fireEvent.click(screen.getByRole('button', { name: '确认移交' }))
  expect(transfer(guest.username)).toBeDisabled()
  expect(screen.getByRole('button', { name: '移除成员 来宾' })).toBeDisabled()
  expect(socket.emitWithAck).toHaveBeenCalledExactlyOnceWith(
    'transfer_host',
    expect.objectContaining({ targetUserId: friend.id }),
  )
  await act(async () => reply())
  expect(transfer(guest.username)).toBeEnabled()
})

it('只在确认身份后把房主排到第一位，归还时不复用旧确认或重建成员', () => {
  panel()
  const list = within(screen.getByRole('group', { name: '房间成员' }))
  const rows = () => list.getAllByRole('article')
  const [original, next] = rows()
  fireEvent.click(screen.getByRole('button', { name: '移交房主给来宾' }))
  expect(rows()[0]).toBe(original)
  act(() => useAppStore.setState({ hostId: guest.id }))
  expect(rows()[0]).toBe(next)
  expect(rows()[1]).toBe(original)
  act(() => useAppStore.setState({ hostId: me.id }))
  expect(rows()[0]).toBe(original)
  expect(screen.queryByRole('button', { name: '确认移交' })).toBeNull()
})

it('到场时没有看聊天，或中途切走，切回不会补上上一轮迎客提示', () => {
  const guests = [guest]
  const view = (tab: 'chat' | 'users', arrivals: User[]) => (
    <RoomPanel open tab={tab} arrivals={arrivals} onTabChange={vi.fn()} />
  )
  const { container, rerender } = render(view('users', []))
  const banner = () => container.querySelector('.panel-arrival')
  rerender(view('users', guests))
  rerender(view('chat', guests))
  expect(banner()).toBeNull()
  const fresh = [
    { ...guest, id: 'third', alias: 'C', clientId: 'third', username: '小星' },
  ]
  rerender(view('chat', fresh))
  expect(banner()).toHaveTextContent('小星来了')
  rerender(view('users', fresh))
  rerender(view('chat', fresh))
  expect(banner()).toBeNull()
})

it('持续追赶给房主和本人显示粗略差距，其他成员只见状态，等待房主与缺数据分开', () => {
  const late: User = {
    ...peer,
    followState: 'following',
    followDetail: { kind: 'behind', seconds: 10 },
  }
  useAppStore.setState({
    media: { ...fileMedia, playback: { ...playback, state: 'playing' } },
    users: [host, late],
  })
  panel()
  const list = within(screen.getByRole('group', { name: '房间成员' }))
  expect(list.getByText('约慢 10 秒 · 追赶中')).toBeVisible()
  act(() => useAppStore.setState({ hostId: 'another' }))
  expect(list.getByText('追赶中')).toBeVisible()
  expect(list.queryByText(/约慢/)).toBeNull()
  socket.id = late.id
  act(() => useAppStore.setState({ currentUser: late, hostId: host.id }))
  expect(list.getByText('约慢 10 秒 · 追赶中')).toBeVisible()
  act(() =>
    useAppStore.setState({
      media: fileMedia,
      users: [host, { ...peer, followDetail: { kind: 'buffering' } }],
    }),
  )
  expect(list.getAllByText('缓冲等待')).toHaveLength(2)
  act(() =>
    useAppStore.setState({
      users: [host, { ...peer, followDetail: { kind: 'waitingForHost' } }],
    }),
  )
  expect(list.getByText('等待房主')).toBeVisible()
  act(() =>
    useAppStore.setState({
      users: [host, { ...peer, followDetail: { kind: 'checking' } }],
    }),
  )
  expect(list.getByText('状态待确认')).toBeVisible()
})

it('输入法组合中按回车或 Esc 不提交也不关闭改名，超时保留草稿，取消不改身份', async () => {
  panel()
  fireEvent.click(screen.getByRole('button', { name: /修改昵称/ }))
  const input = screen.getByLabelText('昵称')
  const form = screen.getByRole('form', { name: '修改昵称' })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'bo' } })
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
  fireEvent.submit(form)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(input).toHaveFocus()
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  fireEvent.compositionEnd(input)
  fireEvent.change(input, { target: { value: '波' } })
  socket.emitWithAck.mockRejectedValueOnce(new Error('timeout'))
  fireEvent.submit(form)
  fireEvent.submit(form)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(input).toHaveAttribute('readonly')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '无法确认昵称已更新',
  )
  expect(input).toHaveValue('波')
  expect(socket.emitWithAck.mock.calls).toEqual([['update_nickname', '波']])
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(input).not.toBeInTheDocument()
  expect(useAppStore.getState().currentUser?.username).toBe(me.username)
})

it('只允许从聊天底部明确上拉放大，翻历史、横滑、多指和取消都保持原布局', () => {
  const { draft, write } = panel()
  write('没发完')
  const log = screen.getByRole('log')
  const toggle = screen.getByRole('button', { name: '放大聊天区' })
  Object.defineProperty(toggle, 'offsetWidth', { value: 50 })
  Object.defineProperties(log, {
    scrollHeight: { value: 500 },
    clientHeight: { value: 200 },
  })
  const swipe = (target: HTMLElement, dy: number, dx = 0, cancel = false) => {
    fireEvent.touchStart(target, { touches: [{ clientX: 100, clientY: 150 }] })
    const point = { clientX: 100 + dx, clientY: 150 + dy }
    fireEvent.touchMove(target, { touches: [point] })
    if (cancel) fireEvent.touchCancel(target)
    fireEvent.touchEnd(target, { touches: [], changedTouches: [point] })
  }
  log.scrollTop = 290
  swipe(log, -70)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  log.scrollTop = 300
  swipe(log, -70, 80)
  swipe(log, -35)
  swipe(log, -80, 0, true)
  swipe(draft, -80)
  fireEvent.touchStart(log, {
    touches: [
      { clientY: 100, clientX: 0 },
      { clientY: 110, clientX: 0 },
    ],
  })
  fireEvent.touchEnd(log, {
    touches: [],
    changedTouches: [{ clientY: 0, clientX: 0 }],
  })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  swipe(log, -36)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  swipe(log, 60)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  swipe(toggle, 36)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(draft).toHaveValue('没发完')
})

it('移交前目标必须已入房可播，播放中变为缓冲就禁用，恢复后只提交核对过的身份和版本', async () => {
  const ready: User = { ...peer, followState: 'following' }
  useAppStore.setState({
    media: playingMedia,
    users: [host, { ...ready, awaitingReceipt: true }],
  })
  render(<RoomPanel open queued={2} tab="users" onTabChange={vi.fn()} />)
  const transfer = screen.getByRole('button', { name: '移交房主给来宾' })
  expect(transfer).toBeDisabled()
  act(() => useAppStore.setState({ users: [host, ready] }))
  fireEvent.click(transfer)
  const confirm = screen.getByRole('button', { name: '确认移交' })
  expect(screen.getByText(/暂停在当前进度/)).toBeVisible()
  expect(screen.getByText(/2 项待播将清空/)).toBeVisible()
  act(() => useAppStore.setState({ users: [host, peer] }))
  expect(confirm).toBeDisabled()
  fireEvent.click(confirm)
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  act(() => useAppStore.setState({ media: fileMedia }))
  expect(screen.getByText(/影片会停在.*05/)).toBeVisible()
  expect(confirm).toBeEnabled()
  socket.emitWithAck.mockResolvedValueOnce({ success: true })
  await act(async () => {
    fireEvent.click(confirm)
  })
  expect(socket.emitWithAck).toHaveBeenCalledExactlyOnceWith('transfer_host', {
    instanceId: 'one',
    revision: 1,
    targetUserId: peer.id,
    targetClientId: peer.clientId,
    targetName: peer.username,
  })
  expect(useAppStore.getState().hostId).toBe(me.id)
})

it('移除成员收到成功回执时不提前改写成员列表，等待离开广播', async () => {
  socket.emitWithAck.mockResolvedValueOnce({ success: true })
  panel()
  fireEvent.click(screen.getByRole('button', { name: '移除成员 来宾' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '确认移除' }))
  })
  expect(toast.success).toHaveBeenCalledWith('已移除')
  expect(screen.getByRole('article', { name: guest.username })).toBeVisible()
  act(() => useAppStore.setState({ users: [me] }))
  expect(screen.queryByRole('article', { name: guest.username })).toBeNull()
})
