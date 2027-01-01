import { act, renderHook } from '@testing-library/react'
import { assert, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/stores/useAppStore'
import {
  emptyMedia,
  type ShareMessage,
  type ServerToClientEvents,
} from '@local-party/shared'
import { useP2PManager } from '../useP2PManager'
import { FileReceiver } from '../FileReceiver'

const { socket, listeners } = vi.hoisted(() => {
  type Listener = (...args: never[]) => void
  const listeners = new Map<string, Set<Listener>>()
  const socket = {
    id: 'guest-socket',
    connected: true,
    active: true,
    emit: vi.fn(),
    on(name: string, fn: Listener) {
      const set = listeners.get(name) ?? new Set<Listener>()
      set.add(fn)
      listeners.set(name, set)
      return socket
    },
    off(name: string, fn: Listener) {
      listeners.get(name)?.delete(fn)
      return socket
    },
  }
  return { socket, listeners }
})

vi.mock('socket.io-client', () => ({ io: () => socket }))

const file = {
  name: 'movie.mp4',
  size: 5,
  type: 'video/mp4',
  sha256: '5994471abb01112afcc18159f6cc74b4f511b99806da59b3caf5a9c173cacfc5',
}
const user = {
  id: socket.id,
  username: '成员',
  alias: 'B',
  clientId: 'guest',
  roomId: 'AAAAA',
}
const message: ShareMessage = {
  id: 'card1',
  type: 'share',
  senderAlias: 'A',
  recipientAlias: 'B',
  transferId: 't1',
  revision: 3,
  content: file.name,
  sender: '房主',
  recipient: user.username,
  recipientClientId: user.clientId,
  size: file.size,
  position: 0,
  timestamp: 0,
  state: { status: 'offered' },
}

function event<Key extends keyof ServerToClientEvents>(
  name: Key,
  ...args: Parameters<ServerToClientEvents[Key]>
) {
  act(() => {
    for (const fn of listeners.get(name) ?? []) fn(...(args as never[]))
  })
}

function mount(onReceived = vi.fn(), counter = () => 1) {
  return renderHook(() => useP2PManager(onReceived, null, counter), {
    reactStrictMode: true,
  })
}
beforeEach(() => {
  listeners.clear()
  socket.emit.mockClear()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.getState().connect()
  useAppStore.setState({
    currentUser: user,
    roomId: user.roomId,
    connected: true,
    hostId: 'other',
    media: {
      ...emptyMedia(3),
      source: {
        kind: 'file',
        file: {
          fileName: file.name,
          fileSize: file.size,
          fileHash: file.sha256,
        },
      },
    },
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('P1-03 先收到定向邀请，清聊后挂载，重复事件仍只产生一次操作权', async () => {
  event('receive_message', message)
  event('receive_transfer_offer', 't1', file, 3)
  event('chat_cleared')
  const hook = mount()
  const p2p = hook.result.current
  await vi.waitFor(() =>
    expect(p2p.viewStore.getState().views).toMatchObject([
      { id: 't1', phase: 'invited' },
    ]),
  )
  event('receive_transfer_offer', 't1', file, 3)
  expect(p2p.viewStore.getState().views).toHaveLength(1)
  expect(socket.emit).not.toHaveBeenCalledWith(
    'end_transfer',
    't1',
    expect.anything(),
  )
  p2p.actions.rejectTransfer('t1')
  p2p.actions.rejectTransfer('t1')
  expect(socket.emit).toHaveBeenCalledExactlyOnceWith('end_transfer', 't1', {
    status: 'rejected',
  })
  event('receive_message', { ...message, state: { status: 'rejected' } })
  event('transfer_ended', 't1', { status: 'rejected' })
  event('receive_message', message)
  event('receive_transfer_offer', 't1', file, 3)
  expect(p2p.actions.hasActive()).toBe(false)
  expect(useAppStore.getState().messages).toMatchObject([
    { state: { status: 'rejected' } },
  ])
  hook.unmount()
})

it.each(['历史', '已取消', '过期版本', '他人', '非本机连接'])(
  'P1-03 %s 不得获得接收操作',
  async reason => {
    event(
      'receive_message',
      reason === '他人' ? { ...message, recipientClientId: 'other' } : message,
    )
    if (reason !== '历史') event('receive_transfer_offer', 't1', file, 3)
    if (reason === '已取消')
      event('transfer_ended', 't1', { status: 'cancelled' })
    if (reason === '过期版本') event('media_updated', emptyMedia(4))
    if (reason === '非本机连接')
      useAppStore.setState({ currentUser: { ...user, id: 'new' } })
    const hook = mount()
    await Promise.resolve()
    expect(hook.result.current.actions.hasActive()).toBe(false)
    hook.unmount()
  },
)

it('P1-03 在实时卡片之后接受邀请，断线时只终止一次且不缓发接受', async () => {
  const hook = mount()
  const p2p = hook.result.current
  event('receive_transfer_offer', 't1', file, 3)
  event('receive_message', message)
  await vi.waitFor(() => expect(p2p.actions.hasActive()).toBe(true))
  const accepting = p2p.actions.acceptTransfer('t1')
  act(() => {
    for (const fn of listeners.get('disconnect') ?? []) fn()
  })
  await accepting
  expect(p2p.actions.hasActive()).toBe(false)
  expect(socket.emit).not.toHaveBeenCalledWith('accept_transfer', 't1')
  hook.unmount()
})

it('P1-03 同次渲染里先换片再邀请，只取消旧版并保留刚到的新邀请', async () => {
  const hook = mount()
  event('receive_message', message)
  event('receive_transfer_offer', 't1', file, 3)
  expect(hook.result.current.actions.hasActive()).toBe(true)
  const next = { ...message, id: 'card2', transferId: 't2', revision: 4 }
  const media = { ...useAppStore.getState().media, revision: 4 }
  act(() => {
    event('media_updated', media)
    event('receive_message', next)
    event('receive_transfer_offer', 't2', file, 4)
  })
  const p2p = hook.result.current
  expect(socket.emit).toHaveBeenCalledExactlyOnceWith('end_transfer', 't1', {
    status: 'cancelled',
  })
  event('transfer_ended', 't1', { status: 'cancelled' })
  await p2p.actions.acceptTransfer('t1')
  expect(socket.emit).toHaveBeenCalledOnce()
  await p2p.actions.acceptTransfer('t2')
  expect(socket.emit).toHaveBeenLastCalledWith('accept_transfer', 't2')
  event('transfer_ended', 't2', { status: 'cancelled' })
  expect(p2p.actions.hasActive()).toBe(false)
  hook.unmount()
})

it.each(['超时回调先到', '接受先到'])(
  '两分钟无人接受时邀请失效，%s也不能恢复它',
  async order => {
    vi.useFakeTimers()
    const hook = mount()
    const { actions, viewStore } = hook.result.current
    event('receive_message', message)
    event('receive_transfer_offer', 't1', file, 3)
    vi.advanceTimersByTime(119_999)
    expect(viewStore.getState().views[0]?.phase).toBe('invited')
    expect(socket.emit).not.toHaveBeenCalled()
    if (order === '超时回调先到') vi.advanceTimersByTime(1)
    const clock = vi.spyOn(performance, 'now').mockReturnValue(120_000)
    try {
      await actions.acceptTransfer('t1')
    } finally {
      clock.mockRestore()
    }
    event('transfer_queued', 't1')
    event('transfer_accepted', 't1')
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'end_transfer',
      't1',
      expect.objectContaining({ status: 'failed', reason: '分享邀请已超时' }),
    )
    const failed = { status: 'failed' as const, reason: '邀请过期' }
    event('transfer_ended', 't1', failed)
    expect(actions.hasActive()).toBe(false)
    expect(viewStore.getState().views[0]?.phase).toBe('failed')
    event('receive_message', { ...message, state: failed })
    expect(viewStore.getState().views).toEqual([])
    hook.unmount()
  },
)

function fakePeer() {
  class Channel {
    readyState = 'open'
    close = vi.fn()
    send = vi.fn()
    onclose?: () => void
    onmessage?: (event: { data: ArrayBuffer | string }) => void
  }
  class Peer {
    close = vi.fn()
    ondatachannel?: (event: { channel: Channel }) => void
  }
  const peer = new Peer()
  vi.stubGlobal(
    'RTCPeerConnection',
    vi.fn(function () {
      return peer
    }),
  )
  return { peer, channel: new Channel() }
}

it('接收者选择通道后申请常亮，原卡记录状态，换片释放', async () => {
  const release = vi.fn()
  const request = vi.fn(async () =>
    Object.assign(new EventTarget(), { release, released: false }),
  )
  vi.stubGlobal('navigator', { wakeLock: { request } })
  const { peer, channel } = fakePeer()
  const hook = mount()
  const { actions, viewStore } = hook.result.current
  event('receive_message', message)
  event('receive_transfer_offer', 't1', file, 3)
  await actions.acceptTransfer('t1')
  event('transfer_queued', 't1')
  event('transfer_accepted', 't1')
  peer.ondatachannel?.({ channel })
  expect(request).not.toHaveBeenCalled()
  channel.onmessage?.({ data: 'select' })
  await vi.waitFor(() =>
    expect(viewStore.getState().views[0]?.wakeLock).toBe('已生效'),
  )
  expect(request).toHaveBeenCalledExactlyOnceWith('screen')
  event('media_updated', emptyMedia(4))
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
  expect(viewStore.getState().views[0]?.wakeLock).toBe('传输期间曾生效')
  expect(JSON.stringify(socket.emit.mock.calls)).not.toContain('wakeLock')
  hook.unmount()
})

it.each(['通道关闭', '主动取消'])(
  '断线期间%s，重入后不重建通道，并将真实结果告知对方',
  async action => {
    const { peer, channel } = fakePeer()
    const hook = mount()
    const { actions, viewStore } = hook.result.current
    event('receive_message', message)
    event('receive_transfer_offer', 't1', file, 3)
    await actions.acceptTransfer('t1')
    event('transfer_queued', 't1')
    event('transfer_accepted', 't1')
    peer.ondatachannel?.({ channel })
    channel.onmessage?.({ data: 'select' })
    channel.onmessage?.({ data: Uint8Array.of(49).buffer })
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledWith('1'))
    socket.emit.mockClear()
    act(() => {
      for (const fn of listeners.get('disconnect') ?? []) fn()
    })
    if (action === '主动取消') actions.cancelTransfer('t1')
    else {
      channel.readyState = 'closed'
      channel.onclose?.()
      expect(viewStore.getState().views[0]?.localDetails).toContain(
        '文件通道关闭',
      )
    }
    expect(actions.hasActive()).toBe(false)
    expect(socket.emit).not.toHaveBeenCalled()
    event('transfer_rejoined', 't1', 'new-host')
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'end_transfer',
      't1',
      action === '主动取消'
        ? { status: 'cancelled' }
        : expect.objectContaining({
            status: 'failed',
            failure: 'disconnected',
            reason: expect.stringContaining('重新分享'),
          }),
    )
    expect(JSON.stringify(socket.emit.mock.calls)).not.toContain('写入耗时')
    hook.unmount()
  },
)

it('重入通知到达时本机已超时但回调尚未执行，仍要通知房间释放槽位', async () => {
  vi.useFakeTimers()
  const { peer, channel } = fakePeer()
  const hook = mount()
  const { actions } = hook.result.current
  event('receive_message', message)
  event('receive_transfer_offer', 't1', file, 3)
  await actions.acceptTransfer('t1')
  event('transfer_queued', 't1')
  event('transfer_accepted', 't1')
  peer.ondatachannel?.({ channel })
  channel.onmessage?.({ data: 'select' })
  socket.emit.mockClear()
  act(() => {
    for (const fn of listeners.get('disconnect') ?? []) fn()
  })
  const clock = vi
    .spyOn(performance, 'now')
    .mockReturnValue(performance.now() + 8000)
  try {
    event('transfer_rejoined', 't1', 'new-host')
  } finally {
    clock.mockRestore()
  }
  vi.advanceTimersByTime(9000)
  expect(actions.hasActive()).toBe(false)
  expect(peer.close).toHaveBeenCalledOnce()
  expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
    'end_transfer',
    't1',
    expect.objectContaining({ status: 'failed', failure: 'disconnected' }),
  )
  hook.unmount()
})

it.each(['原成员', '其他成员', '同号新场次'])(
  '收尾时连接断开，重入身份为%s，只有原成员在原场次可以接管文件',
  async identity => {
    vi.useFakeTimers()
    useAppStore.setState({ instanceId: 'first', requestId: 'old' })
    const { peer, channel } = fakePeer()
    const received = vi.fn()
    const hook = mount(received)
    try {
      const { actions } = hook.result.current
      event('receive_message', message)
      event('receive_transfer_offer', 't1', file, 3)
      await actions.acceptTransfer('t1')
      event('transfer_queued', 't1')
      event('transfer_accepted', 't1')
      peer.ondatachannel?.({ channel })
      channel.onmessage?.({ data: 'select' })
      channel.onmessage?.({ data: Uint8Array.of(49, 50).buffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(channel.send).toHaveBeenCalledWith('2')
      socket.connected = false
      act(() => {
        for (const fn of listeners.get('disconnect') ?? []) fn()
      })
      channel.onmessage?.({ data: Uint8Array.of(51, 52, 53).buffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(socket.emit).not.toHaveBeenCalledWith(
        'end_transfer',
        't1',
        expect.anything(),
      )
      expect(received).not.toHaveBeenCalled()
      socket.connected = true
      socket.id = 'new-socket'
      act(() =>
        useAppStore.setState({
          connected: true,
          requestId: 'new',
          instanceId: identity === '同号新场次' ? 'second' : 'first',
          currentUser: {
            ...user,
            id: socket.id,
            clientId: identity === '其他成员' ? 'someone' : user.clientId,
          },
        }),
      )
      event('transfer_rejoined', 't1', 'host')
      const status = identity === '原成员' ? 'completed' : 'cancelled'
      expect(
        socket.emit.mock.calls.filter(([event]) => event === 'end_transfer'),
      ).toEqual([['end_transfer', 't1', { status }]])
      expect(received).not.toHaveBeenCalled()
      event('transfer_ended', 't1', { status })
      expect(actions.hasActive()).toBe(false)
      if (identity === '原成员') {
        expect(received).toHaveBeenCalledOnce()
        const video = received.mock.calls[0]?.[0]
        expect(video.identity).toMatchObject({
          fileSize: 5,
          fileHash: file.sha256,
        })
        await video.release()
      } else expect(received).not.toHaveBeenCalled()
    } finally {
      hook.unmount()
      socket.id = user.id
      socket.connected = true
    }
  },
)

it.each(['原片', '已换片'])(
  '房间确认时本地为%s，仅当前播放器接管文件，失效结果立即释放',
  async source => {
    const { peer, channel } = fakePeer()
    const append = vi.spyOn(FileReceiver.prototype, 'append')
    let generation = 1
    const received = vi.fn()
    const hook = mount(received, () => generation)
    const { actions } = hook.result.current
    event('receive_message', message)
    event('receive_transfer_offer', 't1', file, 3)
    await actions.acceptTransfer('t1')
    event('transfer_queued', 't1')
    event('transfer_accepted', 't1')
    peer.ondatachannel?.({ channel })
    channel.onmessage?.({ data: 'select' })
    channel.onmessage?.({ data: Uint8Array.of(49, 50, 51, 52, 53).buffer })
    await vi.waitFor(() =>
      expect(socket.emit).toHaveBeenCalledWith('end_transfer', 't1', {
        status: 'completed',
      }),
    )
    expect(received).not.toHaveBeenCalled()
    const result = append.mock.results[0]
    assert.isDefined(result)
    const video = await result.value
    const release = vi.spyOn(video, 'release')
    if (source === '已换片') generation++
    event('transfer_ended', 't1', { status: 'completed' })
    event('transfer_ended', 't1', { status: 'completed' })
    expect(actions.hasActive()).toBe(false)
    if (source === '已换片') {
      expect(received).not.toHaveBeenCalled()
      expect(release).toHaveBeenCalledOnce()
    } else {
      expect(received).toHaveBeenCalledExactlyOnceWith(video)
      expect(release).not.toHaveBeenCalled()
      await video.release()
    }
    event('receive_message', { ...message, state: { status: 'completed' } })
    const { viewStore } = hook.result.current
    expect(viewStore.getState().views[0]?.localDetails).toContain('接收端')
    expect(JSON.stringify(socket.emit.mock.calls)).not.toContain('写入耗时')
    event('chat_cleared')
    expect(viewStore.getState().views).toEqual([])
    hook.unmount()
  },
)

const hostRoom = {
  hostId: user.id,
  requestId: 'initial',
  instanceId: 'instance',
}

it.each([{ requestId: 'next' }, { instanceId: 'next' }])(
  '同一连接重新入房 %j 后不能使用旧的邀请提交操作',
  change => {
    const guest = {
      ...user,
      id: 'peer',
      alias: 'B',
      clientId: 'other',
      username: '小林',
    }
    useAppStore.setState({ ...hostRoom, users: [user, guest] })
    const source = new File(['12345'], 'movie.mp4')
    const hook = mount()
    const previous = hook.result.current.actions.shareFile
    act(() => useAppStore.setState(change))
    previous(source, [guest.id])
    expect(socket.emit).not.toHaveBeenCalled()
    hook.result.current.actions.shareFile(source, [guest.id])
    expect(socket.emit).toHaveBeenCalledOnce()
    hook.unmount()
  },
)

it('快捷操作在提交时复核目标、人数、邀请、版本与权限，连点只发一个邀请', () => {
  const guest = {
    ...user,
    id: 'peer',
    alias: 'B',
    clientId: 'other',
    username: '小林',
  }
  const extra = { ...guest, id: 'third', alias: 'C', clientId: '3' }
  const members = [user, guest]
  useAppStore.setState({ ...hostRoom, users: members })
  const source = new File(['12345'], 'movie.mp4')
  const hook = mount()
  const { shareFile } = hook.result.current.actions
  const quick = () => shareFile(source, guest)
  for (const users of [
    [user, guest, extra],
    [user, extra],
    [user, { ...guest, username: '改了名' }],
    [user, { ...guest, awaitingReceipt: true as const }],
    [user, { ...guest, matchedRevision: 3 }],
  ]) {
    act(() => useAppStore.setState({ users }))
    quick()
  }
  act(() =>
    useAppStore.setState({
      users: members,
      messages: [{ ...message, recipientClientId: guest.clientId }],
    }),
  )
  quick()
  act(() => useAppStore.setState({ messages: [], hostId: guest.id }))
  quick()
  const { media } = useAppStore.getState()
  act(() =>
    useAppStore.setState({ hostId: user.id, media: { ...media, revision: 4 } }),
  )
  quick()
  expect(socket.emit).not.toHaveBeenCalled()
  const send = hook.result.current.actions.shareFile
  send(source, guest)
  send(source, guest)
  expect(socket.emit).toHaveBeenCalledOnce()
  expect(socket.emit.mock.calls[0]?.[3]).toMatchObject([
    {
      receiverId: guest.id,
      quick: { username: guest.username, clientId: guest.clientId },
    },
  ])
  hook.unmount()
})

it('A4 房主按成员匹配状态独立分批，重复邀请和旧批次回执不影响其他会话', () => {
  const peers = ['a', 'b', 'c', 'd'].map(id => ({
    ...user,
    id,
    clientId: id,
    matchedRevision: id === 'd' ? 3 : undefined,
  }))
  useAppStore.setState({ ...hostRoom, users: [user, ...peers] })
  const source = new File(['12345'], 'renamed.mp4', { type: file.type })
  const hook = mount()
  const { actions, viewStore } = hook.result.current
  for (const recipients of [[], ['a', 'b', 'c'], ['d'], ['unknown']])
    actions.shareFile(source, recipients)
  actions.shareFile(null, ['a'])
  actions.shareFile(new File(['1'], 'other'), ['a'])
  expect(socket.emit).not.toHaveBeenCalled()
  actions.shareFile(source, ['a', 'b'])
  actions.shareFile(source, ['b'])
  actions.shareFile(source, ['c'])
  expect(socket.emit).toHaveBeenCalledTimes(2)
  const [first, second] = socket.emit.mock.calls
  assert.isDefined(first)
  assert.isDefined(second)
  expect(first.slice(0, 3)).toEqual(['send_transfer_offer', file, 3])
  expect(first[3]).toHaveLength(2)
  expect(second[3]).toHaveLength(1)
  const target = second[3][0]
  assert.isDefined(target)
  const id = target.id
  first[4]({ success: false, code: 'busy', error: '邀请失效' })
  second[4]({ success: true })
  expect(viewStore.getState().views).toMatchObject([{ id, phase: 'waiting' }])
  event('transfer_queued', id)
  expect(viewStore.getState().views[0]?.phase).toBe('queued')
  actions.cancelTransfer(id)
  event('transfer_ended', id, { status: 'cancelled' })
  event('transfer_accepted', id)
  event('transfer_queued', id)
  expect(viewStore.getState().views).toEqual([])
  expect(actions.hasActive()).toBe(false)
  hook.unmount()
})

it('A4 仅接收者准备存储后接受；媒体撤销取消后，旧事件不能重复授权', async () => {
  const hook = mount()
  const { actions } = hook.result.current
  actions.shareFile(new File(['12345'], 'movie.mp4'), ['guest'])
  expect(socket.emit).not.toHaveBeenCalled()
  event('receive_message', message)
  event('receive_transfer_offer', 't1', { ...file, sha256: 'b'.repeat(64) }, 3)
  expect(actions.hasActive()).toBe(false)
  event('receive_transfer_offer', 't1', file, 3)
  await actions.acceptTransfer('t1')
  expect(socket.emit).toHaveBeenCalledExactlyOnceWith('accept_transfer', 't1')
  event('transfer_queued', 't1')
  event('media_updated', emptyMedia(4))
  expect(socket.emit).toHaveBeenCalledWith('end_transfer', 't1', {
    status: 'cancelled',
  })
  event('receive_transfer_offer', 't1', file, 3)
  event('transfer_ended', 't1', { status: 'completed' })
  expect(actions.hasActive()).toBe(false)
  hook.unmount()
})

it('P1-03 迟到的其他接收者或旧版通知不能替换尚未挂载的有效邀请', async () => {
  event('receive_message', message)
  event('receive_transfer_offer', 't1', file, 3)
  event('receive_message', {
    ...message,
    id: 'another',
    transferId: 't2',
    recipientClientId: 'another',
  })
  event('receive_transfer_offer', 't2', file, 3)
  event('receive_transfer_offer', 't3', file, 2)
  const hook = mount()
  await Promise.resolve()
  expect(hook.result.current.viewStore.getState().views).toMatchObject([
    { id: 't1', phase: 'invited' },
  ])
  hook.unmount()
})

it.each(['完整', '回读失败', '回读短缺'])(
  '写入器关闭期间断线，重入先结束服务端任务，迟到的本机结果单独结算（%s）',
  async outcome => {
    let finishClose!: () => void
    const closing = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finishClose = resolve
        }),
    )
    vi.stubGlobal('showSaveFilePicker', async () => ({
      createWritable: async () => ({
        write: vi.fn(),
        truncate: vi.fn(),
        abort: vi.fn(),
        close: closing,
      }),
      getFile: async () => {
        if (outcome === '回读失败')
          throw new DOMException('Denied', 'NotAllowedError')
        return new File([outcome === '完整' ? '12345' : '1234'], 'saved.mp4')
      },
    }))
    const { peer, channel } = fakePeer()
    const received = vi.fn()
    const hook = mount(received)
    const { actions, viewStore } = hook.result.current
    event('receive_message', message)
    event('receive_transfer_offer', 't1', file, 3)
    await actions.acceptTransfer('t1', true)
    event('transfer_queued', 't1')
    event('transfer_accepted', 't1')
    peer.ondatachannel?.({ channel })
    channel.onmessage?.({ data: 'select' })
    channel.onmessage?.({ data: Uint8Array.of(49, 50, 51, 52, 53).buffer })
    await vi.waitFor(() => expect(closing).toHaveBeenCalledOnce())
    act(() => {
      for (const fn of listeners.get('disconnect') ?? []) fn()
    })
    socket.emit.mockClear()
    event('transfer_rejoined', 't1', 'new-host')
    try {
      expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
        'end_transfer',
        't1',
        expect.objectContaining({
          status: 'failed',
          failure: 'disconnected',
          step: 'confirming',
        }),
      )
      event('transfer_ended', 't1', {
        status: 'failed',
        reason: '接收端已断开',
      })
    } finally {
      finishClose()
    }
    await vi.waitFor(() => expect(actions.hasActive()).toBe(false))
    event('receive_message', {
      ...message,
      state: { status: 'failed', reason: '接收端已断开' },
    })
    const result = viewStore.getState().views[0]
    if (outcome === '完整') expect(result?.phase).toBe('saved')
    else {
      expect(result?.phase).toBe('failed')
      expect(result?.fileError).toContain(
        outcome === '回读失败' ? '无法确认' : '写入不完整',
      )
    }
    expect(received).not.toHaveBeenCalled()
    hook.unmount()
  },
)
