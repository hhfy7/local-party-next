import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoomReply } from '@local-party/shared'
import { emptyMedia } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import * as cleanup from '../../transfer/resumeCleanup'
import {
  getClientId,
  getRoomSession,
  saveRoomSession,
  getLastRoom,
  saveNickname,
  saveLastRoom,
} from '@/utils/storage'

type Snapshot = Extract<RoomReply, { success: true }>

afterEach(() => {
  vi.restoreAllMocks()
  useAppStore.getState().leaveRoom()
  useAppStore.setState(useAppStore.getInitialState(), true)
  localStorage.clear()
})

function connect(store = useAppStore) {
  const requests: {
    requestId: string
    reply: (error: Error | null, value?: RoomReply) => void
  }[] = []
  const socket = {
    id: 'first',
    connected: true,
    timeout: vi.fn().mockReturnThis(),
    emit: vi.fn(
      (
        event: string,
        data: { requestId: string },
        reply: (typeof requests)[number]['reply'],
      ) => {
        if (event === 'create_room' || event === 'join_room')
          requests.push({ requestId: data.requestId, reply })
      },
    ),
  }
  store.setState({
    connected: true,
    socket: socket as unknown as NonNullable<
      ReturnType<typeof useAppStore.getState>['socket']
    >,
  })
  const create = () =>
    store.getState().requestRoom({
      kind: 'create',
      input: { username: '房主', roomName: '测试' },
    })
  const join = () =>
    store.getState().requestRoom({
      kind: 'join',
      input: { username: '房主', roomId: 'ROOM1' },
    })
  function pending(index: number) {
    const request = requests[index]
    if (!request) throw new Error('缺少入房请求 ' + index)
    return request
  }
  function success(index: number, changes: Partial<Snapshot> = {}) {
    const { requestId, reply } = pending(index)
    reply(null, {
      success: true,
      requestId,
      roomId: 'ROOM1',
      alias: 'A',
      instanceId: 'instance-' + index,
      roomName: '测试',
      hostId: socket.id,
      users: [
        {
          id: socket.id,
          username: '房主',
          alias: 'A',
          clientId: 'client',
          roomId: 'ROOM1',
        },
      ],
      history: [],
      media: emptyMedia(),
      resumeToken: 'token-' + index,
      ...changes,
    })
  }
  return { socket, pending, create, join, success }
}

describe('P1-04 房间请求生命周期', () => {
  it('邀请对应的放映结束，清掉回房入口并只清理本人在旧场的断点', async () => {
    const { pending } = connect()
    const forget = vi.spyOn(cleanup, 'forgetResumes')
    const session = { instanceId: 'previous', resumeToken: 'old' }
    saveRoomSession('ROOM1', session)
    saveLastRoom('ROOM1')
    const clientId = getClientId()
    const request = useAppStore.getState().requestRoom({
      kind: 'join',
      input: {
        roomId: 'ROOM1',
        username: '用户',
        instanceId: session.instanceId,
      },
    })
    pending(0).reply(null, {
      success: false,
      code: 'session_ended',
      error: '本场放映已结束',
    })
    expect(await request).toMatchObject({ code: 'session_ended' })
    expect(getRoomSession('ROOM1')).toBeUndefined()
    expect(getLastRoom()).toBeNull()
    expect(forget).toHaveBeenCalledExactlyOnceWith(session.instanceId, clientId)
  })

  it.each([true, false])(
    '另一标签接管后回房被拒，不清理暂存，只删旧凭据（已写入新凭据 %s）',
    async rotated => {
      const { join, pending } = connect()
      const forget = vi.spyOn(cleanup, 'forgetResumes')
      const session = { instanceId: 'same', resumeToken: 'old' }
      const newer = { ...session, resumeToken: 'new' }
      saveRoomSession('ROOM1', session)
      saveLastRoom('ROOM1')
      const request = join()
      if (rotated) saveRoomSession('ROOM1', newer)
      pending(0).reply(null, {
        success: false,
        code: 'identity_conflict',
        error: '已在其他标签页登录',
      })
      expect(await request).toMatchObject({ code: 'identity_conflict' })
      expect(getRoomSession('ROOM1')).toEqual(rotated ? newer : undefined)
      expect(getLastRoom()).toBe(rotated ? 'ROOM1' : null)
      expect(forget).not.toHaveBeenCalled()
    },
  )

  it('旧邀请不携带或清除同一房号的新场凭据', async () => {
    const { socket, pending } = connect()
    const session = { instanceId: 'current', resumeToken: 'secret' }
    saveRoomSession('ROOM1', session)
    saveLastRoom('ROOM1')
    const request = useAppStore.getState().requestRoom({
      kind: 'join',
      input: { roomId: 'ROOM1', username: '用户', instanceId: 'old' },
    })
    expect(socket.emit).toHaveBeenCalledWith(
      'join_room',
      expect.objectContaining({ instanceId: 'old' }),
      expect.any(Function),
    )
    expect(socket.emit.mock.calls[0]?.[1]).not.toHaveProperty('session')
    pending(0).reply(null, {
      success: false,
      code: 'session_ended',
      error: '本场放映已结束',
    })
    expect(await request).toMatchObject({ code: 'session_ended' })
    expect(getRoomSession('ROOM1')).toEqual(session)
    expect(getLastRoom()).toBe('ROOM1')
  })
  it('按返回键保留本人暂存，主动退出才要求清理', async () => {
    const { join, success, socket, pending } = connect()
    const forget = vi.spyOn(cleanup, 'forgetResumes')
    const first = join()
    success(0)
    await first
    useAppStore.getState().leaveRoom('back')
    expect(socket.emit).toHaveBeenCalledWith(
      'leave_room',
      pending(0).requestId,
      'back',
    )
    expect(forget).not.toHaveBeenCalled()
    expect(getRoomSession('ROOM1')?.resumeToken).toBe('token-0')
    const next = join()
    success(1, { instanceId: 'instance-0' })
    await next
    useAppStore.getState().leaveRoom()
    expect(forget).toHaveBeenCalledExactlyOnceWith('instance-0', 'client')
  })

  it('同一房号的新场邀请必须退出旧场，自动加入只使用新邀请，拒绝错场成功快照', async () => {
    const { join, success, pending, socket } = connect()
    const first = join()
    success(0)
    await first
    const stop = useAppStore.getState().visitRoom('ROOM1', 'invite', 'new-show')
    await Promise.resolve()
    expect(socket.emit).toHaveBeenCalledWith('leave_room', pending(0).requestId)
    const call = socket.emit.mock.lastCall
    expect(call?.[0]).toBe('join_room')
    expect(call?.[1]).toMatchObject({ token: 'invite', instanceId: 'new-show' })
    expect(call?.[1]).not.toHaveProperty('session')
    success(1, { instanceId: 'instance-0', resumeToken: 'wrong' })
    await Promise.resolve()
    expect(socket.emit).toHaveBeenCalledWith('leave_room', pending(1).requestId)
    expect(socket.emit).not.toHaveBeenCalledWith(
      'room_received',
      pending(1).requestId,
      expect.anything(),
    )
    expect(useAppStore.getState().currentUser).toBeNull()
    expect(getRoomSession('ROOM1')?.resumeToken).toBe('token-0')
    stop()
  })

  it('自动进入的旧邀请刚被拒绝就切换房间，旧错误不拦截新房加入', async () => {
    const { pending, success } = connect()
    saveNickname('观众')
    const previous = useAppStore.getState().visitRoom('ROOM1', 'old')
    await Promise.resolve()
    pending(0).reply(null, {
      success: false,
      code: 'invalid_invite',
      error: '旧邀请无效',
    })
    const current = useAppStore.getState().visitRoom('ROOM2', 'new')
    previous()
    await Promise.resolve()
    success(1, {
      roomId: 'ROOM2',
      users: [
        {
          id: 'first',
          username: '观众',
          roomId: 'ROOM2',
          alias: 'A',
          clientId: 'client',
        },
      ],
    })
    await Promise.resolve()
    expect(useAppStore.getState()).toMatchObject({
      roomId: 'ROOM2',
      autoError: null,
      autoJoining: false,
    })
    current()
  })

  it.each([
    ['缺少本人席位', { users: [] }],
    ['请求编号不符', { requestId: 'other' }],
    ['房号不符', { roomId: 'ROOM2' }],
    ['同号场次发生变化', { instanceId: 'other' }],
  ] satisfies [string, Partial<Snapshot>][])(
    '入房成功快照%s时撤回原请求，不覆盖已保存的凭据，仍能重试',
    async (_, changes) => {
      const { socket, pending, join, success } = connect()
      const stored = { instanceId: 'instance-0', resumeToken: 'previous' }
      saveRoomSession('ROOM1', stored)
      const request = join()
      success(0, changes)
      expect(await request).toMatchObject({ success: false, code: 'cancelled' })
      expect(socket.emit).toHaveBeenLastCalledWith(
        'leave_room',
        pending(0).requestId,
      )
      expect(socket.emit).not.toHaveBeenCalledWith(
        'room_received',
        expect.anything(),
        expect.anything(),
      )
      expect(useAppStore.getState().currentUser).toBeNull()
      expect(getRoomSession('ROOM1')).toEqual(stored)
      expect(getLastRoom()).toBeNull()
      const retry = join()
      success(1, { instanceId: stored.instanceId })
      expect(await retry).toMatchObject({ success: true })
      expect(getRoomSession('ROOM1')?.resumeToken).toBe('token-1')
    },
  )

  it.each(['连接未就绪', '缺少连接编号'])(
    '%s时建房、加入都不发送，连接恢复后正常提交',
    async condition => {
      const { socket, create, join, success } = connect()
      if (condition === '连接未就绪') socket.connected = false
      else socket.id = ''
      for (const run of [create, join])
        expect(await run()).toMatchObject({
          success: false,
          code: 'not_connected',
        })
      expect(socket.emit).not.toHaveBeenCalled()
      socket.connected = true
      socket.id = 'next'
      const retry = join()
      success(0)
      expect(await retry).toMatchObject({ success: true })
      expect(useAppStore.getState().currentUser?.id).toBe('next')
    },
  )

  it('重复提交不覆盖首笔请求，只为首笔确认入房', async () => {
    const { join, socket, pending, success } = connect()
    const first = join()
    const second = join()
    expect(socket.emit).toHaveBeenCalledOnce()
    expect(await second).toMatchObject({ success: false, code: 'busy' })
    success(0)
    expect(await first).toMatchObject({ success: true })
    expect(useAppStore.getState().requestId).toBe(pending(0).requestId)
    expect(socket.emit).toHaveBeenCalledTimes(2)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'room_received',
      pending(0).requestId,
      true,
    )
  })

  it.each<[string, Partial<Snapshot>]>([
    ['请求 ID', { requestId: 'old' }],
    ['房间号', { roomId: 'ROOM2' }],
    ['场次', { instanceId: 'other' }],
    ['成员列表中没有本人', { users: [] }],
  ])('回执不匹配（%s）时仅撤销本次请求，保留原有凭据', async (_, changes) => {
    const previous = { instanceId: 'instance-0', resumeToken: 'previous' }
    saveRoomSession('ROOM1', previous)
    const { join, socket, pending, success } = connect()
    const request = join()
    success(0, changes)
    expect(await request).toMatchObject({ success: false, code: 'cancelled' })
    expect(socket.emit).toHaveBeenCalledTimes(2)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'leave_room',
      pending(0).requestId,
    )
    expect(useAppStore.getState().roomId).toBeNull()
    expect(getRoomSession('ROOM1')).toEqual(previous)
    expect(getRoomSession('ROOM2')).toBeUndefined()
  })

  it('恢复房间时配额耗尽，告知服务端写入失败并继续使用旧凭据', async () => {
    // 存储写入失败后会在整个标签页内降级，单独加载这个标签的状态。
    vi.resetModules()
    const { useAppStore: tab } = await import('@/stores/useAppStore')
    const storage = await import('@/utils/storage')
    const previous = { instanceId: 'instance-0', resumeToken: 'previous' }
    storage.saveRoomSession('ROOM1', previous)
    const { join, socket, pending, success } = connect(tab)
    const request = join()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    success(0)
    expect(await request).toMatchObject({ success: true, ...previous })
    expect(socket.emit).toHaveBeenLastCalledWith(
      'room_received',
      pending(0).requestId,
      false,
    )
    expect(tab.getState()).toMatchObject({ roomId: 'ROOM1', ...previous })
    expect(storage.getRoomSession('ROOM1')).toEqual(previous)
  })

  it('路由离开后立即撤销原请求，迟到确认不能误退同号新场次', async () => {
    const { create, socket, pending, success } = connect()
    const old = create()
    useAppStore.getState().cancelRoomRequest()
    expect(socket.emit).toHaveBeenCalledWith('leave_room', pending(0).requestId)
    const current = create()
    success(1)
    success(0)
    expect(await old).toMatchObject({ success: false, code: 'cancelled' })
    expect(await current).toMatchObject({ success: true })
    expect(useAppStore.getState().instanceId).toBe('instance-1')
    expect(getRoomSession('ROOM1')).toEqual({
      instanceId: 'instance-1',
      resumeToken: 'token-1',
    })
    expect(socket.emit).toHaveBeenLastCalledWith(
      'room_received',
      pending(1).requestId,
      true,
    )
  })
  it('超时后不落盘，不接受旧的成功快照，下一次可以重试', async () => {
    const { create, socket, pending, success } = connect()
    const old = create()
    pending(0).reply(new Error('timeout'))
    expect(await old).toMatchObject({ success: false, code: 'timeout' })
    expect(socket.emit).toHaveBeenCalledWith('leave_room', pending(0).requestId)
    success(0)
    expect(getRoomSession('ROOM1')).toBeUndefined()
    expect(useAppStore.getState().roomId).toBeNull()
    const current = create()
    success(1)
    expect(await current).toMatchObject({ success: true })
  })
  it('同场重新入房后收到超时请求的成功回执，不替换新凭据也不退出', async () => {
    const { join, socket, pending, success } = connect()
    const old = join()
    expect(socket.timeout).toHaveBeenCalledWith(8000)
    pending(0).reply(new Error('timeout'))
    expect(await old).toMatchObject({ success: false, code: 'timeout' })
    expect(socket.emit).toHaveBeenLastCalledWith(
      'leave_room',
      pending(0).requestId,
    )
    expect(getLastRoom()).toBeNull()

    const current = join()
    success(1)
    expect(await current).toMatchObject({ success: true })
    success(0, { instanceId: 'instance-1' })
    const session = { instanceId: 'instance-1', resumeToken: 'token-1' }
    expect(useAppStore.getState()).toMatchObject({
      ...session,
      requestId: pending(1).requestId,
    })
    expect(getRoomSession('ROOM1')).toEqual(session)
    expect(socket.emit).toHaveBeenCalledTimes(4)
    expect(socket.emit).toHaveBeenLastCalledWith(
      'room_received',
      pending(1).requestId,
      true,
    )
  })
  it('旧连接的确认不能写入房间或向新连接发出退出', async () => {
    const { create, socket, success } = connect()
    const old = create()
    socket.id = 'new'
    success(0)
    expect(await old).toMatchObject({ success: false, code: 'cancelled' })
    expect(useAppStore.getState().roomId).toBeNull()
    expect(socket.emit).toHaveBeenCalledTimes(1)
  })
})
