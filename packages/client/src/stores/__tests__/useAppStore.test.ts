import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveTabPlayback } from '@/features/player/playback/tabPlayback'
import { useAppStore } from '../useAppStore'
import {
  emptyMedia,
  MAX_MESSAGES,
  type OnlineVideo,
  type RoomMedia,
} from '@local-party/shared'
import {
  getNickname,
  getRoomSession,
  saveRoomSession,
  getLastRoom,
} from '@/utils/storage'

const { listeners, socket } = vi.hoisted(() => {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const socket = {
    id: 'local-socket',
    connected: true,
    active: true,
    emit: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
    connect: vi.fn(),
    on: (name: string, handler: (...args: unknown[]) => void) =>
      listeners.set(name, handler),
  }
  return { listeners, socket }
})
vi.mock('socket.io-client', () => ({ io: () => socket }))
vi.mock('idb-keyval', () => ({ del: vi.fn().mockResolvedValue(undefined) }))
const user = {
  id: socket.id,
  username: '房主',
  alias: 'A',
  clientId: 'client',
  roomId: 'room',
}
function joinRoom(media: RoomMedia = emptyMedia()) {
  void useAppStore.getState().requestRoom({
    kind: 'create',
    input: { username: user.username, roomName: '夜场放映' },
  })
  const call = socket.emit.mock.lastCall
  assert.isDefined(call)
  const [, { requestId }, reply] = call
  const confirm = vi.fn()
  listeners.get('confirm_room')?.(requestId, confirm)
  expect(confirm).toHaveBeenCalledWith(true)
  reply(null, {
    success: true,
    requestId,
    instanceId: 'instance',
    roomId: 'room',
    roomName: '夜场放映',
    hostId: user.id,
    alias: user.alias,
    users: [user],
    history: [],
    resumeToken: 'private-token',
    media,
  })
}
describe('房间 Socket 状态', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    socket.id = user.id
    localStorage.clear()
    useAppStore.setState(useAppStore.getInitialState(), true)
    useAppStore.getState().connect()
  })
  it('维护倒计时按服务器剩余时间校准，取消或重连到旧版本不会残留', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(2_000_000)
    try {
      const report = listeners.get('maintenance')!
      report({ serverTime: 1000, deadline: 61_000 })
      expect(useAppStore.getState().maintenanceAt).toBe(2_060_000)
      report(null)
      expect(useAppStore.getState().maintenanceAt).toBeNull()
      report({ serverTime: 1000, deadline: 61_000 })
      listeners.get('disconnect')?.()
      expect(useAppStore.getState().maintenanceAt).toBe(2_060_000)
      listeners.get('connect')?.()
      expect(useAppStore.getState().maintenanceAt).toBeNull()
    } finally {
      clock.mockRestore()
    }
  })
  it('页面按每次连接的构建时间检查更新，稍后提醒不影响房间，回滚到同版后清除提示', () => {
    vi.stubGlobal('getAppVersion', () => ({ buildTime: 'current' }))
    try {
      const report = listeners.get('client_build')!
      report('current')
      expect(useAppStore.getState().clientUpdate).toBeNull()
      joinRoom()
      report('new')
      expect(useAppStore.getState().clientUpdate).toBe('available')
      useAppStore.getState().deferUpdate()
      expect(useAppStore.getState().currentUser).toEqual(user)
      useAppStore.getState().leaveRoom()
      expect(useAppStore.getState().clientUpdate).toBe('deferred')
      listeners.get('disconnect')?.()
      listeners.get('connect')?.()
      report('new')
      expect(useAppStore.getState().clientUpdate).toBe('available')
      report('current')
      expect(useAppStore.getState().clientUpdate).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('保存本人的恢复凭据与房间成员', () => {
    joinRoom()
    expect(useAppStore.getState().currentUser).toEqual(user)
    expect(useAppStore.getState().roomName).toBe('夜场放映')
    expect(getRoomSession('room')).toEqual({
      instanceId: 'instance',
      resumeToken: 'private-token',
    })
    expect(getRoomSession('another-room')).toBeUndefined()
    const peer = { ...user, id: 'peer', clientId: 'second', alias: 'B' }
    listeners.get('user_joined')?.(peer)
    listeners.get('user_updated')?.({ ...peer, matchedRevision: 5 })
    expect(useAppStore.getState().users[1]?.matchedRevision).toBe(5)
    listeners.get('host_updated')?.(peer.id)
    expect(useAppStore.getState().hostId).toBe(peer.id)
    listeners.get('user_left')?.(peer.id)
    expect(useAppStore.getState().users).toEqual([user])
  })
  it('旧场次关房通知不能清掉当前席位和凭据，本场关房才结束会话', () => {
    joinRoom()
    const close = listeners.get('room_closed')!
    close('previous', true)
    expect(useAppStore.getState().currentUser).toEqual(user)
    expect(getRoomSession('room')?.resumeToken).toBe('private-token')

    close('instance', true)
    expect(useAppStore.getState().currentUser).toBeNull()
    expect(getRoomSession('room')).toBeUndefined()
    expect(useAppStore.getState().kicked).toContain('文件分享已停止')
  })
  it.each(['removed', 'replaced', 'timeout'] as const)(
    '被断开（%s）后不再自动重入，只有移除成员才删除本人的恢复凭据',
    async cause => {
      joinRoom()
      const stop = useAppStore.getState().visitRoom('room')
      await Promise.resolve()
      const saved = getRoomSession('room')
      socket.emit.mockClear()
      listeners.get('kicked')!('已离开', cause)
      expect(useAppStore.getState()).toMatchObject({
        currentUser: null,
        kicked: '已离开',
      })
      expect(getRoomSession('room')).toEqual(
        cause === 'removed' ? undefined : saved,
      )
      expect(getLastRoom()).toBe(cause === 'removed' ? null : 'room')
      listeners.get('disconnect')!()
      socket.id = 'reconnected'
      listeners.get('connect')!()
      expect(socket.emit).not.toHaveBeenCalled()
      stop()
    },
  )
  it('旧标签收到移除通知不误删新标签在同一场次保存的凭据', () => {
    joinRoom()
    const replacement = { instanceId: 'instance', resumeToken: 'new-tab' }
    saveRoomSession('room', replacement)
    listeners.get('kicked')!('已移除', 'removed')
    expect(useAppStore.getState().currentUser).toBeNull()
    expect(getRoomSession('room')).toEqual(replacement)
    expect(getLastRoom()).toBe('room')
  })
  it('收到本人的昵称变更时同时更新成员、身份卡和重连使用的昵称', () => {
    joinRoom()
    const renamed = { ...user, username: '新昵称' }
    listeners.get('user_updated')?.(renamed)
    expect(useAppStore.getState().currentUser).toEqual(renamed)
    expect(useAppStore.getState().users).toEqual([renamed])
    expect(getNickname()).toBe(renamed.username)
  })
  it('房主连接变化仍是成员，自己接任或换片才清除旧标签页标记', () => {
    joinRoom({
      ...emptyMedia(1),
      source: {
        kind: 'file',
        file: { fileName: 'movie', fileSize: 7, fileHash: 'a' },
      },
    })
    useAppStore.setState({ alias: 'B', hostId: 'host' })
    saveTabPlayback(useAppStore.getState(), true, true)
    listeners.get('host_updated')?.('reconnected')
    expect(sessionStorage.getItem('lp_tab_playback')).not.toBeNull()
    listeners.get('host_updated')?.(socket.id)
    expect(sessionStorage.getItem('lp_tab_playback')).toBeNull()
    saveTabPlayback(useAppStore.getState(), true, false)
    listeners.get('media_updated')?.(emptyMedia(2))
    expect(sessionStorage.getItem('lp_tab_playback')).toBeNull()
  })
  it('仅接受当前媒体版本且序号更新的播放快照', () => {
    joinRoom()
    listeners.get('media_updated')?.({
      ...emptyMedia(2),
      source: {
        kind: 'file',
        file: { fileName: 'movie', fileSize: 7, fileHash: 'a' },
      },
    })
    const snapshot = {
      revision: 2,
      sequence: 3,
      lastSeek: { sequence: 3, timestamp: 28 },
      kind: 'seek',
      rate: 1,
      state: 'playing',
      sampledAt: Date.now(),
      timestamp: 28,
    }
    listeners.get('playback_updated')?.(snapshot)
    listeners.get('playback_updated')?.({
      ...snapshot,
      revision: 1,
      sequence: 9,
    })
    listeners.get('playback_updated')?.({ ...snapshot, sequence: 2 })
    expect(useAppStore.getState().media.playback).toEqual(snapshot)
    listeners.get('media_updated')?.(emptyMedia(3))
    expect(useAppStore.getState().media.playback).toBeNull()
  })
  it('迟到的整片快照不能撤销换片或拖动，相同序号的字幕更新仍生效', () => {
    const current = {
      ...emptyMedia(3),
      source: {
        kind: 'file',
        file: { fileName: '当前.mp4', fileSize: 8, fileHash: 'a'.repeat(64) },
      },
      playback: {
        revision: 3,
        sequence: 5,
        kind: 'seek',
        state: 'paused',
        rate: 1,
        timestamp: 80,
        sampledAt: Date.now(),
        lastSeek: { sequence: 5, timestamp: 80 },
      },
    } satisfies RoomMedia
    joinRoom(current)
    const update = listeners.get('media_updated')!
    update({
      ...emptyMedia(2),
      playback: { ...current.playback, revision: 2, sequence: 50 },
    })
    update({
      ...current,
      playback: { ...current.playback, sequence: 4, timestamp: 12 },
    })
    expect(useAppStore.getState().media).toEqual(current)
    const subtitle = { version: 'v2', name: '中文.vtt', size: 32, gzip: false }
    update({ ...current, subtitle })
    expect(useAppStore.getState().media).toEqual({ ...current, subtitle })
  })

  it('连续两次断线只确认最后一次回房，保留原请求身份且忽略迟到的成功回执', async () => {
    const roomId = 'ROOM1'
    const seat = { ...user, roomId }
    const session = { instanceId: 'original', resumeToken: 'in-memory' }
    useAppStore.setState({
      ...session,
      roomId,
      currentUser: seat,
      requestId: 'joined',
    })
    const stop = useAppStore.getState().visitRoom(roomId)
    await Promise.resolve()
    saveRoomSession(roomId, {
      instanceId: 'original',
      resumeToken: 'other-tab',
    })
    const reconnect = (id: string) => {
      socket.connected = false
      listeners.get('disconnect')!()
      socket.id = id
      socket.connected = true
      listeners.get('connect')!()
      listeners.get('connect')!()
      const [name, data, reply] = socket.emit.mock.lastCall!
      expect(name).toBe('join_room')
      expect(data).toMatchObject({
        roomId,
        session,
        previousRequestId: 'joined',
      })
      return {
        requestId: data.requestId,
        ack: () =>
          reply(null, {
            success: true,
            requestId: data.requestId,
            roomId,
            roomName: '放映',
            instanceId: session.instanceId,
            resumeToken: id,
            alias: seat.alias,
            users: [{ ...seat, id }],
            hostId: id,
            history: [],
            media: emptyMedia(),
          }),
      }
    }
    const old = reconnect('second')
    const current = reconnect('third')
    expect(socket.emit).toHaveBeenCalledTimes(2)
    const confirm = vi.fn()
    listeners.get('confirm_room')!(old.requestId, confirm)
    listeners.get('confirm_room')!(current.requestId, confirm)
    expect(confirm.mock.calls).toEqual([[false], [true]])
    socket.emit.mockClear()
    current.ack()
    old.ack()
    await Promise.resolve()
    expect(socket.emit).toHaveBeenCalledExactlyOnceWith(
      'room_received',
      current.requestId,
      true,
    )
    expect(getRoomSession(roomId)?.resumeToken).toBe('third')
    expect(useAppStore.getState()).toMatchObject({
      currentUser: { id: 'third' },
      requestId: current.requestId,
      autoJoining: false,
      autoError: null,
    })
    stop()
  })
  it('重连后入房回执尚未到达，先到的成员和播放广播不能改写上次快照', () => {
    joinRoom(emptyMedia(3))
    socket.id = 'reconnected'
    listeners.get('connect')?.()
    listeners.get('user_updated')?.({ ...user, username: '旧连接改名' })
    listeners.get('host_updated')?.('stranger')
    listeners.get('media_updated')?.(emptyMedia(4))
    listeners.get('playback_updated')?.({
      revision: 3,
      sequence: 1,
      timestamp: 20,
      state: 'playing',
      kind: 'play',
      lastSeek: null,
      rate: 1,
      sampledAt: Date.now(),
    })
    expect(useAppStore.getState()).toMatchObject({
      currentUser: user,
      users: [user],
      hostId: user.id,
      media: emptyMedia(3),
    })
    expect(getNickname()).toBe(user.username)
  })

  it('字幕和重连快照只保留本次播放的地址，其他元数据仍能更新', () => {
    const source: OnlineVideo = {
      kind: 'online',
      player: 'native',
      provider: { id: 'bilibili', name: '哔哩哔哩' },
      title: '短片',
      videoId: 'movie',
      part: { id: 'one', label: '第一集', durationSeconds: 60 },
      stream: { version: 1, url: 'first' },
    }
    const media = { ...emptyMedia(1), source }
    joinRoom(media)
    const newer = {
      ...source,
      title: '更新后的标题',
      stream: { version: 2, url: 'second' },
    }
    const subtitle = { name: 'a.vtt', size: 6, version: 'one', gzip: false }
    const update = { ...media, source: newer, subtitle }
    listeners.get('media_updated')?.(update)
    expect(useAppStore.getState().media).toMatchObject({
      source: { title: newer.title, stream: source.stream },
      subtitle,
    })
    joinRoom(update)
    expect(useAppStore.getState().media.source).toEqual({
      ...newer,
      stream: source.stream,
    })
    listeners.get('media_updated')?.({ ...update, revision: 2 })
    expect(useAppStore.getState().media.source).toEqual(newer)
    const another = { ...source, part: { ...source.part, id: 'two' } }
    joinRoom({ ...emptyMedia(2), source: another })
    expect(useAppStore.getState().media.source).toEqual(another)
  })
  it('消息仅保存最近 100 条，身份字段不依赖连接', () => {
    joinRoom()
    for (let i = 0; i < MAX_MESSAGES + 10; i++)
      listeners.get('receive_message')?.({
        id: String(i),
        type: 'text',
        alias: user.alias,
        memberId: 'client',
        username: '房主',
        content: String(i),
        timestamp: i,
      })
    expect(useAppStore.getState().messages).toHaveLength(MAX_MESSAGES)
    expect(useAppStore.getState().messages[0]?.id).toBe('10')
  })
  it('分享在滚动或清空历史后仍可接受，结果在原位更新并可清除', () => {
    joinRoom()
    const share = {
      id: 'card',
      type: 'share',
      senderAlias: 'A',
      recipientAlias: 'B',
      transferId: 'invite',
      content: 'film.mp4',
      state: { status: 'offered' },
    }
    const receive = listeners.get('receive_message')!
    receive(share)
    for (let i = 0; i < MAX_MESSAGES; i++)
      receive({
        id: String(i),
        type: 'text',
        alias: user.alias,
        content: 'hello',
      })
    expect(useAppStore.getState().messages).toHaveLength(MAX_MESSAGES)
    expect(useAppStore.getState().messages[0]).toEqual(share)
    listeners.get('chat_cleared')?.()
    expect(useAppStore.getState().messages).toEqual([share])
    receive({ ...share, state: { status: 'completed' } })
    expect(useAppStore.getState().messages).toHaveLength(1)
    listeners.get('chat_cleared')?.()
    expect(useAppStore.getState().messages).toEqual([])
  })
  it('握手失败保留席位和凭据，自动重连期间不重复连接，停止后可手动重试', () => {
    listeners.get('connect')!()
    joinRoom()
    const { connect, requestId } = useAppStore.getState()
    socket.emit.mockClear()
    socket.connected = false
    try {
      listeners.get('connect_error')!(new Error('握手失败'))
      expect(useAppStore.getState()).toMatchObject({
        currentUser: user,
        requestId,
        connected: false,
        connectionError: true,
      })
      connect()
      expect(socket.connect).not.toHaveBeenCalled()
      socket.active = false
      connect()
      expect(socket.connect).toHaveBeenCalledOnce()
      expect(socket.emit).not.toHaveBeenCalled()
      expect(getRoomSession('room')?.resumeToken).toBe('private-token')
    } finally {
      socket.active = true
      socket.connected = true
    }
    listeners.get('connect')!()
    expect(useAppStore.getState()).toMatchObject({
      connected: true,
      connectionError: false,
    })
  })
  it('普通断线保留当前房间，主动离房后清空状态', () => {
    joinRoom()
    listeners.get('disconnect')?.()
    expect(useAppStore.getState().connected).toBe(false)
    expect(useAppStore.getState().connectionError).toBe(true)
    expect(useAppStore.getState().currentUser).toEqual(user)
    listeners.get('connect')?.()
    expect(useAppStore.getState().connectionError).toBe(false)
    const { requestId } = useAppStore.getState()
    useAppStore.getState().leaveRoom()
    expect(socket.emit).toHaveBeenCalledWith('leave_room', requestId)
    listeners.get('user_joined')?.(user)
    listeners.get('host_updated')?.('expired')
    listeners.get('media_updated')?.(emptyMedia(5))
    expect(useAppStore.getState().users).toEqual([])
    expect(useAppStore.getState().hostId).toBeNull()
    expect(useAppStore.getState().media).toEqual(emptyMedia())
    expect(useAppStore.getState().currentUser).toBeNull()
  })
})
